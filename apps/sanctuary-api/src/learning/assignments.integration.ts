// learning.assignments.create end to end: the v1 client over a real socket, the generated
// contract, the handler, the Learning Cedar policy, operation receipts, the command audit and
// the classroom's real RLS policies, on the isolated foundation database.
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createV1Client } from '@repo/core/api/v1/client';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readServerConfig } from '../config';
import { capabilityTag } from '../conformance/evidence';
import { startNodeServer } from '../node-server';
import { createPlatform, type Platform } from '../platform';
import { CREATE_ASSIGNMENT, classroomResource } from './assignments';

const teacher = '01234567-89ab-8101-8000-a1a2a3a4a501';
const stranger = '01234567-89ab-8101-8000-a1a2a3a4a502';
const teacherSubject = randomUUID();
const strangerSubject = randomUUID();
const teacherSession = randomUUID();
const strangerSession = randomUUID();
const teacherBond = randomUUID();
const strangerBond = randomUUID();
const school = randomUUID();
const classroom = randomUUID();
const closedClassroom = randomUUID();
const lesson = randomUUID();
const issuer = 'https://assignments-fixture.example/auth/v1';
const migrations = new URL('../../../gurudevi-mobile/supabase/migrations/', import.meta.url);
const pool = new Pool({ connectionString: process.env.API_TEST_DATABASE_URL, max: 2 });
let platform: Platform;
let runtime: Awaited<ReturnType<typeof startNodeServer>>;
let origin: string;
let tokens: { teacher: string; stranger: string };
let provisioned = false;

beforeAll(async () => {
  const url = process.env.API_TEST_DATABASE_URL;
  if (
    process.env.API_DATABASE_TEST_ACK !== 'isolated-foundation' ||
    !url ||
    !new URL(url).pathname.slice(1).startsWith('pjc_api_foundation_')
  )
    throw new Error('Acknowledged isolated foundation database is required');
  // The columns the command reads and writes, as the baseline and later migrations made them.
  await pool.query(`
    create table public.classrooms (id uuid primary key, school_id uuid, teacher_id uuid,
      name text not null, is_archived boolean not null default false, deleted_at timestamptz);
    create table public.classroom_students (classroom_id uuid not null, student_id uuid not null);
    create table public.lessons (id uuid primary key, classroom_id uuid not null references public.classrooms(id));
    create table public.assignments (
      id uuid primary key default gen_random_uuid(),
      classroom_id uuid references public.classrooms(id) on delete cascade not null,
      lesson_id uuid references public.lessons(id) on delete cascade,
      title text not null, description text, due_date timestamptz,
      max_points integer default 100, created_at timestamptz default now() not null,
      updated_at timestamptz not null default now());
    grant select on public.classrooms, public.classroom_students, public.lessons to authenticated;
    grant select, insert on public.assignments to authenticated;
  `);
  provisioned = true;
  // The real assignments RLS, then the real account cutover that points it at get_my_id().
  await pool.query(
    await readFile(new URL('20261017085000_assignments_rls_policies.sql', migrations), 'utf8'),
  );
  const cutover = (
    await readFile(new URL('20261025010000_canonical_uuidv8_accounts.sql', migrations), 'utf8')
  ).match(/-- Existing business RLS refers to accounts\.[\s\S]*?(DO \$\$[\s\S]*?\n\$\$;)/)?.[1];
  if (!cutover) throw new Error('Canonical account RLS cutover is missing');
  await pool.query(cutover);
  await pool.query('alter table public.classrooms enable row level security');
  await pool.query(
    'create policy teacher_reads on public.classrooms for select to authenticated using (teacher_id = public.get_my_id())',
  );

  await pool.query('insert into public.users(id) values ($1),($2)', [teacher, stranger]);
  await pool.query('insert into auth.users(id) values ($1),($2)', [
    teacherSubject,
    strangerSubject,
  ]);
  await pool.query('insert into auth.sessions(id,user_id) values ($1,$2),($3,$4)', [
    teacherSession,
    teacherSubject,
    strangerSession,
    strangerSubject,
  ]);
  await pool.query(
    "insert into public.auth_identities(user_id,provider,provider_user_id) values ($1,'supabase',$2),($3,'supabase',$4)",
    [teacher, teacherSubject, stranger, strangerSubject],
  );
  // Both are first-class teachers of the same school; only one teaches the classroom.
  await pool.query(
    `insert into public.bonds(id,user_id,entity_id,entity_type,capacity,status,valid_from)
     values ($1,$2,$5,'SCHOOL','teacher','active',now()),($3,$4,$5,'SCHOOL','teacher','active',now())`,
    [teacherBond, teacher, strangerBond, stranger, school],
  );
  await pool.query(
    `insert into public.classrooms(id,school_id,teacher_id,name,is_archived)
     values ($1,$3,$4,'Grade 7 maths',false),($2,$3,$4,'Last year',true)`,
    [classroom, closedClassroom, school, teacher],
  );
  await pool.query('insert into public.lessons(id,classroom_id) values ($1,$2)', [
    lesson,
    classroom,
  ]);

  const keys = await generateKeyPair('ES256');
  const jwk = await exportJWK(keys.publicKey);
  const sign = (accountId: string, subjectId: string, sessionId: string) =>
    new SignJWT({ canonical_account_id: accountId, session_id: sessionId, role: 'authenticated' })
      .setProtectedHeader({ alg: 'ES256', kid: 'assignments-fixture' })
      .setSubject(subjectId)
      .setIssuer(issuer)
      .setAudience('authenticated')
      .setExpirationTime('5m')
      .sign(keys.privateKey);
  tokens = {
    teacher: await sign(teacher, teacherSubject, teacherSession),
    stranger: await sign(stranger, strangerSubject, strangerSession),
  };
  const created = createPlatform(
    readServerConfig({
      API_AUTHENTICATION: 'required',
      DATABASE_URL: url,
      AUTH_ISSUER: issuer,
      AUTH_JWKS_URL: `${issuer}/.well-known/jwks.json`,
      AUTH_AUDIENCE: 'authenticated',
      API_ACCOUNT_REQUESTS_PER_MINUTE: '120',
      DB_CONNECT_TIMEOUT_MS: '15000',
      SNAPSHOT_SIGNING_PRIVATE_KEY: generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'pem', type: 'pkcs8' })
        .toString(),
    }),
    {
      jwksFetch: async () =>
        Response.json({ keys: [{ ...jwk, kid: 'assignments-fixture', alg: 'ES256' }] }),
    },
  );
  if (!created) throw new Error('Expected required-auth platform');
  platform = created;
  runtime = await startNodeServer(
    { ...readServerConfig({ NODE_ENV: 'test' }), PORT: 0 },
    undefined,
    platform,
  );
  const address = runtime.server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP listener');
  origin = `http://127.0.0.1:${address.port}`;
}, 30_000);

afterAll(async () => {
  try {
    await runtime?.shutdown();
    await platform?.close();
    if (provisioned) {
      await pool.query(
        'drop table public.assignments, public.lessons, public.classroom_students, public.classrooms',
      );
      for (const table of ['operation_receipts', 'api_request_budgets'])
        await pool.query(`delete from public.${table} where account_id = any($1::uuid[])`, [
          [teacher, stranger],
        ]);
      await pool.query('delete from public.bonds where id = any($1::uuid[])', [
        [teacherBond, strangerBond],
      ]);
      await pool.query('delete from public.auth_identities where user_id = any($1::uuid[])', [
        [teacher, stranger],
      ]);
      await pool.query('delete from auth.sessions where id = any($1::uuid[])', [
        [teacherSession, strangerSession],
      ]);
      await pool.query('delete from auth.users where id = any($1::uuid[])', [
        [teacherSubject, strangerSubject],
      ]);
    }
  } finally {
    await pool.end();
  }
});

const client = (who: 'teacher' | 'stranger') =>
  createV1Client({ origin, headers: { Authorization: `Bearer ${tokens[who]}` } });
const rows = async (title: string) =>
  (await pool.query('select id::text from public.assignments where title = $1', [title])).rows;

describe(`learning.assignments.create on PostgreSQL ${capabilityTag('learning.assignments.create')}`, () => {
  it('sets work once per key, through the teacher bond, and audits it', async () => {
    const input = {
      bondId: teacherBond,
      classroomId: classroom,
      lessonId: lesson,
      title: '  Fractions, part 1  ',
      dueAt: '2099-01-15T08:00:00+05:30',
      maxScore: '20',
      idempotencyKey: randomUUID(),
    };
    const first = await client('teacher').learning.assignments.create(input);
    expect(first).toMatchObject({
      classroomId: classroom,
      lessonId: lesson,
      title: 'Fractions, part 1',
      dueAt: '2099-01-15T02:30:00.000Z',
      maxScore: '20',
      state: 'open',
    });
    // A retry with the same key gives the first answer and writes nothing new.
    expect(await client('teacher').learning.assignments.create(input)).toEqual(first);
    expect(await rows('Fractions, part 1')).toEqual([{ id: first.id }]);
    const audit = await pool.query(
      'select bond_id::text, capacity, capability, resource_type, resource_id::text from public.api_command_audit where account_id = $1',
      [teacher],
    );
    expect(audit.rows).toEqual([
      {
        bond_id: teacherBond,
        capacity: 'teacher',
        capability: CREATE_ASSIGNMENT,
        resource_type: 'Classroom',
        resource_id: classroom,
      },
    ]);
    // The same key with other work is a conflict, not a second assignment.
    await expect(
      client('teacher').learning.assignments.create({ ...input, title: 'Something else' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await rows('Something else')).toEqual([]);
  });

  it('refuses a teacher of the same school who does not teach the classroom', async () => {
    await expect(
      client('stranger').learning.assignments.create({
        bondId: strangerBond,
        classroomId: classroom,
        title: 'Not mine to set',
        maxScore: '10',
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    // Nor through someone else's bond.
    await expect(
      client('stranger').learning.assignments.create({
        bondId: teacherBond,
        classroomId: classroom,
        title: 'Not mine to set',
        maxScore: '10',
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await rows('Not mine to set')).toEqual([]);
    // The policy itself says no, on the stored classroom, before RLS is ever reached.
    const signal = AbortSignal.timeout(5000);
    const identity = await platform.security.authenticate(`Bearer ${tokens.stranger}`, signal);
    const scope = await platform.security.resolveScope(identity, strangerBond, signal);
    await expect(
      platform.security.authorizeCapability(scope, classroomResource(classroom), signal),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const own = await platform.security.authenticate(`Bearer ${tokens.teacher}`, signal);
    const ownScope = await platform.security.resolveScope(own, teacherBond, signal);
    await expect(
      platform.security.authorizeCapability(ownScope, classroomResource(classroom), signal),
    ).resolves.toMatchObject({ permitted: true });
  });

  it.each([
    ['CLASSROOM_CLOSED', { classroomId: closedClassroom }],
    ['DUE_IN_PAST', { dueAt: '2020-01-01T00:00:00+05:30' }],
    ['MAX_SCORE_INVALID', { maxScore: '7.5' }],
    ['NOT_FOUND', { lessonId: randomUUID() }],
  ])('answers %s and sets nothing', async (code, change) => {
    const title = `Refused ${code}`;
    await expect(
      client('teacher').learning.assignments.create({
        bondId: teacherBond,
        classroomId: classroom,
        title,
        maxScore: '10',
        idempotencyKey: randomUUID(),
        ...change,
      }),
    ).rejects.toMatchObject({ code });
    expect(await rows(title)).toEqual([]);
  });
});
