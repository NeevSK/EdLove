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
import { CREATE_ASSIGNMENT, onClassroom } from './assignments';

const teacher = '01234567-89ab-8101-8000-a1a2a3a4a501';
const stranger = '01234567-89ab-8101-8000-a1a2a3a4a502';
const student = '01234567-89ab-8101-8000-a1a2a3a4a503';
const studentSubject = randomUUID();
const studentSession = randomUUID();
const studentBond = randomUUID();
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
let tokens: { teacher: string; stranger: string; student: string };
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
    create table public.classroom_students (classroom_id uuid not null, student_id uuid,
      full_name text, roll_number integer, status text not null default 'active');
    create table public.lessons (id uuid primary key, classroom_id uuid not null references public.classrooms(id));
    create table public.assignments (
      id uuid primary key default gen_random_uuid(),
      classroom_id uuid references public.classrooms(id) on delete cascade not null,
      lesson_id uuid references public.lessons(id) on delete cascade,
      title text not null, description text, due_date timestamptz,
      max_points integer default 100, created_at timestamptz default now() not null,
      updated_at timestamptz not null default now());
    create table public.submissions (
      id uuid primary key default gen_random_uuid(),
      assignment_id uuid not null references public.assignments(id) on delete cascade,
      student_id uuid not null, content text, submitted_at timestamptz not null default now(),
      grade numeric, feedback text, unique (assignment_id, student_id));
    alter table public.submissions enable row level security;
    create table public.student_grades (
      id uuid primary key default gen_random_uuid(), student_id uuid not null,
      classroom_id uuid not null, assignment_id text, marks numeric not null,
      publication_state text not null default 'draft',
      graded_at timestamptz not null default now(), deleted_at timestamptz);
    grant select on public.classrooms, public.classroom_students, public.lessons,
      public.student_grades to authenticated;
    grant select, insert, update on public.assignments to authenticated;
    grant select, insert on public.submissions to authenticated;
  `);
  provisioned = true;
  // The real assignments RLS, then the real account cutover that points it at get_my_id().
  for (const migration of [
    '20261017085000_assignments_rls_policies.sql',
    '20260302093635_submissions_rls_fixed.sql',
    // The migration these operations need, applied to the fixture as it will be to a database.
    '20261231100000_assignment_state_and_hand_in_time.sql',
  ])
    await pool.query(await readFile(new URL(migration, migrations), 'utf8'));
  const cutover = (
    await readFile(new URL('20261025010000_canonical_uuidv8_accounts.sql', migrations), 'utf8')
  ).match(/-- Existing business RLS refers to accounts\.[\s\S]*?(DO \$\$[\s\S]*?\n\$\$;)/)?.[1];
  if (!cutover) throw new Error('Canonical account RLS cutover is missing');
  await pool.query(cutover);
  await pool.query('alter table public.classrooms enable row level security');
  await pool.query(
    'create policy teacher_reads on public.classrooms for select to authenticated using (teacher_id = public.get_my_id())',
  );
  // As the live database has them: a student reads only their own marks, a teacher their classes'.
  await pool.query(`
    alter table public.student_grades enable row level security;
    create policy own_marks on public.student_grades for select to authenticated
      using (student_id = public.get_my_id());
    create policy class_marks on public.student_grades for select to authenticated
      using (exists (select 1 from public.classrooms c
                      where c.id = student_grades.classroom_id and c.teacher_id = public.get_my_id()));
  `);

  await pool.query('insert into public.users(id) values ($1),($2),($3)', [
    teacher,
    stranger,
    student,
  ]);
  await pool.query('insert into auth.users(id) values ($1),($2),($3)', [
    teacherSubject,
    strangerSubject,
    studentSubject,
  ]);
  await pool.query('insert into auth.sessions(id,user_id) values ($1,$2),($3,$4),($5,$6)', [
    teacherSession,
    teacherSubject,
    strangerSession,
    strangerSubject,
    studentSession,
    studentSubject,
  ]);
  await pool.query(
    "insert into public.auth_identities(user_id,provider,provider_user_id) values ($1,'supabase',$2),($3,'supabase',$4),($5,'supabase',$6)",
    [teacher, teacherSubject, stranger, strangerSubject, student, studentSubject],
  );
  await pool.query(
    `insert into public.bonds(id,user_id,entity_id,entity_type,capacity,status,valid_from)
     values ($1,$2,$3,'SCHOOL','student','active',now())`,
    [studentBond, student, school],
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
  // One student with an account, and one on the roll who has not claimed a place yet.
  await pool.query(
    `insert into public.classroom_students(classroom_id,student_id,full_name,roll_number)
     values ($1,$2,'Asha',1),($1,null,'Ravi',2)`,
    [classroom, student],
  );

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
    student: await sign(student, studentSubject, studentSession),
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
        'drop table public.student_grades, public.submissions, public.assignments, public.lessons, public.classroom_students, public.classrooms',
      );
      for (const table of ['operation_receipts', 'api_request_budgets'])
        await pool.query(`delete from public.${table} where account_id = any($1::uuid[])`, [
          [teacher, stranger, student],
        ]);
      await pool.query('delete from public.bonds where id = any($1::uuid[])', [
        [teacherBond, strangerBond, studentBond],
      ]);
      await pool.query('delete from public.auth_identities where user_id = any($1::uuid[])', [
        [teacher, stranger, student],
      ]);
      await pool.query('delete from auth.sessions where id = any($1::uuid[])', [
        [teacherSession, strangerSession, studentSession],
      ]);
      await pool.query('delete from auth.users where id = any($1::uuid[])', [
        [teacherSubject, strangerSubject, studentSubject],
      ]);
    }
  } finally {
    await pool.end();
  }
});

const client = (who: 'teacher' | 'stranger' | 'student') =>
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
      platform.security.authorizeCapability(scope, onClassroom('create', { classroomId: classroom }), signal),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const own = await platform.security.authenticate(`Bearer ${tokens.teacher}`, signal);
    const ownScope = await platform.security.resolveScope(own, teacherBond, signal);
    await expect(
      platform.security.authorizeCapability(ownScope, onClassroom('create', { classroomId: classroom }), signal),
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

const set = (title: string, extra: Record<string, unknown> = {}) =>
  client('teacher').learning.assignments.create({
    bondId: teacherBond,
    classroomId: classroom,
    title,
    maxScore: '20',
    dueAt: '2099-01-15T08:00:00+05:30',
    idempotencyKey: randomUUID(),
    ...extra,
  });
const as = (who: 'teacher' | 'stranger' | 'student') => ({
  bondId: { teacher: teacherBond, stranger: strangerBond, student: studentBond }[who],
  idempotencyKey: randomUUID(),
});

describe(`learning.assignments on PostgreSQL ${['update', 'close', 'reopen', 'withdraw', 'submit', 'list', 'get', 'submissions'].map((verb) => capabilityTag(`learning.assignments.${verb}`)).join(' ')}`, () => {
  it('changes only the fields named, and clears one set to null', async () => {
    const made = await set('Decimals', { lessonId: lesson });
    const changed = await client('teacher').learning.assignments.update({
      ...as('teacher'),
      assignmentId: made.id,
      title: 'Decimals, part 1',
      lessonId: null,
    });
    expect(changed).toMatchObject({ title: 'Decimals, part 1', lessonId: null, dueAt: made.dueAt });
    await expect(
      client('stranger').learning.assignments.update({
        ...as('stranger'),
        assignmentId: made.id,
        title: 'Taken over',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      client('student').learning.assignments.update({
        ...as('student'),
        assignmentId: made.id,
        title: 'Taken over',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await rows('Taken over')).toEqual([]);
  });

  it('takes a student hand-in once, at a time no later than now, and shows it to the teacher', async () => {
    const work = await set('Ratios');
    const before = Date.now();
    const handIn = {
      ...as('student'),
      assignmentId: work.id,
      answer: 'Two to three.',
      handedInAt: '2098-01-01T00:00:00Z',
    };
    const handed = await client('student').learning.assignments.submit(handIn);
    // A device clock ahead of the server counts as now.
    expect(Date.parse(handed.handedInAt)).toBeLessThanOrEqual(Date.now());
    expect(Date.parse(handed.handedInAt)).toBeGreaterThanOrEqual(before - 1000);
    expect(handed).toMatchObject({ personId: student, late: false, content: 'Two to three.' });
    // The same key returns the first answer; a new key is a second hand-in, refused.
    expect(await client('student').learning.assignments.submit(handIn)).toEqual(handed);
    await expect(
      client('student').learning.assignments.submit({ ...handIn, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({ code: 'ALREADY_SUBMITTED' });
    // A teacher can't hand in for a student.
    await expect(
      client('teacher').learning.assignments.submit({ ...handIn, ...as('teacher') }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const handedIn = await client('teacher').learning.assignments.submissions({
      bondId: teacherBond,
      assignmentId: work.id,
    });
    expect(handedIn.items).toEqual([
      { submission: handed, student: { personId: student, fullName: 'Asha' } },
    ]);
    expect(handedIn.notHandedIn).toEqual([{ personId: null, fullName: 'Ravi' }]);
    await expect(
      client('student').learning.assignments.submissions({
        bondId: studentBond,
        assignmentId: work.id,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // A published mark shows on the student's own view; a draft does not.
    await pool.query(
      `insert into public.student_grades(student_id,classroom_id,assignment_id,marks,publication_state)
       values ($1,$2,$3,17.5,'draft')`,
      [student, classroom, work.id],
    );
    const own = () =>
      client('student').learning.assignments.get({ bondId: studentBond, assignmentId: work.id });
    expect((await own()).mine).toMatchObject({ submissionId: handed.id, mark: null });
    await pool.query(
      "update public.student_grades set publication_state = 'published' where assignment_id = $1",
      [work.id],
    );
    expect((await own()).mine).toMatchObject({ submissionId: handed.id, mark: '17.5' });
    // The teacher's view carries no one's own work.
    expect(
      (await client('teacher').learning.assignments.get({ bondId: teacherBond, assignmentId: work.id }))
        .mine,
    ).toBeNull();
    // The maximum can't fall below a mark already given.
    await expect(
      client('teacher').learning.assignments.update({
        ...as('teacher'),
        assignmentId: work.id,
        maxScore: '15',
      }),
    ).rejects.toMatchObject({ code: 'MAX_BELOW_GIVEN_MARKS' });
  });

  it('keeps work handed in offline before a close, and refuses work after it', async () => {
    const work = await set('Percentages');
    await pool.query(
      "update public.assignments set created_at = now() - interval '1 hour' where id = $1",
      [work.id],
    );
    const closed = await client('teacher').learning.assignments.close({
      ...as('teacher'),
      assignmentId: work.id,
    });
    expect(closed.state).toBe('closed');
    await expect(
      client('student').learning.assignments.submit({
        ...as('student'),
        assignmentId: work.id,
        answer: 'Too late.',
      }),
    ).rejects.toMatchObject({ code: 'SUBMISSIONS_CLOSED' });
    const offline = new Date(Date.now() - 10 * 60_000).toISOString();
    const kept = await client('student').learning.assignments.submit({
      ...as('student'),
      assignmentId: work.id,
      answer: 'Written on the bus.',
      handedInAt: offline,
    });
    expect(kept.handedInAt).toBe(offline);
  });

  it('closes, reopens and withdraws along the lifecycle, and hides withdrawn work from students', async () => {
    const work = await set('Probability');
    const step = (verb: 'close' | 'reopen' | 'withdraw', who: 'teacher' | 'stranger' = 'teacher') =>
      client(who).learning.assignments[verb]({ ...as(who), assignmentId: work.id });
    await expect(step('close', 'stranger')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await step('close')).state).toBe('closed');
    expect((await step('close')).state).toBe('closed');
    expect((await step('reopen')).state).toBe('open');
    expect((await step('withdraw')).state).toBe('ended');
    await expect(step('reopen')).rejects.toMatchObject({ code: 'ASSIGNMENT_WITHDRAWN' });
    await expect(
      client('student').learning.assignments.get({ bondId: studentBond, assignmentId: work.id }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const seen = await client('student').learning.assignments.list({
      bondId: studentBond,
      classroomId: classroom,
      limit: 100,
    });
    expect(seen.items.map((v) => v.assignment.id)).not.toContain(work.id);
    const all = await client('teacher').learning.assignments.list({
      bondId: teacherBond,
      classroomId: classroom,
      state: 'ended',
    });
    expect(all.items.map((v) => v.assignment.id)).toEqual([work.id]);
  });

  it('pages newest first and refuses a cursor it did not make', async () => {
    const page = (cursor?: string) =>
      client('teacher').learning.assignments.list({
        bondId: teacherBond,
        classroomId: classroom,
        limit: 2,
        ...(cursor ? { cursor } : {}),
      });
    const seen: string[] = [];
    let next: string | null | undefined;
    do {
      const got = await page(next ?? undefined);
      seen.push(...got.items.map((v) => v.assignment.id));
      next = got.nextCursor;
    } while (next);
    const stored = await pool.query(
      'select id::text from public.assignments where classroom_id = $1 order by created_at desc, id desc',
      [classroom],
    );
    expect(seen).toEqual(stored.rows.map((r) => r.id));
    await expect(page('not-a-cursor')).rejects.toMatchObject({ code: 'BAD_CURSOR' });
    await expect(
      client('stranger').learning.assignments.list({ bondId: strangerBond, classroomId: classroom }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
