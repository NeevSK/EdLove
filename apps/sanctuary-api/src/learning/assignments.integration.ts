// learning.assignments and learning.grading end to end: the v1 client over a real socket, the
// generated contracts, the handlers, the Learning Cedar policies, operation receipts, the command
// audit and the classroom's real RLS policies, on the isolated foundation database.
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createV1Client } from '@repo/core/api/v1/client';
import type { LessonsAddMaterialInput } from '@repo/core/api/v1/generated/learning.lessons';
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
const principal = '01234567-89ab-8101-8000-a1a2a3a4a504';
const principalSubject = randomUUID();
const principalSession = randomUUID();
const principalBond = randomUUID();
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
let tokens: Record<Who, string>;
type Who = 'teacher' | 'stranger' | 'student' | 'principal';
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
    create table public.classrooms (id uuid primary key default gen_random_uuid(),
      school_id uuid, teacher_id uuid, name text not null, subject text, description text,
      is_archived boolean not null default false, created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      academic_year text not null default to_char(now(), 'YYYY'), created_by uuid,
      deleted_at timestamptz,
      kind text check (kind = any (array['homeroom', 'subject', 'cohort'])));
    create table public.classroom_students (id uuid primary key default gen_random_uuid(),
      classroom_id uuid not null references public.classrooms(id) on delete cascade, student_id uuid,
      full_name text, invite_code text unique default substring(gen_random_uuid()::text, 1, 8),
      roll_number integer, enrolled_at timestamptz not null default now(), claimed_at timestamptz,
      status text not null default 'active', notes text);
    create table public.classroom_grading_settings (
      classroom_id uuid primary key references public.classrooms(id) on delete cascade,
      grading_mode text not null default 'both', show_ranks boolean not null default true);
    create table public.lessons (id uuid primary key default gen_random_uuid(),
      classroom_id uuid not null references public.classrooms(id) on delete cascade,
      title text not null default 'Lesson', content text, order_index integer not null default 0,
      published_at timestamptz, created_at timestamptz not null default now(),
      updated_at timestamptz not null default now());
    create table public.lesson_materials (id uuid primary key default gen_random_uuid(),
      classroom_id uuid not null references public.classrooms(id) on delete cascade,
      lesson_id uuid references public.lessons(id) on delete cascade, title text not null,
      type text not null check (type = any (array['pdf', 'link', 'note'])), url text, content text,
      is_pinned boolean not null default false, created_at timestamptz not null default now(),
      updated_at timestamptz not null default now());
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
      grade text not null, gpa numeric not null, feedback text,
      graded_at timestamptz not null default now(), graded_by uuid not null,
      deleted_at timestamptz, updated_at timestamptz not null default now(),
      publication_state text not null default 'draft', published_at timestamptz,
      published_by uuid, publication_action text,
      created_at timestamptz not null default now());
    create table public.classroom_notes (id uuid primary key default gen_random_uuid(),
      classroom_id uuid not null references public.classrooms(id) on delete cascade,
      author_id uuid not null references public.users(id) on delete cascade, content text not null,
      note_type text not null default 'note'
        check (note_type = any (array['note', 'announcement', 'lesson_recap', 'reminder', 'personal'])),
      visibility text not null default 'private' check (visibility = any (array['private', 'class'])),
      is_pinned boolean not null default false, created_at timestamptz not null default now(),
      updated_at timestamptz not null default now());
    grant select, insert, update, delete on public.classroom_notes to authenticated;
    create table public.student_observations (id uuid primary key default gen_random_uuid(),
      classroom_id uuid not null references public.classrooms(id) on delete cascade,
      classroom_student_id uuid not null references public.classroom_students(id) on delete cascade,
      student_id uuid references public.users(id) on delete set null,
      author_id uuid not null references public.users(id) on delete cascade, content text not null,
      observation_type text not null default 'neutral'
        check (observation_type = any (array['positive', 'growth', 'neutral', 'concern'])),
      visibility text not null default 'private'
        check (visibility = any (array['private', 'student_visible', 'handover_visible'])),
      is_finalized boolean not null default false,
      honesty_declaration_accepted boolean not null default false, idempotency_key text unique,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now());
    grant select, insert, update, delete on public.student_observations to authenticated;
    grant select, insert, update on public.lessons, public.lesson_materials to authenticated;
    grant select, insert, update on public.classrooms, public.classroom_students,
      public.classroom_grading_settings to authenticated;
    grant select, insert, update on public.student_grades to authenticated;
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
  // The classroom, roll and grading-settings policies as the live database has them.
  await pool.query(`
    alter table public.classrooms enable row level security;
    create policy teacher_reads on public.classrooms for all to authenticated
      using (teacher_id = public.get_my_id());
    create policy classrooms_owner_all on public.classrooms for all to authenticated
      using (public.get_my_id() = created_by or public.get_my_id() = teacher_id);
    alter table public.classroom_students enable row level security;
    -- This one recurses (it reads classroom_students inside its own policy); every read of the
    -- roll as an account fails on it until 20270101170000 replaces it.
    create policy "Classroom members can view student list" on public.classroom_students
      for select to authenticated
      using (exists (select 1 from public.classrooms c
        where c.id = classroom_students.classroom_id and (c.teacher_id = public.get_my_id()
          or exists (select 1 from public.classroom_students cs
                      where cs.classroom_id = c.id and cs.student_id = public.get_my_id()))));
    alter table public.classroom_grading_settings enable row level security;
    create policy grading_manage on public.classroom_grading_settings for all to authenticated
      using (exists (select 1 from public.classrooms c
        where c.id = classroom_grading_settings.classroom_id and c.teacher_id = public.get_my_id()));
  `);
  // As the live database has them: a student reads only their own marks, a teacher manages
  // their classes'.
  await pool.query(`
    alter table public.student_grades enable row level security;
    create policy own_marks on public.student_grades for select to authenticated
      using (student_id = public.get_my_id());
    create policy class_marks on public.student_grades for all to authenticated
      using (exists (select 1 from public.classrooms c
                      where c.id = student_grades.classroom_id and c.teacher_id = public.get_my_id()));
  `);
  // The live school-capacity check, then the grading migration on top, as it will be applied.
  const capacity = (
    await readFile(
      new URL('20261215010000_fix_bond_security_lifecycle_and_org_fk.sql', migrations),
      'utf8',
    )
  ).match(/CREATE OR REPLACE FUNCTION public\.has_capacity_in_school[\s\S]*?\n\$\$;/)?.[0];
  if (!capacity) throw new Error('has_capacity_in_school is missing');
  await pool.query(capacity);
  await pool.query(
    await readFile(
      new URL('20270101090000_grading_marks_and_principal_reads.sql', migrations),
      'utf8',
    ),
  );
  // Desk passes and the claim function as 20261028030000 made them, then the classrooms
  // migration on top, which rewrites the claim.
  const mesh = await readFile(
    new URL('20261028030000_cybernetic_resonance_mesh.sql', migrations),
    'utf8',
  );
  for (const part of [
    /CREATE TABLE IF NOT EXISTS public\.classroom_desk_passes[\s\S]*?\n\);/,
    /CREATE OR REPLACE FUNCTION public\.claim_student_profile[\s\S]*?\n\$\$;/,
  ]) {
    const sql = mesh.match(part)?.[0];
    if (!sql) throw new Error(`Missing from 20261028030000: ${part}`);
    await pool.query(sql);
  }
  await pool.query(
    await readFile(new URL('20270101170000_classroom_rolls_and_claims.sql', migrations), 'utf8'),
  );
  // The live lesson read policies, then the lessons migration that replaces them.
  await pool.query(`
    alter table public.lessons enable row level security;
    alter table public.lesson_materials enable row level security;
    create policy "Classroom members can view lessons" on public.lessons for select to authenticated
      using (exists (select 1 from public.classrooms c
        left join public.classroom_students cs on c.id = cs.classroom_id
        where c.id = lessons.classroom_id
          and (c.teacher_id = public.get_my_id() or cs.student_id = public.get_my_id())));
    create policy "Classroom members can view materials" on public.lesson_materials for select
      to authenticated using (exists (select 1 from public.classrooms c
        left join public.classroom_students cs on c.id = cs.classroom_id
        where c.id = lesson_materials.classroom_id
          and (c.teacher_id = public.get_my_id() or cs.student_id = public.get_my_id())));
  `);
  await pool.query(
    await readFile(new URL('20270101190000_lessons_and_materials.sql', migrations), 'utf8'),
  );
  // The live note policies, then the notes migration that records shares and follows them.
  await pool.query(`
    alter table public.classroom_notes enable row level security;
    create policy "classroom_notes_class_read" on public.classroom_notes for select to authenticated
      using (visibility = 'class' and (exists (select 1 from public.classrooms c
          where c.id = classroom_notes.classroom_id and c.teacher_id = public.get_my_id())
        or exists (select 1 from public.classroom_students cs
          where cs.classroom_id = classroom_notes.classroom_id and cs.student_id = public.get_my_id())));
    create policy "classroom_notes_delete" on public.classroom_notes for delete to authenticated
      using (author_id = public.get_my_id());
    create policy "classroom_notes_insert" on public.classroom_notes for insert to authenticated
      with check (author_id = public.get_my_id());
    create policy "classroom_notes_own_read" on public.classroom_notes for select to authenticated
      using (author_id = public.get_my_id());
    create policy "classroom_notes_update" on public.classroom_notes for update to authenticated
      using (author_id = public.get_my_id());
  `);
  await pool.query(
    await readFile(new URL('20270101200000_classroom_note_shares.sql', migrations), 'utf8'),
  );
  // The observation policies as 20260309000000 left them (the principal's through its
  // school capacity here), then the migration that keeps observations with their writer.
  await pool.query(`
    alter table public.student_observations enable row level security;
    create policy "Teachers can view their own observations" on public.student_observations
      for select to authenticated using (public.get_my_id() = author_id);
    create policy "Teachers can insert their own non-finalized observations"
      on public.student_observations for insert to authenticated
      with check (public.get_my_id() = author_id and is_finalized = false);
    create policy "Teachers can update their own non-finalized observations"
      on public.student_observations for update to authenticated
      using (public.get_my_id() = author_id and is_finalized = false)
      with check (public.get_my_id() = author_id and is_finalized = false);
    create policy "Current teachers can view historical observations" on public.student_observations
      for select to authenticated using (exists (select 1 from public.classroom_students cs
        join public.classrooms c on c.id = cs.classroom_id
        where cs.student_id = student_observations.student_id and c.teacher_id = public.get_my_id()));
    create policy "Principals can view all observations in their school" on public.student_observations
      for select to authenticated using (exists (select 1 from public.classrooms c
        where c.id = student_observations.classroom_id
          and public.has_capacity_in_school('principal', c.school_id)));
    create policy "Students can view their own visible observations" on public.student_observations
      for select to authenticated
      using (public.get_my_id() = student_id and visibility = 'student_visible');
  `);
  await pool.query(
    await readFile(new URL('20270101210000_observations_stay_with_their_writer.sql', migrations), 'utf8'),
  );
  await pool.query(await readFile(new URL('20270101220000_official_records.sql', migrations), 'utf8'));

  await pool.query('insert into public.users(id) values ($1),($2),($3),($4)', [
    teacher,
    stranger,
    student,
    principal,
  ]);
  await pool.query('insert into auth.users(id) values ($1),($2),($3),($4)', [
    teacherSubject,
    strangerSubject,
    studentSubject,
    principalSubject,
  ]);
  await pool.query(
    'insert into auth.sessions(id,user_id) values ($1,$2),($3,$4),($5,$6),($7,$8)',
    [
      teacherSession,
      teacherSubject,
      strangerSession,
      strangerSubject,
      studentSession,
      studentSubject,
      principalSession,
      principalSubject,
    ],
  );
  await pool.query(
    "insert into public.auth_identities(user_id,provider,provider_user_id) values ($1,'supabase',$2),($3,'supabase',$4),($5,'supabase',$6),($7,'supabase',$8)",
    [
      teacher,
      teacherSubject,
      stranger,
      strangerSubject,
      student,
      studentSubject,
      principal,
      principalSubject,
    ],
  );
  await pool.query(
    `insert into public.bonds(id,user_id,entity_id,entity_type,capacity,status,valid_from)
     values ($1,$2,$3,'SCHOOL','principal','active',now())`,
    [principalBond, principal, school],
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
    principal: await sign(principal, principalSubject, principalSession),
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
        'drop table public.official_record_responses, public.official_records, public.student_observations, public.classroom_note_shares, public.classroom_notes, public.student_grades, public.submissions, public.assignments, public.lesson_materials, public.lessons, public.classroom_desk_passes, public.classroom_grading_settings, public.classroom_students, public.classrooms cascade',
      );
      for (const table of ['external_effect_intents', 'operation_receipts', 'api_request_budgets'])
        await pool.query(`delete from public.${table} where account_id = any($1::uuid[])`, [
          [teacher, stranger, student, principal],
        ]);
      await pool.query('delete from public.bonds where id = any($1::uuid[])', [
        [teacherBond, strangerBond, studentBond, principalBond],
      ]);
      await pool.query('delete from public.auth_identities where user_id = any($1::uuid[])', [
        [teacher, stranger, student, principal],
      ]);
      await pool.query('delete from auth.sessions where id = any($1::uuid[])', [
        [teacherSession, strangerSession, studentSession, principalSession],
      ]);
      await pool.query('delete from auth.users where id = any($1::uuid[])', [
        [teacherSubject, strangerSubject, studentSubject, principalSubject],
      ]);
    }
  } finally {
    await pool.end();
  }
});

const client = (who: Who) =>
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
const as = (who: Who) => ({
  bondId: {
    teacher: teacherBond,
    stranger: strangerBond,
    student: studentBond,
    principal: principalBond,
  }[who],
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
      `insert into public.student_grades(student_id,classroom_id,assignment_id,marks,graded_by,publication_state)
       values ($1,$2,$3,17.5,$4,'draft')`,
      [student, classroom, work.id, teacher],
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

describe(`learning.grading on PostgreSQL ${['give', 'publish', 'withdraw', 'gradebook', 'mine'].map((verb) => capabilityTag(`learning.grading.${verb}`)).join(' ')}`, () => {
  const give = (assignmentId: string, marksEarned: string, extra: Record<string, unknown> = {}) =>
    client('teacher').learning.grading.give({
      ...as('teacher'),
      assignmentId,
      studentId: student,
      marksEarned,
      ...extra,
    });

  it('gives one standing draft mark per student, checked against the work and the roll', async () => {
    const work = await set('Decimals');
    const input = { ...as('teacher'), assignmentId: work.id, studentId: student, marksEarned: '17.25', feedback: 'Careful working.' };
    const mark = await client('teacher').learning.grading.give(input);
    expect(mark).toMatchObject({
      personId: student,
      classroomId: classroom,
      assignmentId: work.id,
      marksEarned: '17.25',
      maxScore: '20',
      gradedById: teacher,
      state: 'draft',
      feedback: 'Careful working.',
      validTo: null,
    });
    // A retry with the same key gives the first answer; a new key finds the standing mark.
    expect(await client('teacher').learning.grading.give(input)).toEqual(mark);
    await expect(give(work.id, '3')).rejects.toMatchObject({ code: 'ALREADY_MARKED' });
    await expect(give(work.id, '21')).rejects.toMatchObject({ code: 'MARKS_ABOVE_MAX' });
    await expect(give(work.id, '-1')).rejects.toMatchObject({ code: 'MARKS_INVALID' });
    await expect(give(work.id, '4', { studentId: stranger })).rejects.toMatchObject({
      code: 'STUDENT_NOT_IN_CLASSROOM',
    });
    await expect(
      client('stranger').learning.grading.give({
        ...as('stranger'),
        assignmentId: work.id,
        studentId: student,
        marksEarned: '1',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const stored = await pool.query(
      'select marks::text, grade, gpa, graded_by::text from public.student_grades where assignment_id = $1',
      [work.id],
    );
    expect(stored.rows).toEqual([{ marks: '17.25', grade: null, gpa: null, graded_by: teacher }]);
  });

  it('shows a mark to its student only once published, and to the principal likewise', async () => {
    const work = await set('Ratios');
    const mark = await give(work.id, '12');
    const mine = () => client('student').learning.grading.mine({ bondId: studentBond, classroomId: classroom });
    const book = (who: 'teacher' | 'principal') =>
      client(who).learning.grading.gradebook({ bondId: as(who).bondId, classroomId: classroom });
    const marksOf = async (who: 'teacher' | 'principal') =>
      (await book(who)).rows.flatMap((row) => row.marks.map((m) => m.id));
    expect((await mine()).items.map((m) => m.id)).not.toContain(mark.id);
    expect(await marksOf('teacher')).toContain(mark.id);
    expect(await marksOf('principal')).not.toContain(mark.id);
    // A principal reads the classroom's work as columns, through the new read policy.
    expect((await book('principal')).columns.map((c) => c.assignmentId)).toContain(work.id);

    const publish = () =>
      client('teacher').learning.grading.publish({ ...as('teacher'), classroomId: classroom, markIds: [mark.id] });
    expect((await publish()).items).toMatchObject([{ id: mark.id, state: 'published' }]);
    expect((await publish()).items).toMatchObject([{ id: mark.id, state: 'published' }]);
    expect((await mine()).items.find((m) => m.id === mark.id)).toMatchObject({ marksEarned: '12' });
    expect(await marksOf('principal')).toContain(mark.id);
    await expect(
      client('teacher').learning.grading.publish({
        ...as('teacher'),
        classroomId: closedClassroom,
        markIds: [mark.id],
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      client('principal').learning.grading.publish({ ...as('principal'), classroomId: classroom, markIds: [mark.id] }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('withdraws a mark with a reason, keeps the row, and lets a correction follow', async () => {
    const work = await set('Percentages');
    const draft = await give(work.id, '9');
    // A principal can't reach a draft.
    await expect(
      client('principal').learning.grading.withdraw({ ...as('principal'), markId: draft.id, reason: 'No' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await client('teacher').learning.grading.publish({ ...as('teacher'), classroomId: classroom, markIds: [draft.id] });
    const ended = await client('principal').learning.grading.withdraw({
      ...as('principal'),
      markId: draft.id,
      reason: 'Marked against the wrong paper',
    });
    expect(ended).toMatchObject({ id: draft.id, state: 'ended' });
    expect(ended.validTo).not.toBeNull();
    const kept = await pool.query(
      'select withdrawn_by::text, withdrawal_reason from public.student_grades where id = $1',
      [draft.id],
    );
    expect(kept.rows).toEqual([{ withdrawn_by: principal, withdrawal_reason: 'Marked against the wrong paper' }]);
    // Withdrawing again changes nothing; publishing it again is refused.
    expect(
      await client('teacher').learning.grading.withdraw({ ...as('teacher'), markId: draft.id, reason: 'Again' }),
    ).toMatchObject({ state: 'ended', validTo: ended.validTo });
    await expect(
      client('teacher').learning.grading.publish({ ...as('teacher'), classroomId: classroom, markIds: [draft.id] }),
    ).rejects.toMatchObject({ code: 'MARK_WITHDRAWN' });
    const mine = await client('student').learning.grading.mine({ bondId: studentBond, classroomId: classroom });
    expect(mine.items.map((m) => m.id)).not.toContain(draft.id);
    // The correction is a new mark.
    expect(await give(work.id, '15')).toMatchObject({ state: 'draft', marksEarned: '15' });
  });

  it('pages the roll in roll order, and keeps the gradebook from students and strangers', async () => {
    const first = await client('teacher').learning.grading.gradebook({
      bondId: teacherBond,
      classroomId: classroom,
      limit: 1,
    });
    expect(first.rows).toMatchObject([{ personId: student, fullName: 'Asha' }]);
    const second = await client('teacher').learning.grading.gradebook({
      bondId: teacherBond,
      classroomId: classroom,
      limit: 1,
      cursor: first.nextCursor ?? undefined,
    });
    expect(second.rows).toMatchObject([{ personId: null, fullName: 'Ravi', marks: [] }]);
    expect(second.nextCursor).toBeNull();
    await expect(
      client('teacher').learning.grading.gradebook({ bondId: teacherBond, classroomId: classroom, cursor: 'x' }),
    ).rejects.toMatchObject({ code: 'BAD_CURSOR' });
    for (const who of ['student', 'stranger'] as const)
      await expect(
        client(who).learning.grading.gradebook({ bondId: as(who).bondId, classroomId: classroom }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe(`learning.classrooms on PostgreSQL ${['get', 'roll', 'create', 'update', 'close', 'place', 'updatePlace', 'endPlace', 'claim'].map((verb) => capabilityTag(`learning.classrooms.${verb}`)).join(' ')}`, () => {
  const open = (who: 'teacher' | 'principal', extra: Record<string, unknown> = {}) =>
    client(who).learning.classrooms.create({ ...as(who), name: 'Grade 8 science', ...extra });

  it('opens a classroom through a teacher bond, taught by that teacher, once per key', async () => {
    const input = { ...as('teacher'), name: '  Grade 8 science ', subject: 'Science', kind: 'subject' as const };
    const made = await client('teacher').learning.classrooms.create(input);
    expect(made).toMatchObject({
      name: 'Grade 8 science',
      schoolId: school,
      teacherId: teacher,
      subject: 'Science',
      kind: 'subject',
      state: 'active',
      validTo: null,
      onRoll: 0,
      claimed: 0,
      gradingMode: 'both',
      showRanks: true,
      academicYear: String(new Date().getUTCFullYear()),
    });
    expect(await client('teacher').learning.classrooms.create(input)).toEqual(made);
    const stored = await pool.query('select created_by::text from public.classrooms where name = $1', [
      'Grade 8 science',
    ]);
    expect(stored.rows).toEqual([{ created_by: teacher }]);
    await expect(
      client('student').learning.classrooms.create({ ...as('student'), name: 'Mine' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('lets a principal open one for a teacher of the school, and no one else', async () => {
    const made = await open('principal', { name: 'Grade 9 history', teacherId: stranger });
    expect(made).toMatchObject({ schoolId: school, teacherId: stranger });
    await expect(open('principal', { name: 'Nope', teacherId: student })).rejects.toMatchObject({
      code: 'TEACHER_NOT_IN_SCHOOL',
    });
    // The teacher named now keeps it.
    expect(
      await client('stranger').learning.classrooms.get({ bondId: strangerBond, classroomId: made.id }),
    ).toMatchObject({ id: made.id, name: 'Grade 9 history' });
  });

  it('changes only the fields named, sets grading, and closes once, keeping the row', async () => {
    const made = await open('teacher', { name: 'Art', description: 'Colour' });
    const update = (who: 'teacher' | 'principal', fields: Record<string, unknown>) =>
      client(who).learning.classrooms.update({ ...as(who), classroomId: made.id, ...fields });
    expect(await update('teacher', { description: null, gradingMode: 'marks' })).toMatchObject({
      name: 'Art',
      description: null,
      gradingMode: 'marks',
      showRanks: true,
    });
    expect(await update('principal', { showRanks: false })).toMatchObject({
      gradingMode: 'marks',
      showRanks: false,
    });
    const close = (who: 'teacher' | 'stranger') =>
      client(who).learning.classrooms.close({ ...as(who), classroomId: made.id });
    await expect(close('stranger')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const closed = await close('teacher');
    expect(closed).toMatchObject({ state: 'ended' });
    expect(closed.validTo).not.toBeNull();
    expect((await close('teacher')).validTo).toBe(closed.validTo);
    await expect(update('teacher', { name: 'Art again' })).rejects.toMatchObject({
      code: 'CLASSROOM_CLOSED',
    });
    await expect(
      client('teacher').learning.classrooms.place({ ...as('teacher'), classroomId: made.id, fullName: 'Late' }),
    ).rejects.toMatchObject({ code: 'CLASSROOM_CLOSED' });
  });

  it('keeps a roll: a place to claim, a claim by its code, and a place that ends', async () => {
    const made = await open('teacher', { name: 'Music' });
    const place = await client('teacher').learning.classrooms.place({
      ...as('teacher'),
      classroomId: made.id,
      fullName: 'Asha',
      rollNumber: 3,
      notes: 'Sits near the front',
    });
    expect(place).toMatchObject({ personId: null, fullName: 'Asha', rollNumber: 3, state: 'active' });
    expect(place.inviteCode).toMatch(/^[0-9a-f]{8}$/);
    const code = place.inviteCode ?? '';

    // The student claims it; the answer carries neither the code nor the teacher's note.
    const claim = (key = randomUUID(), c = code) =>
      client('student').learning.classrooms.claim({ bondId: studentBond, idempotencyKey: key, code: c });
    const key = randomUUID();
    const claimed = await claim(key);
    expect(claimed).toMatchObject({ id: place.id, personId: student, inviteCode: null, notes: null });
    expect(claimed.claimedAt).not.toBeNull();
    expect(await claim(key)).toEqual(claimed);
    await expect(claim()).rejects.toMatchObject({ code: 'CODE_INVALID' });
    await expect(claim(randomUUID(), 'zzzz-unknown')).rejects.toMatchObject({ code: 'CODE_INVALID' });
    // The student's receipts keep no trace of the code (the teacher's place answer shows it).
    const receipt = await pool.query(
      "select count(*)::int as n from public.operation_receipts r where r.account_id = $2 and r::text like '%' || $1 || '%'",
      [code, student],
    );
    expect(receipt.rows).toEqual([{ n: 0 }]);

    // A second place for the same student is refused; the student now reads the classroom.
    await expect(
      client('teacher').learning.classrooms.place({
        ...as('teacher'),
        classroomId: made.id,
        fullName: 'Asha again',
        personId: student,
      }),
    ).rejects.toMatchObject({ code: 'ALREADY_ON_ROLL' });
    expect(
      await client('student').learning.classrooms.get({ bondId: studentBond, classroomId: made.id }),
    ).toMatchObject({ onRoll: 1, claimed: 1 });
    await expect(
      client('student').learning.classrooms.roll({ bondId: studentBond, classroomId: made.id }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const changed = await client('teacher').learning.classrooms.updatePlace({
      ...as('teacher'),
      placeId: place.id,
      rollNumber: null,
    });
    expect(changed).toMatchObject({ rollNumber: null, notes: 'Sits near the front' });
    const ended = await client('teacher').learning.classrooms.endPlace({ ...as('teacher'), placeId: place.id });
    expect(ended).toMatchObject({ state: 'ended', personId: student });
    expect(ended.validTo).not.toBeNull();
    await expect(
      client('teacher').learning.classrooms.updatePlace({ ...as('teacher'), placeId: place.id, fullName: 'X' }),
    ).rejects.toMatchObject({ code: 'PLACE_ENDED' });
    await expect(
      client('student').learning.classrooms.get({ bondId: studentBond, classroomId: made.id }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const kept = await pool.query('select status, ended_by::text from public.classroom_students where id = $1', [
      place.id,
    ]);
    expect(kept.rows).toEqual([{ status: 'left', ended_by: teacher }]);
  });

  it('pages the roll in roll order, shows ended places on request, and hides codes from the principal', async () => {
    const made = await open('teacher', { name: 'Drama' });
    const add = (fullName: string, rollNumber?: number) =>
      client('teacher').learning.classrooms.place({
        ...as('teacher'),
        classroomId: made.id,
        fullName,
        ...(rollNumber ? { rollNumber } : {}),
      });
    const third = await add('Chathu');
    await add('Bimal', 2);
    const first = await add('Amal', 1);
    await client('teacher').learning.classrooms.endPlace({ ...as('teacher'), placeId: first.id });
    const page = (who: 'teacher' | 'principal', extra: Record<string, unknown> = {}) =>
      client(who).learning.classrooms.roll({ bondId: as(who).bondId, classroomId: made.id, ...extra });
    const seen: string[] = [];
    let cursor: string | null | undefined;
    do {
      const got = await page('teacher', { limit: 1, withEnded: true, ...(cursor ? { cursor } : {}) });
      seen.push(...got.items.map((p) => p.fullName ?? ''));
      cursor = got.nextCursor;
    } while (cursor);
    expect(seen).toEqual(['Amal', 'Bimal', 'Chathu']);
    expect((await page('teacher')).items.map((p) => p.fullName)).toEqual(['Bimal', 'Chathu']);
    const principalView = await page('principal');
    expect(principalView.items.map((p) => [p.inviteCode, p.notes])).toEqual([
      [null, null],
      [null, null],
    ]);
    expect((await page('teacher')).items.at(-1)?.id).toBe(third.id);
    await expect(page('teacher', { cursor: 'x' })).rejects.toMatchObject({ code: 'BAD_CURSOR' });
  });
});

describe(`learning.lessons on PostgreSQL ${['write', 'update', 'publish', 'withdraw', 'list', 'get', 'materials', 'addMaterial', 'updateMaterial', 'removeMaterial'].map((verb) => capabilityTag(`learning.lessons.${verb}`)).join(' ')}`, () => {
  const write = (title: string, extra: Record<string, unknown> = {}) =>
    client('teacher').learning.lessons.write({ ...as('teacher'), classroomId: classroom, title, ...extra });
  const step = (verb: 'publish' | 'withdraw', lessonId: string) =>
    client('teacher').learning.lessons[verb]({ ...as('teacher'), lessonId });
  const titles = async (who: 'teacher' | 'student' | 'principal', extra: Record<string, unknown> = {}) =>
    (
      await client(who).learning.lessons.list({ bondId: as(who).bondId, classroomId: classroom, limit: 100, ...extra })
    ).items.map((l) => l.title);

  it('writes drafts in order, shows them to the teacher only, and publishes once', async () => {
    const input = { ...as('teacher'), classroomId: classroom, title: '  Fractions  ', content: 'Halves' };
    const first = await client('teacher').learning.lessons.write(input);
    expect(first).toMatchObject({ title: 'Fractions', state: 'draft', publishedAt: null, validTo: null });
    expect(await client('teacher').learning.lessons.write(input)).toEqual(first);
    const second = await write('Decimals');
    expect(second.position).toBe(first.position + 1);
    expect(await titles('teacher')).toEqual(expect.arrayContaining(['Fractions', 'Decimals']));
    expect(await titles('student')).not.toContain('Fractions');
    expect(await titles('principal')).not.toContain('Fractions');
    await expect(
      client('student').learning.lessons.get({ bondId: studentBond, lessonId: first.id }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const published = await step('publish', first.id);
    expect(published.state).toBe('published');
    expect((await step('publish', first.id)).publishedAt).toBe(published.publishedAt);
    expect(await titles('student')).toContain('Fractions');
    expect(await titles('principal')).toContain('Fractions');
    await expect(
      client('student').learning.lessons.write({ ...as('student'), classroomId: classroom, title: 'Mine' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      client('teacher').learning.lessons.write({ ...as('teacher'), classroomId: closedClassroom, title: 'Late' }),
    ).rejects.toMatchObject({ code: 'CLASSROOM_CLOSED' });
  });

  it('changes only the fields named, withdraws and keeps the row', async () => {
    const lesson = await write('Ratios', { content: 'Parts' });
    const changed = await client('teacher').learning.lessons.update({ ...as('teacher'), lessonId: lesson.id, content: null });
    expect(changed).toMatchObject({ title: 'Ratios', content: null });
    await step('publish', lesson.id);
    const ended = await step('withdraw', lesson.id);
    expect(ended).toMatchObject({ state: 'ended' });
    expect(ended.validTo).not.toBeNull();
    expect((await step('withdraw', lesson.id)).validTo).toBe(ended.validTo);
    await expect(step('publish', lesson.id)).rejects.toMatchObject({ code: 'LESSON_WITHDRAWN' });
    await expect(
      client('teacher').learning.lessons.update({ ...as('teacher'), lessonId: lesson.id, title: 'X' }),
    ).rejects.toMatchObject({ code: 'LESSON_WITHDRAWN' });
    expect(await titles('student')).not.toContain('Ratios');
    expect(await titles('teacher')).not.toContain('Ratios');
    expect(await titles('teacher', { withWithdrawn: true })).toContain('Ratios');
    const kept = await pool.query('select withdrawn_by::text from public.lessons where id = $1', [lesson.id]);
    expect(kept.rows).toEqual([{ withdrawn_by: teacher }]);
  });

  it("keeps materials with their lesson's sight, and removes them keeping the row", async () => {
    const lesson = await write('Shapes');
    const add = (extra: Omit<LessonsAddMaterialInput, 'bondId' | 'idempotencyKey' | 'classroomId'>) =>
      client('teacher').learning.lessons.addMaterial({ ...as('teacher'), classroomId: classroom, ...extra });
    const onLesson = await add({ lessonId: lesson.id, title: 'Worksheet', kind: 'link', url: 'https://example.org/w' });
    const own = await add({ title: 'Reading list', kind: 'note', content: 'Chapter 3', pinned: true });
    await expect(add({ title: 'Empty', kind: 'link' })).rejects.toMatchObject({ code: 'MATERIAL_INCOMPLETE' });
    await expect(add({ lessonId: randomUUID(), title: 'Lost', kind: 'note', content: 'x' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    const seen = async (who: 'teacher' | 'student' | 'principal') =>
      (await client(who).learning.lessons.materials({ bondId: as(who).bondId, classroomId: classroom })).items.map(
        (m) => m.id,
      );
    expect(await seen('teacher')).toEqual(expect.arrayContaining([onLesson.id, own.id]));
    // The lesson is a draft: its material is out of the student's sight, the classroom's own is not.
    expect(await seen('student')).toContain(own.id);
    expect(await seen('student')).not.toContain(onLesson.id);
    await step('publish', lesson.id);
    expect(await seen('student')).toContain(onLesson.id);
    expect(
      (await client('student').learning.lessons.get({ bondId: studentBond, lessonId: lesson.id })).materials.map((m) => m.id),
    ).toEqual([onLesson.id]);
    await expect(
      client('teacher').learning.lessons.updateMaterial({ ...as('teacher'), materialId: onLesson.id, url: null }),
    ).rejects.toMatchObject({ code: 'MATERIAL_INCOMPLETE' });
    expect(
      await client('teacher').learning.lessons.updateMaterial({ ...as('teacher'), materialId: own.id, pinned: false }),
    ).toMatchObject({ pinned: false, content: 'Chapter 3' });
    const removed = await client('teacher').learning.lessons.removeMaterial({ ...as('teacher'), materialId: own.id });
    expect(removed.validTo).not.toBeNull();
    expect(await seen('principal')).not.toContain(own.id);
    await expect(
      client('teacher').learning.lessons.updateMaterial({ ...as('teacher'), materialId: own.id, title: 'Back' }),
    ).rejects.toMatchObject({ code: 'MATERIAL_REMOVED' });
  });

  it('pages lessons in order and refuses a cursor it did not make', async () => {
    const seen: string[] = [];
    let cursor: string | null | undefined;
    do {
      const got = await client('teacher').learning.lessons.list({
        bondId: teacherBond,
        classroomId: classroom,
        limit: 1,
        ...(cursor ? { cursor } : {}),
      });
      seen.push(...got.items.map((l) => l.id));
      cursor = got.nextCursor;
    } while (cursor);
    const stored = await pool.query(
      'select id::text from public.lessons where classroom_id = $1 and withdrawn_at is null order by order_index, id',
      [classroom],
    );
    expect(seen).toEqual(stored.rows.map((r) => r.id));
    await expect(
      client('teacher').learning.lessons.list({ bondId: teacherBond, classroomId: classroom, cursor: 'x' }),
    ).rejects.toMatchObject({ code: 'BAD_CURSOR' });
    await expect(
      client('stranger').learning.lessons.list({ bondId: strangerBond, classroomId: classroom }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe(`learning.notes on PostgreSQL ${['write', 'pin', 'withdraw', 'share', 'unshare', 'list'].map((verb) => capabilityTag(`learning.notes.${verb}`)).join(' ')}`, () => {
  const write = (content: string, extra: Record<string, unknown> = {}) =>
    client('teacher').learning.notes.write({ ...as('teacher'), classroomId: classroom, content, ...extra });
  const notes = async (who: 'teacher' | 'stranger' | 'student' | 'principal', extra: Record<string, unknown> = {}) =>
    (
      await client(who).learning.notes.list({ bondId: as(who).bondId, classroomId: classroom, limit: 100, ...extra })
    ).items;
  const contents = async (who: 'teacher' | 'stranger' | 'student' | 'principal') =>
    (await notes(who)).map((n) => n.content);
  const share = (noteId: string, audience: 'public' | 'internal') =>
    client('teacher').learning.notes.share({ ...as('teacher'), noteId, audience });

  // This file makes more calls in a minute than one account's budget (120) allows; the budget
  // itself is proven in platform.integration.ts, so each area here starts a fresh window.
  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
  });

  it('keeps a new note to its writer alone, whoever else may ask', async () => {
    const input = { ...as('teacher'), classroomId: classroom, content: 'Asha struggled with fractions today' };
    const note = await client('teacher').learning.notes.write(input);
    expect(note).toMatchObject({ mine: true, state: 'active', kind: 'note', shares: [], authorId: teacher });
    expect(await client('teacher').learning.notes.write(input)).toEqual(note);
    expect(await contents('teacher')).toContain(note.content);
    for (const who of ['student', 'principal', 'stranger'] as const) expect(await contents(who)).not.toContain(note.content);
    const stored = await pool.query('select visibility from public.classroom_notes where id = $1', [note.id]);
    expect(stored.rows).toEqual([{ visibility: 'private' }]);
    await expect(
      client('teacher').learning.notes.write({ ...as('teacher'), classroomId: closedClassroom, content: 'Late' }),
    ).rejects.toMatchObject({ code: 'CLASSROOM_CLOSED' });
    await expect(write('A fix', { corrects: randomUUID() })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const fix = await write('Asha struggled with decimals, not fractions', { corrects: note.id });
    expect(fix.corrects).toBe(note.id);
  });

  it('shares with the classroom or the school, once per audience, and takes it back', async () => {
    const note = await write('Bring your atlas on Monday', { kind: 'announcement' });
    const once = await share(note.id, 'public');
    expect(once.shares).toHaveLength(1);
    expect((await share(note.id, 'public')).shares).toEqual(once.shares);
    const seen = (await notes('student')).find((n) => n.id === note.id);
    // A reader sees the note and its writer, never the share itself.
    expect(seen).toMatchObject({ mine: false, authorId: teacher, shares: [] });
    expect(await contents('principal')).not.toContain(note.content);
    expect(await contents('stranger')).not.toContain(note.content);
    expect((await pool.query('select visibility from public.classroom_notes where id = $1', [note.id])).rows).toEqual([
      { visibility: 'class' },
    ]);

    const both = await share(note.id, 'internal');
    expect(await contents('principal')).toContain(note.content);
    expect(await contents('stranger')).toContain(note.content);
    const publicShare = both.shares.find((s) => s.audience === 'public');
    if (!publicShare) throw new Error('the public share is missing');
    const after = await client('teacher').learning.notes.unshare({ ...as('teacher'), shareId: publicShare.id });
    expect(after.shares.find((s) => s.id === publicShare.id)).toMatchObject({ state: 'ended' });
    expect(await contents('student')).not.toContain(note.content);
    expect(await contents('principal')).toContain(note.content);
    expect((await pool.query('select visibility from public.classroom_notes where id = $1', [note.id])).rows).toEqual([
      { visibility: 'private' },
    ]);
  });

  it('lets only the writer pin, share, unshare or withdraw, and a withdrawn note is read by no one', async () => {
    const note = await write('Staff: plan the sports day');
    const shared = await share(note.id, 'internal');
    const shareId = shared.shares[0]?.id;
    if (!shareId) throw new Error('the share is missing');
    // The stranger teaches in the school and can read it, but didn't write it; and
    // Cedar refuses them the write verbs on a classroom they don't teach.
    await expect(
      client('stranger').learning.notes.pin({ ...as('stranger'), noteId: note.id, pinned: true }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      client('principal').learning.notes.unshare({ ...as('principal'), shareId }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(
      await client('teacher').learning.notes.pin({ ...as('teacher'), noteId: note.id, pinned: true }),
    ).toMatchObject({ pinned: true, content: note.content });

    const gone = await client('teacher').learning.notes.withdraw({ ...as('teacher'), noteId: note.id });
    expect(gone).toMatchObject({ state: 'ended' });
    expect(gone.validTo).not.toBeNull();
    expect(gone.shares.every((s) => s.state === 'ended')).toBe(true);
    expect(await contents('principal')).not.toContain(note.content);
    expect(await contents('teacher')).not.toContain(note.content);
    expect((await notes('teacher', { withWithdrawn: true })).map((n) => n.id)).toContain(note.id);
    await expect(share(note.id, 'public')).rejects.toMatchObject({ code: 'NOTE_WITHDRAWN' });
    const kept = await pool.query('select withdrawn_by::text from public.classroom_notes where id = $1', [note.id]);
    expect(kept.rows).toEqual([{ withdrawn_by: teacher }]);
  });

  it("refuses another writer's note it can read, as not the writer's", async () => {
    // Another account writes in the same classroom only through the database here; the API
    // checks the writer, not just the classroom.
    const other = await pool.query<{ id: string }>(
      `insert into public.classroom_notes (classroom_id, author_id, content) values ($1, $2, 'Not yours')
       returning id::text`,
      [classroom, principal],
    );
    const id = other.rows[0]?.id;
    if (!id) throw new Error('no note');
    await pool.query(
      "insert into public.classroom_note_shares (note_id, audience, shared_by) values ($1, 'public', $2)",
      [id, principal],
    );
    expect(await contents('teacher')).toContain('Not yours');
    await expect(
      client('teacher').learning.notes.pin({ ...as('teacher'), noteId: id, pinned: true }),
    ).rejects.toMatchObject({ code: 'NOT_THE_WRITER' });
    await pool.query("update public.classroom_note_shares set withdrawn_at = now() where note_id = $1", [id]);
    await expect(
      client('teacher').learning.notes.withdraw({ ...as('teacher'), noteId: id }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('pages newest first and refuses a cursor it did not make', async () => {
    const seen: string[] = [];
    let cursor: string | null | undefined;
    do {
      const got = await client('teacher').learning.notes.list({
        bondId: teacherBond,
        classroomId: classroom,
        limit: 1,
        ...(cursor ? { cursor } : {}),
      });
      seen.push(...got.items.map((n) => n.id));
      cursor = got.nextCursor;
    } while (cursor);
    const stored = await pool.query(
      `select id::text from public.classroom_notes
        where classroom_id = $1 and withdrawn_at is null and author_id = $2
        order by date_trunc('milliseconds', created_at) desc, id desc`,
      [classroom, teacher],
    );
    expect(seen).toEqual(expect.arrayContaining(stored.rows.map((r) => r.id)));
    expect(new Set(seen).size).toBe(seen.length);
    await expect(
      client('teacher').learning.notes.list({ bondId: teacherBond, classroomId: classroom, cursor: 'x' }),
    ).rejects.toMatchObject({ code: 'BAD_CURSOR' });
  });
});

describe(`learning.relations moments on PostgreSQL ${['noteMoment', 'reveal', 'withdraw', 'moments'].map((verb) => capabilityTag(`learning.relations.${verb}`)).join(' ')}`, () => {
  let asha = '';
  let ravi = '';
  const other = randomUUID();
  const note = (placeId: string, content: string, extra: Record<string, unknown> = {}) =>
    client('teacher').learning.relations.noteMoment({
      ...as('teacher'),
      classroomId: classroom,
      placeId,
      content,
      ...extra,
    });
  const seen = async (who: 'teacher' | 'stranger' | 'student', classroomId = classroom) =>
    (
      await client(who).learning.relations.moments({ bondId: as(who).bondId, classroomId, limit: 100 })
    ).items.map((m) => m.content);
  const reveal = (observationId: string, visibility: 'private' | 'student_visible' | 'handover_visible') =>
    client('teacher').learning.relations.reveal({ ...as('teacher'), observationId, visibility });

  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    const places = await pool.query<{ id: string; full_name: string }>(
      'select id::text, full_name from public.classroom_students where classroom_id = $1',
      [classroom],
    );
    asha = places.rows.find((p) => p.full_name === 'Asha')?.id ?? '';
    ravi = places.rows.find((p) => p.full_name === 'Ravi')?.id ?? '';
    // Asha is also on the stranger's roll, in another classroom of the school.
    await pool.query(
      "insert into public.classrooms(id,school_id,teacher_id,name,is_archived) values ($1,$2,$3,'Grade 7 science',false)",
      [other, school, stranger],
    );
    await pool.query(
      "insert into public.classroom_students(classroom_id,student_id,full_name,roll_number) values ($1,$2,'Asha',1)",
      [other, student],
    );
  });

  it('keeps a new moment to its writer, even from the principal and the student', async () => {
    const input = { ...as('teacher'), classroomId: classroom, placeId: asha, content: 'Asha asked a sharp question', kind: 'positive' as const, honestyDeclared: true };
    const moment = await client('teacher').learning.relations.noteMoment(input);
    expect(moment).toMatchObject({ mine: true, visibility: 'private', personId: student, placeId: asha });
    expect(await client('teacher').learning.relations.noteMoment(input)).toEqual(moment);
    expect(await seen('teacher')).toContain(moment.content);
    expect(await seen('student')).not.toContain(moment.content);
    expect(await seen('stranger', other)).not.toContain(moment.content);
    await expect(
      client('principal').learning.relations.moments({ bondId: principalBond, classroomId: classroom }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    // The principal's database account can't read it either.
    const direct = await pool.connect();
    try {
      await direct.query('begin');
      await direct.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ canonical_account_id: principal, sub: principalSubject, role: 'authenticated' }),
      ]);
      await direct.query('set local role authenticated');
      // The session really is the principal's, so an empty answer means the rules refused.
      expect((await direct.query('select public.get_my_id()::text as id')).rows).toEqual([{ id: principal }]);
      const rows = await direct.query('select id from public.student_observations where id = $1', [moment.id]);
      expect(rows.rows).toEqual([]);
    } finally {
      await direct.query('rollback');
      direct.release();
    }
    // An unclaimed place takes a moment too; a place not on this roll doesn't.
    expect((await note(ravi, 'Ravi was quiet today')).personId).toBeNull();
    await expect(note(randomUUID(), 'Nobody')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('shows a moment to the student, or hands it over to their other teachers, and takes it back', async () => {
    const moment = await note(asha, 'Asha is ready for harder problems', { kind: 'growth' });
    await reveal(moment.id, 'student_visible');
    expect(await seen('student')).toContain(moment.content);
    expect(await seen('stranger', other)).not.toContain(moment.content);
    await reveal(moment.id, 'handover_visible');
    expect(await seen('student')).not.toContain(moment.content);
    const handed = (
      await client('stranger').learning.relations.moments({ bondId: strangerBond, classroomId: other, limit: 100 })
    ).items.find((m) => m.id === moment.id);
    expect(handed).toMatchObject({ mine: false, authorId: teacher });
    await expect(
      client('stranger').learning.relations.reveal({ ...as('stranger'), observationId: moment.id, visibility: 'private' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const gone = await client('teacher').learning.relations.withdraw({ ...as('teacher'), observationId: moment.id });
    expect(gone.validTo).not.toBeNull();
    expect(await seen('stranger', other)).not.toContain(moment.content);
    expect(await seen('teacher')).not.toContain(moment.content);
    await expect(reveal(moment.id, 'student_visible')).rejects.toMatchObject({ code: 'OBSERVATION_FIXED' });
  });

  it("refuses a moment it can read but didn't write, and pages newest first", async () => {
    const theirs = await client('stranger').learning.relations.noteMoment({
      ...as('stranger'),
      classroomId: other,
      placeId: (
        await pool.query<{ id: string }>('select id::text from public.classroom_students where classroom_id = $1', [other])
      ).rows[0]?.id ?? '',
      content: 'Asha helps others in science',
    });
    await client('stranger').learning.relations.reveal({ ...as('stranger'), observationId: theirs.id, visibility: 'handover_visible' });
    expect(await seen('teacher')).toContain(theirs.content);
    await expect(
      client('teacher').learning.relations.withdraw({ ...as('teacher'), observationId: theirs.id }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const ids: string[] = [];
    let cursor: string | null | undefined;
    do {
      const got = await client('teacher').learning.relations.moments({
        bondId: teacherBond,
        classroomId: classroom,
        limit: 1,
        ...(cursor ? { cursor } : {}),
      });
      ids.push(...got.items.map((m) => m.id));
      cursor = got.nextCursor;
    } while (cursor);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(theirs.id);
    await expect(
      client('teacher').learning.relations.moments({ bondId: teacherBond, classroomId: classroom, cursor: 'x' }),
    ).rejects.toMatchObject({ code: 'BAD_CURSOR' });
  });
});

describe(`learning.notes records on PostgreSQL ${['writeRecord', 'makeOfficial', 'correctRecord', 'respond', 'records'].map((verb) => capabilityTag(`learning.notes.${verb}`)).join(' ')}`, () => {
  let asha = '';
  let ravi = '';
  const records = async (who: 'teacher' | 'student' | 'principal') =>
    (await client(who).learning.notes.records({ bondId: as(who).bondId, classroomId: classroom, limit: 100 })).items;
  const told = async (recordId: string) =>
    (
      await pool.query<{ effect_name: string; tell: string }>(
        "select effect_name, payload->>'tell' as tell from public.external_effect_intents where payload->>'recordId' = $1 order by created_at",
        [recordId],
      )
    ).rows;

  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    const places = await pool.query<{ id: string; full_name: string }>(
      'select id::text, full_name from public.classroom_students where classroom_id = $1',
      [classroom],
    );
    asha = places.rows.find((p) => p.full_name === 'Asha')?.id ?? '';
    ravi = places.rows.find((p) => p.full_name === 'Ravi')?.id ?? '';
  });

  it('writes a record openly, tells the student in the same transaction, and shows it to them', async () => {
    const input = {
      ...as('teacher'),
      classroomId: classroom,
      placeId: asha,
      content: 'Asha missed three lab sessions this term',
      reason: 'Attendance follow-up the school asked for',
    };
    const record = await client('teacher').learning.notes.writeRecord(input);
    expect(record).toMatchObject({ personId: student, recordedById: teacher, state: 'written', responses: [] });
    expect(await client('teacher').learning.notes.writeRecord(input)).toEqual(record);
    expect(await told(record.id)).toEqual([{ effect_name: 'record.written', tell: student }]);
    expect((await records('student')).map((r) => r.id)).toContain(record.id);
    expect((await records('principal')).map((r) => r.id)).toContain(record.id);
    await expect(
      client('teacher').learning.notes.writeRecord({ ...input, ...as('teacher'), placeId: ravi }),
    ).rejects.toMatchObject({ code: 'NOT_IN_CLASSROOM' });
    await expect(
      client('stranger').learning.notes.records({ bondId: strangerBond, classroomId: classroom }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('corrects only once, by its writer, keeping the old one readable and marked', async () => {
    const first = await client('principal').learning.notes.writeRecord({
      ...as('principal'),
      classroomId: classroom,
      placeId: asha,
      content: 'Praised at assembly for the science fair',
      reason: 'Recognition for the school record',
    });
    await expect(
      client('teacher').learning.notes.correctRecord({ ...as('teacher'), recordId: first.id, content: 'x', reason: 'y' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const fix = await client('principal').learning.notes.correctRecord({
      ...as('principal'),
      recordId: first.id,
      content: 'Praised at assembly for the maths fair',
      reason: 'It was the maths fair',
    });
    expect(fix.correctsId).toBe(first.id);
    const old = (await records('student')).find((r) => r.id === first.id);
    expect(old).toMatchObject({ state: 'corrected', correctedBy: fix.id, content: first.content });
    expect((await told(fix.id)).map((t) => t.effect_name)).toEqual(['record.corrected']);
    await expect(
      client('principal').learning.notes.correctRecord({ ...as('principal'), recordId: first.id, content: 'z', reason: 'z' }),
    ).rejects.toMatchObject({ code: 'RECORD_CORRECTED' });
  });

  it("lets the student answer, beside the record, and tells its writer; no one else answers", async () => {
    const record = (await records('student')).find((r) => r.recordedById === teacher);
    if (!record) throw new Error('no record');
    const answered = await client('student').learning.notes.respond({
      ...as('student'),
      recordId: record.id,
      content: 'I was in hospital for two of them',
    });
    expect(answered.responses.map((a) => a.content)).toEqual(['I was in hospital for two of them']);
    expect((await records('teacher')).find((r) => r.id === record.id)?.responses).toHaveLength(1);
    expect((await told(record.id)).map((t) => [t.effect_name, t.tell])).toContainEqual(['record.answered', teacher]);
    await expect(
      client('teacher').learning.notes.respond({ ...as('teacher'), recordId: record.id, content: 'No' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('makes a note official as a copy, by its writer only; the note stays private', async () => {
    const note = await client('teacher').learning.notes.write({
      ...as('teacher'),
      classroomId: classroom,
      content: 'Asha seems tired in the mornings',
    });
    const record = await client('teacher').learning.notes.makeOfficial({
      ...as('teacher'),
      noteId: note.id,
      placeId: asha,
      reason: 'Welfare check the school asked for',
    });
    expect(record).toMatchObject({ content: note.content, madeFromId: note.id });
    const seen = (await records('student')).find((r) => r.id === record.id);
    // The student reads the record, not which private note it came from, nor the note.
    expect(seen).toMatchObject({ content: note.content, madeFromId: null });
    const notes = await client('student').learning.notes.list({ bondId: studentBond, classroomId: classroom, limit: 100 });
    expect(notes.items.map((n) => n.id)).not.toContain(note.id);
    await expect(
      client('principal').learning.notes.makeOfficial({ ...as('principal'), noteId: note.id, placeId: asha, reason: 'x' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe(`a student's work across classrooms on PostgreSQL ${['upcoming', 'handedIn'].map((verb) => capabilityTag(`learning.assignments.${verb}`)).join(' ')}`, () => {
  const otherClassroom = randomUUID();
  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    // A classroom of the same school the student is not on, with work due soon.
    await pool.query(
      `insert into public.classrooms(id,school_id,teacher_id,name) values ($1,$2,$3,'Grade 8 science')`,
      [otherClassroom, school, stranger],
    );
    await pool.query(
      `insert into public.assignments(classroom_id,title,due_date) values ($1,'Not my class',now() + interval '1 hour')`,
      [otherClassroom],
    );
  });

  it('shows what is due next in my classrooms only, soonest first, with my own work', async () => {
    const later = await set('Across: later', { dueAt: '2099-03-01T08:00:00Z' });
    const sooner = await set('Across: sooner', { dueAt: '2098-12-01T08:00:00Z' });
    const withdrawn = await set('Across: withdrawn', { dueAt: '2098-11-01T08:00:00Z' });
    await client('teacher').learning.assignments.withdraw({
      ...as('teacher'),
      assignmentId: withdrawn.id,
    });
    const closed = await set('Across: closed', { dueAt: '2098-11-02T08:00:00Z' });
    await client('teacher').learning.assignments.close({ ...as('teacher'), assignmentId: closed.id });
    await pool.query(
      `insert into public.assignments(classroom_id,title,due_date) values ($1,'Across: past',now() - interval '1 day')`,
      [classroom],
    );

    const next = await client('student').learning.assignments.upcoming({
      bondId: studentBond,
      limit: 50,
    });
    const titles = next.items.map((i) => i.assignment.title);
    expect(titles.indexOf('Across: sooner')).toBeLessThan(titles.indexOf('Across: later'));
    for (const hidden of ['Not my class', 'Across: withdrawn', 'Across: closed', 'Across: past'])
      expect(titles, hidden).not.toContain(hidden);
    const due = next.items.map((i) => Date.parse(i.assignment.dueAt ?? ''));
    expect(due).toEqual([...due].sort((a, b) => a - b));
    expect(next.items.every((i) => i.classroomName === 'Grade 7 maths')).toBe(true);
    expect(next.items.every((i) => i.assignment.state === 'open')).toBe(true);
    // The first six by default.
    expect(
      (await client('student').learning.assignments.upcoming({ bondId: studentBond })).items.length,
    ).toBeLessThanOrEqual(6);

    await client('student').learning.assignments.submit({
      ...as('student'),
      assignmentId: sooner.id,
      answer: 'Done early.',
    });
    const after = await client('student').learning.assignments.upcoming({
      bondId: studentBond,
      limit: 50,
    });
    expect(after.items.find((i) => i.assignment.id === sooner.id)?.mine).toMatchObject({
      late: false,
      mark: null,
    });
    expect(after.items.find((i) => i.assignment.id === later.id)?.mine).toBeNull();
  });

  it('lists the work I handed in, newest first, page by page, and in one classroom', async () => {
    const first = await client('student').learning.assignments.handedIn({
      bondId: studentBond,
      limit: 1,
    });
    expect(first.items).toHaveLength(1);
    expect(first.items[0]).toMatchObject({
      classroomName: 'Grade 7 maths',
      assignment: { title: 'Across: sooner' },
    });
    expect(first.nextCursor).not.toBeNull();
    const rest = await client('student').learning.assignments.handedIn({
      bondId: studentBond,
      cursor: first.nextCursor ?? undefined,
      limit: 100,
    });
    expect(rest.items.length).toBeGreaterThan(0);
    expect(rest.items.map((i) => i.assignment.id)).not.toContain(first.items[0]?.assignment.id);
    expect(rest.items.every((i) => i.mine !== null)).toBe(true);
    const handed = [...first.items, ...rest.items].map((i) => Date.parse(i.mine?.handedInAt ?? ''));
    expect(handed).toEqual([...handed].sort((a, b) => b - a));

    expect(
      (
        await client('student').learning.assignments.handedIn({
          bondId: studentBond,
          classroomId: otherClassroom,
        })
      ).items,
    ).toEqual([]);
    await expect(
      client('student').learning.assignments.handedIn({ bondId: studentBond, cursor: 'nope' }),
    ).rejects.toMatchObject({ code: 'BAD_CURSOR' });
  });

  it('is for the student alone: not a teacher, principal or another person’s bond', async () => {
    for (const who of ['teacher', 'principal', 'stranger'] as const) {
      await expect(
        client(who).learning.assignments.upcoming({ bondId: as(who).bondId }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        client(who).learning.assignments.handedIn({ bondId: as(who).bondId }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
    await expect(
      client('teacher').learning.assignments.upcoming({ bondId: studentBond }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

// ops.staff shares this school's fixture: its principal, teachers and classroom.
describe(`ops.staff logbook on PostgreSQL ${['writeNote', 'pinNote', 'checkNote', 'withdrawNote', 'notes'].map((verb) => capabilityTag(`ops.staff.${verb}`)).join(' ')}`, () => {
  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    // The live table and its live policies (14 Dec schema dump), then the migration.
    await pool.query(`
      create table public.principal_notes (id uuid primary key default gen_random_uuid(),
        school_id uuid not null, author_id uuid not null references public.users(id) on delete cascade,
        content text not null, note_type text not null default 'note'
          check (note_type = any (array['todo', 'observation', 'decision', 'reminder', 'note'])),
        is_pinned boolean not null default false, is_done boolean not null default false,
        context_teacher_id uuid references public.users(id) on delete set null,
        context_classroom_id uuid references public.classrooms(id) on delete set null,
        created_at timestamptz not null default now(), updated_at timestamptz not null default now());
      alter table public.principal_notes enable row level security;
      grant select, insert, update, delete on public.principal_notes to authenticated;
      create policy "principal_notes_delete" on public.principal_notes for delete to authenticated
        using ((author_id = get_my_id()));
      create policy "principal_notes_insert" on public.principal_notes for insert to authenticated
        with check ((author_id = get_my_id()));
      create policy "principal_notes_own_read" on public.principal_notes for select to authenticated
        using ((author_id = get_my_id()));
      create policy "principal_notes_update" on public.principal_notes for update to authenticated
        using ((author_id = get_my_id()));
    `);
    await pool.query(
      await readFile(new URL('20270101240000_principal_logbook.sql', migrations), 'utf8'),
    );
  });
  afterAll(async () => {
    await pool.query('drop table if exists public.principal_notes');
  });

  const write = (fields: Record<string, unknown>, who: Who = 'principal') =>
    client(who).ops.staff.writeNote({ ...as(who), content: 'Entry', ...fields } as never);
  const logbook = async (extra: Record<string, unknown> = {}) =>
    (await client('principal').ops.staff.notes({ bondId: principalBond, limit: 100, ...extra }))
      .items;

  it('keeps an entry to its writer, about a teacher and classroom of the school', async () => {
    const entry = await write({
      content: 'Walk through Grade 7 maths',
      kind: 'observation',
      aboutTeacherId: teacher,
      aboutClassroomId: classroom,
      targetAt: '2099-02-01T09:00:00+05:30',
    });
    expect(entry).toMatchObject({
      institutionId: school,
      authorId: principal,
      kind: 'observation',
      aboutTeacherId: teacher,
      aboutClassroomId: classroom,
      state: 'active',
      done: false,
    });
    expect((await logbook()).map((e) => e.id)).toContain(entry.id);

    // Nobody else reads it, not even through the table: not the teacher it is about.
    for (const who of ['teacher', 'student', 'stranger'] as const)
      await expect(
        client(who).ops.staff.notes({ bondId: as(who).bondId }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query(`select set_config('request.jwt.claims',$1,true)`, [
        JSON.stringify({ sub: teacherSubject, role: 'authenticated' }),
      ]);
      await db.query('set local role authenticated');
      expect((await db.query('select public.get_my_id()::text as me')).rows[0].me).toBe(teacher);
      expect((await db.query('select id from public.principal_notes')).rows).toEqual([]);
    } finally {
      await db.query('rollback');
      db.release();
    }
  });

  it('refuses a teacher or classroom outside the school, and anyone but the principal', async () => {
    await expect(write({ aboutTeacherId: student })).rejects.toMatchObject({
      code: 'NOT_IN_SCHOOL',
    });
    await expect(write({ aboutClassroomId: randomUUID() })).rejects.toMatchObject({
      code: 'NOT_IN_SCHOOL',
    });
    await expect(write({}, 'teacher')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('checks a to-do off and keeps it, pins, corrects and withdraws without losing a row', async () => {
    const todo = await write({ content: 'Call the zonal office', kind: 'todo' });
    expect((await logbook({ openOnly: true })).map((e) => e.id)).toContain(todo.id);
    const checked = await client('principal').ops.staff.checkNote({
      ...as('principal'),
      noteId: todo.id,
      done: true,
    });
    expect(checked).toMatchObject({ done: true, content: 'Call the zonal office' });
    expect((await logbook({ openOnly: true })).map((e) => e.id)).not.toContain(todo.id);
    expect((await logbook({ kind: 'todo' })).map((e) => e.id)).toContain(todo.id);

    const pinned = await client('principal').ops.staff.pinNote({
      ...as('principal'),
      noteId: todo.id,
      pinned: true,
    });
    expect(pinned.pinned).toBe(true);

    const fixed = await write({ content: 'Call the zonal office on Monday', kind: 'todo', corrects: todo.id });
    expect(fixed.corrects).toBe(todo.id);
    await expect(write({ corrects: randomUUID() })).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const gone = await client('principal').ops.staff.withdrawNote({
      ...as('principal'),
      noteId: todo.id,
    });
    expect(gone.state).toBe('ended');
    expect((await logbook()).map((e) => e.id)).not.toContain(todo.id);
    await expect(
      client('principal').ops.staff.pinNote({ ...as('principal'), noteId: todo.id, pinned: false }),
    ).rejects.toMatchObject({ code: 'ENTRY_WITHDRAWN' });
    const kept = await pool.query('select withdrawn_by::text from public.principal_notes where id = $1', [
      todo.id,
    ]);
    expect(kept.rows[0].withdrawn_by).toBe(principal);
  });

  it('pages newest first', async () => {
    for (const n of [1, 2, 3]) await write({ content: `Page ${n}` });
    const first = await client('principal').ops.staff.notes({ bondId: principalBond, limit: 2 });
    expect(first.items.map((e) => e.content)).toEqual(['Page 3', 'Page 2']);
    const next = await client('principal').ops.staff.notes({
      bondId: principalBond,
      limit: 2,
      cursor: first.nextCursor ?? undefined,
    });
    expect(next.items[0]?.content).toBe('Page 1');
  });
});

describe(`ops.staff presence and leave on PostgreSQL ${['checkIn', 'checkOut', 'myPresence', 'requestLeave', 'withdrawLeave', 'grantLeave', 'refuseLeave', 'myLeaves', 'schoolLeaves', 'today'].map((verb) => capabilityTag(`ops.staff.${verb}`)).join(' ')}`, () => {
  let day = '';
  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    // The school's time zone, the names the principal's day shows, and the two staff tables
    // with their live policies (14 Dec schema dump); then the migration.
    await pool.query(`
      create table public.schools (id uuid primary key, name text not null,
        timezone text not null default 'Asia/Colombo');
      alter table public.users add column full_name text not null default 'Sanctuary User';
      create table public.staff_attendance (id uuid primary key default gen_random_uuid(),
        user_id uuid not null references public.users(id) on delete cascade, school_id uuid not null,
        check_in timestamptz default now(), check_out timestamptz, status text default 'present',
        notes text, created_at timestamptz default now(), date date not null default current_date);
      create table public.staff_leaves (id uuid primary key default gen_random_uuid(),
        user_id uuid not null references public.users(id) on delete cascade, school_id uuid not null,
        leave_type text not null, start_date date not null, end_date date not null, reason text,
        status text not null default 'pending', reviewed_by uuid references public.users(id),
        reviewed_at timestamptz, created_at timestamptz not null default now());
      alter table public.staff_attendance enable row level security;
      alter table public.staff_leaves enable row level security;
      grant select, insert, update on public.staff_attendance, public.staff_leaves to authenticated;
      create policy "Users can view their own attendance" on public.staff_attendance for select
        to authenticated using ((user_id = get_my_id()));
      create policy "Users can manage their own leave requests" on public.staff_leaves for all
        to authenticated using ((user_id = get_my_id())) with check ((user_id = get_my_id()));
    `);
    await pool.query(`insert into public.schools(id, name) values ($1, 'Fixture school')`, [school]);
    await pool.query(`update public.users set full_name = 'Teacher' where id = $1`, [teacher]);
    await pool.query(`update public.users set display_name = 'Mr Stranger' where id = $1`, [stranger]);
    const sql = await readFile(new URL('20270101260000_staff_presence_and_leave.sql', migrations), 'utf8');
    await pool.query(sql);
    // Safe to apply repeatedly.
    await pool.query(sql);
    day = (
      await pool.query<{ d: string }>(
        `select to_char((now() at time zone 'Asia/Colombo')::date, 'YYYY-MM-DD') as d`,
      )
    ).rows[0]?.d ?? '';
  });
  afterAll(async () => {
    await pool.query(`
      drop function if exists public.school_staff_on(uuid, date);
      drop table if exists public.staff_attendance, public.staff_leaves, public.schools;
      drop function if exists public.is_staff_of_school(uuid), public.is_principal_of_school(uuid);
      alter table public.users drop column if exists full_name;
    `);
  });

  const staff = (who: Who) => client(who).ops.staff;
  const bond = (who: Who) => ({ bondId: as(who).bondId });

  it("keeps one day per person on the school's date, and the latest check-out", async () => {
    await expect(staff('stranger').checkOut(as('stranger'))).rejects.toMatchObject({
      code: 'NOT_CHECKED_IN',
    });
    const first = await staff('teacher').checkIn(as('teacher'));
    expect(first).toMatchObject({ personId: teacher, institutionId: school, onDate: day, leftAt: null });
    const again = await staff('teacher').checkIn(as('teacher'));
    expect(again.id).toBe(first.id);
    const left = await staff('teacher').checkOut(as('teacher'));
    expect(left.id).toBe(first.id);
    expect(left.leftAt).not.toBeNull();
    const mine = await staff('teacher').myPresence(bond('teacher'));
    expect(mine.items.map((d) => d.id)).toEqual([first.id]);
    // A colleague sees only their own days, and a student has none to keep.
    expect((await staff('stranger').myPresence(bond('stranger'))).items).toEqual([]);
    await expect(staff('student').checkIn(as('student'))).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('asks for leave, refuses bad days, and never lets staff decide their own', async () => {
    await expect(
      staff('teacher').requestLeave({ ...as('teacher'), kind: 'sick', startsOn: '2099-03-05', endsOn: '2099-03-04' }),
    ).rejects.toMatchObject({ code: 'LEAVE_DATES' });
    const asked = await staff('teacher').requestLeave({
      ...as('teacher'),
      kind: 'annual',
      startsOn: '2099-03-01',
      endsOn: '2099-03-05',
      reason: 'Family wedding',
    });
    expect(asked).toMatchObject({ personId: teacher, state: 'requested', kind: 'annual', decidedAt: null });
    await expect(
      staff('teacher').requestLeave({ ...as('teacher'), kind: 'casual', startsOn: '2099-03-05', endsOn: '2099-03-06' }),
    ).rejects.toMatchObject({ code: 'LEAVE_OVERLAPS' });

    // Only the principal decides; a colleague cannot even see it.
    await expect(staff('teacher').grantLeave({ ...as('teacher'), leaveId: asked.id })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      staff('stranger').withdrawLeave({ ...as('stranger'), leaveId: asked.id }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    // The live policy let a person approve their own leave; the migration closes that.
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query(`select set_config('request.jwt.claims',$1,true)`, [
        JSON.stringify({ sub: teacherSubject, role: 'authenticated' }),
      ]);
      await db.query('set local role authenticated');
      await expect(
        db.query(`update public.staff_leaves set status = 'approved' where id = $1`, [asked.id]),
      ).rejects.toThrow(/row-level security/);
    } finally {
      await db.query('rollback');
      db.release();
    }

    const granted = await staff('principal').grantLeave({ ...as('principal'), leaveId: asked.id });
    expect(granted).toMatchObject({ state: 'granted', reviewedById: principal });
    await expect(
      staff('principal').refuseLeave({ ...as('principal'), leaveId: asked.id }),
    ).rejects.toMatchObject({ code: 'LEAVE_DECIDED' });
    await expect(
      staff('teacher').withdrawLeave({ ...as('teacher'), leaveId: asked.id }),
    ).rejects.toMatchObject({ code: 'LEAVE_DECIDED' });

    const own = await staff('principal').requestLeave({
      ...as('principal'),
      kind: 'casual',
      startsOn: '2099-04-01',
      endsOn: '2099-04-01',
    });
    await expect(staff('principal').grantLeave({ ...as('principal'), leaveId: own.id })).rejects.toMatchObject({
      code: 'OWN_REQUEST',
    });
  });

  it('keeps refused and taken-back requests, ended, and lists them by state', async () => {
    const a = await staff('stranger').requestLeave({ ...as('stranger'), kind: 'other', startsOn: '2099-05-01', endsOn: '2099-05-02' });
    const b = await staff('stranger').requestLeave({ ...as('stranger'), kind: 'sick', startsOn: '2099-06-01', endsOn: '2099-06-01' });
    const refused = await staff('principal').refuseLeave({ ...as('principal'), leaveId: a.id });
    expect(refused).toMatchObject({ state: 'ended', withdrawnAt: null });
    const back = await staff('stranger').withdrawLeave({ ...as('stranger'), leaveId: b.id });
    expect(back.state).toBe('ended');
    expect(back.withdrawnAt).not.toBeNull();
    const ended = await staff('stranger').myLeaves({ ...bond('stranger'), state: 'ended' });
    expect(ended.items.map((l) => l.id).sort()).toEqual([a.id, b.id].sort());
    expect((await staff('stranger').myLeaves({ ...bond('stranger'), state: 'granted' })).items).toEqual([]);
    const all = await staff('principal').schoolLeaves({ ...bond('principal'), limit: 100 });
    expect(all.items.map((l) => l.personId)).toEqual(expect.arrayContaining([teacher, stranger, principal]));
    await expect(staff('teacher').schoolLeaves(bond('teacher'))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const firstPage = await staff('principal').schoolLeaves({ ...bond('principal'), limit: 2 });
    const secondPage = await staff('principal').schoolLeaves({
      ...bond('principal'),
      limit: 2,
      cursor: firstPage.nextCursor ?? undefined,
    });
    expect(secondPage.items.map((l) => l.id)).not.toContain(firstPage.items[0]?.id);
  });

  it("shows the principal the school's day: who is in, who is on leave, what waits", async () => {
    const away = await staff('stranger').requestLeave({ ...as('stranger'), kind: 'sick', startsOn: day, endsOn: day });
    await staff('principal').grantLeave({ ...as('principal'), leaveId: away.id });
    await staff('stranger').requestLeave({ ...as('stranger'), kind: 'annual', startsOn: '2099-07-01', endsOn: '2099-07-02' });
    const now = await staff('principal').today(bond('principal'));
    expect(now.onDate).toBe(day);
    const byId = Object.fromEntries(now.staff.map((s) => [s.personId, s]));
    // Earlier blocks made more classrooms; the count is of this school's standing ones.
    const taught = await pool.query<{ n: number }>(
      'select count(*)::int as n from public.classrooms where school_id = $1 and teacher_id = $2 and deleted_at is null',
      [school, teacher],
    );
    expect(byId[teacher]).toMatchObject({
      displayName: 'Teacher',
      capacity: 'teacher',
      onLeave: false,
      classrooms: taught.rows[0]?.n,
    });
    expect(byId[teacher]?.arrivedAt).not.toBeNull();
    expect(byId[stranger]).toMatchObject({ displayName: 'Mr Stranger', onLeave: true, arrivedAt: null });
    expect(byId[principal]).toMatchObject({ capacity: 'principal' });
    expect(byId[student]).toBeUndefined();
    expect(now).toMatchObject({ present: 1, onLeave: 1, notIn: 1, waitingLeave: 2 });
    await expect(staff('teacher').today(bond('teacher'))).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe(`ops.attendance on PostgreSQL ${['myClasses', 'roll', 'markRoll', 'correctMark', 'history', 'mine', 'schoolDay', 'report'].map((verb) => capabilityTag(`ops.attendance.${verb}`)).join(' ')}`, () => {
  const pupil = '01234567-89ab-8101-8000-a1a2a3a4a511';
  const otherPupil = '01234567-89ab-8101-8000-a1a2a3a4a512';
  const cycle = randomUUID();
  const sevenB = randomUUID();
  const sevenC = randomUUID();
  let day = '';
  let made: string[] = [];
  const shift = (days: number) =>
    new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    day = (
      await pool.query<{ d: string }>(
        `select to_char((now() at time zone 'Asia/Colombo')::date, 'YYYY-MM-DD') as d`,
      )
    ).rows[0]?.d ?? '';
    // The live helpers the grade-class policies call, where the foundation database lacks them.
    made = (
      await pool.query<{ name: string }>(
        `select n.name from unnest(array['has_capacity_in_school', 'academic_lifecycle_is_school_member']) as n(name)
          where not exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace
                             where s.nspname = 'public' and p.proname = n.name)`,
      )
    ).rows.map((r) => r.name);
    if (made.includes('has_capacity_in_school'))
      await pool.query(`create function public.has_capacity_in_school(p_capacity text, p_school_id uuid)
        returns boolean language plpgsql security definer as $f$
        begin return exists (select 1 from public.bonds where user_id = public.get_my_id()
          and capacity = p_capacity and entity_id = p_school_id::text); end; $f$`);
    if (made.includes('academic_lifecycle_is_school_member'))
      await pool.query(`create function public.academic_lifecycle_is_school_member(p_school_id uuid)
        returns boolean language sql stable security definer set search_path to 'public', 'pg_temp' as $f$
        select public.get_my_id() is not null and (
          public.has_capacity_in_school('student', p_school_id)
          or public.has_capacity_in_school('teacher', p_school_id)
          or public.has_capacity_in_school('principal', p_school_id)); $f$`);
    // The grade-class tables with their live columns, checks and policies (14 Dec schema dump);
    // then the migration.
    await pool.query(`
      create table public.schools (id uuid primary key, name text not null,
        timezone text not null default 'Asia/Colombo');
      create table public.academic_cycles (id uuid primary key, school_id uuid not null,
        name text not null, start_date date not null, end_date date not null);
      create table public.grade_classes (id uuid primary key, school_id uuid not null,
        grade_level_id uuid not null, academic_cycle_id uuid not null references public.academic_cycles(id),
        name text not null, status text not null default 'active'
          check (status in ('active', 'archived')));
      create table public.grade_class_teacher_assignments (id uuid primary key default gen_random_uuid(),
        grade_class_id uuid not null references public.grade_classes(id), academic_cycle_id uuid not null,
        teacher_id uuid not null, subject_id uuid, role text not null, effective_from timestamptz not null,
        effective_to timestamptz, status text not null default 'active'
          check (status in ('active', 'completed', 'ended')));
      create table public.student_grade_class_enrollments (id uuid primary key default gen_random_uuid(),
        school_id uuid not null, academic_cycle_id uuid not null,
        grade_class_id uuid not null references public.grade_classes(id), student_id uuid not null,
        effective_from timestamptz not null, effective_to timestamptz,
        status text not null default 'active' check (status in ('active', 'completed', 'withdrawn')),
        is_primary boolean not null default true);
      create table public.daily_attendance (id uuid primary key default gen_random_uuid(),
        school_id uuid not null references public.schools(id),
        academic_cycle_id uuid not null references public.academic_cycles(id),
        grade_class_id uuid not null references public.grade_classes(id),
        student_id uuid not null references public.users(id), attendance_date date not null,
        status text not null check (status in ('present', 'absent', 'late', 'excused')), note text,
        recorded_by uuid not null references public.users(id),
        created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
        unique (student_id, grade_class_id, attendance_date));
      alter table public.academic_cycles enable row level security;
      alter table public.grade_classes enable row level security;
      alter table public.grade_class_teacher_assignments enable row level security;
      alter table public.student_grade_class_enrollments enable row level security;
      alter table public.daily_attendance enable row level security;
      grant select on public.schools, public.academic_cycles, public.grade_classes,
        public.grade_class_teacher_assignments, public.student_grade_class_enrollments to authenticated;
      grant select, insert, update, delete on public.daily_attendance to authenticated;
      create policy "academic_cycles_member_read" on public.academic_cycles for select
        to authenticated using (academic_lifecycle_is_school_member(school_id));
      create policy "grade_classes_member_read" on public.grade_classes for select
        to authenticated using (academic_lifecycle_is_school_member(school_id));
      create policy "grade_class_teacher_assignments_member_read" on public.grade_class_teacher_assignments
        for select to authenticated using ((exists (select 1 from grade_classes c
          where ((c.id = grade_class_teacher_assignments.grade_class_id)
            and academic_lifecycle_is_school_member(c.school_id)))));
      create policy "student_grade_class_enrollments_self_or_school_read" on public.student_grade_class_enrollments
        for select to authenticated using (((student_id = get_my_id()) or academic_lifecycle_is_school_member(school_id)));
      create policy "daily_attendance_self_or_school_read" on public.daily_attendance for select
        to authenticated using (((student_id = get_my_id()) or academic_lifecycle_is_school_member(school_id)));
    `);
    await pool.query('insert into public.users(id, display_name) values ($1, $2), ($3, $4)', [
      pupil,
      'Amaya',
      otherPupil,
      'Kasun',
    ]);
    await pool.query(`update public.users set display_name = 'Nimali' where id = $1`, [student]);
    await pool.query(`insert into public.schools(id, name) values ($1, 'Fixture school')`, [school]);
    await pool.query(
      `insert into public.academic_cycles(id, school_id, name, start_date, end_date)
       values ($1, $2, '2027', $3::date, $4::date)`,
      [cycle, school, shift(-3), shift(300)],
    );
    await pool.query(
      `insert into public.grade_classes(id, school_id, grade_level_id, academic_cycle_id, name)
       values ($1, $3, gen_random_uuid(), $4, '7B'), ($2, $3, gen_random_uuid(), $4, '7C')`,
      [sevenB, sevenC, school, cycle],
    );
    await pool.query(
      `insert into public.grade_class_teacher_assignments
         (grade_class_id, academic_cycle_id, teacher_id, role, effective_from)
       values ($1, $2, $3, 'homeroom', now() - interval '3 days')`,
      [sevenB, cycle, teacher],
    );
    await pool.query(
      `insert into public.student_grade_class_enrollments
         (school_id, academic_cycle_id, grade_class_id, student_id, effective_from)
       values ($1, $2, $3, $4, now() - interval '3 days'), ($1, $2, $3, $5, now() - interval '3 days'),
              ($1, $2, $6, $7, now() - interval '3 days')`,
      [school, cycle, sevenB, student, pupil, sevenC, otherPupil],
    );
    const sql = await readFile(new URL('20270101270000_attendance_roll.sql', migrations), 'utf8');
    await pool.query(sql);
    // Safe to apply repeatedly.
    await pool.query(sql);
  });
  afterAll(async () => {
    await pool.query(`
      drop function if exists public.roll_students(uuid, uuid, date, date);
      drop table if exists public.daily_attendance_changes, public.daily_attendance,
        public.student_grade_class_enrollments, public.grade_class_teacher_assignments,
        public.grade_classes, public.academic_cycles, public.schools;
      drop function if exists public.is_school_leader(uuid), public.is_assigned_teacher_of(uuid);
    `);
    if (made.includes('academic_lifecycle_is_school_member'))
      await pool.query('drop function public.academic_lifecycle_is_school_member(uuid)');
    if (made.includes('has_capacity_in_school'))
      await pool.query('drop function public.has_capacity_in_school(text, uuid)');
    await pool.query('delete from public.users where id = any($1::uuid[])', [[pupil, otherPupil]]);
  });

  const roll = (who: Who) => client(who).ops.attendance;
  const bond = (who: Who) => ({ bondId: as(who).bondId });

  /** Rows a person sees directly under RLS, as the app's own session would. */
  async function seen(subject: string, sql: string, values: unknown[] = []) {
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query(`select set_config('request.jwt.claims',$1,true)`, [
        JSON.stringify({ sub: subject, role: 'authenticated' }),
      ]);
      await db.query('set local role authenticated');
      return (await db.query(sql, values)).rows;
    } finally {
      await db.query('rollback');
      db.release();
    }
  }

  it('lists the classes each person may take the roll for', async () => {
    expect(await roll('teacher').myClasses(bond('teacher'))).toEqual([
      { gradeClassId: sevenB, name: '7B', academicCycleId: cycle, role: 'homeroom', students: 2 },
    ]);
    expect(await roll('stranger').myClasses(bond('stranger'))).toEqual([]);
    expect(
      (await roll('principal').myClasses(bond('principal'))).map((c) => [c.name, c.role, c.students]),
    ).toEqual([
      ['7B', null, 2],
      ['7C', null, 1],
    ]);
    await expect(roll('student').myClasses(bond('student'))).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('takes the roll once, offline or not, and keeps a retaken mark', async () => {
    const empty = await roll('teacher').roll({ ...bond('teacher'), gradeClassId: sevenB });
    expect(empty).toMatchObject({ onDate: day, marked: 0, unmarked: 2 });
    expect(empty.students.map((s) => s.displayName)).toEqual(['Amaya', 'Nimali']);

    const take = {
      ...as('teacher'),
      gradeClassId: sevenB,
      onDate: day,
      marks: [
        { studentId: student, mark: 'present' as const },
        { studentId: pupil, mark: 'absent' as const, remark: 'Rain' },
      ],
    };
    const taken = await roll('teacher').markRoll(take);
    expect(taken).toMatchObject({ marked: 2, unmarked: 0 });
    // Sent again with the same key (an offline roll replayed), it counts once.
    expect(await roll('teacher').markRoll(take)).toEqual(taken);
    const count = await pool.query<{ n: number }>(
      'select count(*)::int as n from public.daily_attendance where grade_class_id = $1',
      [sevenB],
    );
    expect(count.rows[0]?.n).toBe(2);

    const retaken = await roll('teacher').markRoll({
      ...as('teacher'),
      gradeClassId: sevenB,
      onDate: day,
      marks: [{ studentId: pupil, mark: 'late' }],
    });
    expect(retaken.students.find((s) => s.studentId === pupil)).toMatchObject({ mark: 'late', remark: null });
    const changes = await pool.query(
      'select from_status, to_status, reason, changed_by::text from public.daily_attendance_changes',
    );
    expect(changes.rows).toEqual([
      { from_status: 'absent', to_status: 'late', reason: null, changed_by: teacher },
    ]);
  });

  it('refuses the wrong class, student, day or list', async () => {
    const mark = (who: Who, extra: Record<string, unknown>) =>
      roll(who).markRoll({
        ...as(who),
        gradeClassId: sevenB,
        onDate: day,
        marks: [{ studentId: student, mark: 'present' }],
        ...extra,
      } as Parameters<ReturnType<typeof roll>['markRoll']>[0]);
    await expect(mark('stranger', {})).rejects.toMatchObject({ code: 'NOT_YOUR_CLASS' });
    await expect(mark('teacher', { gradeClassId: sevenC })).rejects.toMatchObject({
      code: 'NOT_YOUR_CLASS',
    });
    await expect(mark('teacher', { gradeClassId: randomUUID() })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(
      mark('teacher', { marks: [{ studentId: otherPupil, mark: 'present' }] }),
    ).rejects.toMatchObject({ code: 'NOT_ENROLLED' });
    await expect(
      mark('teacher', {
        marks: [
          { studentId: student, mark: 'present' },
          { studentId: student, mark: 'late' },
        ],
      }),
    ).rejects.toMatchObject({ code: 'DUPLICATE_STUDENT' });
    await expect(mark('teacher', { onDate: shift(1) })).rejects.toMatchObject({ code: 'ROLL_IN_FUTURE' });
    await expect(mark('teacher', { onDate: shift(-8) })).rejects.toMatchObject({ code: 'ROLL_TOO_OLD' });
    await expect(mark('teacher', { onDate: shift(-5) })).rejects.toMatchObject({ code: 'OUTSIDE_CYCLE' });
    await expect(mark('student', {})).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      roll('teacher').roll({ ...bond('teacher'), gradeClassId: sevenB, onDate: shift(1) }),
    ).rejects.toMatchObject({ code: 'ROLL_IN_FUTURE' });
  });

  it("shows marks only to the child and the class, never to the rest of the school", async () => {
    // Live, any member of the school read every child's marks; now a colleague who does not
    // teach the class, and a classmate, see none of them.
    expect(await seen(strangerSubject, 'select id from public.daily_attendance')).toEqual([]);
    expect(
      (await seen(studentSubject, 'select student_id::text from public.daily_attendance')).map(
        (r) => r.student_id,
      ),
    ).toEqual([student]);
    expect(await seen(teacherSubject, 'select id from public.daily_attendance')).toHaveLength(2);
    // Not even the class's teacher writes a mark in someone else's name, or deletes one.
    await expect(
      seen(
        teacherSubject,
        `insert into public.daily_attendance
           (school_id, academic_cycle_id, grade_class_id, student_id, attendance_date, status, recorded_by)
         values ($1, $2, $3, $4, $5::date, 'present', $6)`,
        [school, cycle, sevenB, student, shift(-1), principal],
      ),
    ).rejects.toThrow(/row-level security/);
    expect(
      await seen(teacherSubject, 'delete from public.daily_attendance returning id'),
    ).toEqual([]);
  });

  it('corrects an earlier mark with its reason, and shows who sees what', async () => {
    const [first] = (await roll('teacher').history({ ...bond('teacher'), studentId: student })).items;
    if (!first) throw new Error('expected a mark');
    await expect(
      roll('stranger').correctMark({ ...as('stranger'), markId: first.id, mark: 'excused', reason: 'Note' }),
    ).rejects.toMatchObject({ code: 'NOT_YOUR_CLASS' });
    await expect(
      roll('principal').correctMark({ ...as('principal'), markId: randomUUID(), mark: 'excused', reason: 'Note' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      roll('principal').correctMark({ ...as('principal'), markId: first.id, mark: 'present', reason: 'Same' }),
    ).rejects.toMatchObject({ code: 'SAME_MARK' });
    const corrected = await roll('principal').correctMark({
      ...as('principal'),
      markId: first.id,
      mark: 'excused',
      reason: 'Doctor’s note brought in',
    });
    expect(corrected).toMatchObject({ mark: 'excused', recordedById: principal, gradeClassName: '7B' });
    expect(corrected.changes).toMatchObject([
      { fromMark: 'present', mark: 'excused', reason: 'Doctor’s note brought in', recordedById: principal },
    ]);

    const mine = await roll('student').mine(bond('student'));
    expect(mine.items.map((m) => [m.studentId, m.mark, m.changes.length])).toEqual([[student, 'excused', 1]]);
    expect((await roll('stranger').history({ ...bond('stranger'), studentId: student })).items).toEqual([]);
    expect(
      (await roll('teacher').history({ ...bond('teacher'), studentId: pupil })).items.map((m) => m.mark),
    ).toEqual(['late']);
    await expect(
      roll('teacher').history({ ...bond('teacher'), studentId: student, from: shift(1), to: shift(0) }),
    ).rejects.toMatchObject({ code: 'BAD_RANGE' });
    await expect(roll('teacher').mine(bond('teacher'))).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it("counts the school's day for its principal and reports a span", async () => {
    const today = await roll('principal').schoolDay(bond('principal'));
    expect(today).toMatchObject({ onDate: day, enrolled: 3, present: 0, late: 1, absent: 0, excused: 1, unmarked: 1 });
    expect(today.classes.map((c) => [c.name, c.enrolled, c.unmarked])).toEqual([
      ['7B', 2, 0],
      ['7C', 1, 1],
    ]);
    await expect(roll('teacher').schoolDay(bond('teacher'))).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const span = { from: shift(-3), to: day };
    const mine = await roll('teacher').report({ ...bond('teacher'), ...span, gradeClassId: sevenB });
    expect(mine).toMatchObject({ gradeClassId: sevenB, late: 1, excused: 1, present: 0, absent: 0 });
    expect(mine.students.map((s) => [s.displayName, s.late, s.excused])).toEqual([
      ['Amaya', 1, 0],
      ['Nimali', 0, 1],
    ]);
    await expect(roll('teacher').report({ ...bond('teacher'), ...span })).rejects.toMatchObject({
      code: 'NOT_YOUR_CLASS',
    });
    await expect(
      roll('stranger').report({ ...bond('stranger'), ...span, gradeClassId: sevenB }),
    ).rejects.toMatchObject({ code: 'NOT_YOUR_CLASS' });
    const whole = await roll('principal').report({ ...bond('principal'), ...span });
    expect(whole.students).toHaveLength(3);
    await expect(
      roll('principal').report({ ...bond('principal'), from: shift(-400), to: day }),
    ).rejects.toMatchObject({ code: 'BAD_RANGE' });
  });
});

/** Live helpers the school tables' policies call (14 Dec dump), made where the foundation database lacks them. */
const liveHelpers: Record<string, string> = {
  has_capacity_in_school: `create function public.has_capacity_in_school(p_capacity text, p_school_id uuid)
    returns boolean language plpgsql security definer as $f$
    begin return exists (select 1 from public.bonds where user_id = public.get_my_id()
      and capacity = p_capacity and entity_id = p_school_id::text); end; $f$`,
  has_capacity: `create function public.has_capacity(p_capacity text, p_entity_id text default 'GLOBAL')
    returns boolean language plpgsql security definer as $f$
    begin return exists (select 1 from public.bonds where user_id = public.get_my_id()
      and capacity = p_capacity and entity_id = p_entity_id); end; $f$`,
  academic_lifecycle_is_school_member: `create function public.academic_lifecycle_is_school_member(p_school_id uuid)
    returns boolean language sql stable security definer set search_path to 'public', 'pg_temp' as $f$
    select public.get_my_id() is not null and (
      public.has_capacity_in_school('student', p_school_id)
      or public.has_capacity_in_school('teacher', p_school_id)
      or public.has_capacity_in_school('principal', p_school_id)); $f$`,
  academic_lifecycle_is_leader: `create function public.academic_lifecycle_is_leader(p_school_id uuid)
    returns boolean language sql stable security definer set search_path to 'public', 'pg_temp' as $f$
    select public.get_my_id() is not null and (
      public.has_capacity_in_school('principal', p_school_id)
      or public.has_capacity_in_school('section_head', p_school_id)
      or public.has_capacity_in_school('grade_head', p_school_id)
      or public.has_capacity('admin', 'GLOBAL')); $f$`,
};

describe(`ops.institutions structure on PostgreSQL ${['structure', 'addSection', 'closeSection', 'addGrade', 'drawCycle', 'redrawCycle', 'openClass', 'closeClass'].map((verb) => capabilityTag(`ops.institutions.${verb}`)).join(' ')}`, () => {
  let day = '';
  let made: string[] = [];
  const shift = (days: number) =>
    new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    day = (
      await pool.query<{ d: string }>(
        `select to_char((now() at time zone 'Asia/Colombo')::date, 'YYYY-MM-DD') as d`,
      )
    ).rows[0]?.d ?? '';
    // The live helpers the structure policies call, where the foundation database lacks them.
    made = (
      await pool.query<{ name: string }>(
        `select n.name from unnest($1::text[]) as n(name)
          where not exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace
                             where s.nspname = 'public' and p.proname = n.name)`,
        [Object.keys(liveHelpers)],
      )
    ).rows.map((r) => r.name);
    for (const name of Object.keys(liveHelpers))
      if (made.includes(name)) await pool.query(liveHelpers[name] ?? '');
    // The structure tables with their live columns, keys, checks and policies (14 Dec schema dump).
    await pool.query(`
      create table public.schools (id uuid primary key, name text not null,
        timezone text not null default 'Asia/Colombo');
      create table public.sections (id uuid primary key default gen_random_uuid(),
        school_id uuid not null references public.schools(id), name text not null, name_si text,
        name_ta text, grade_range text, section_head_id uuid,
        created_at timestamptz not null default now(), deleted_at timestamptz,
        updated_at timestamptz not null default now(),
        constraint sections_school_id_name_key unique (school_id, name));
      create table public.academic_grade_levels (id uuid primary key default gen_random_uuid(),
        section_id uuid not null references public.sections(id),
        school_id uuid not null references public.schools(id),
        grade_number integer not null check (grade_number between 1 and 13), label text,
        created_by uuid references public.users(id), created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        constraint academic_grade_levels_section_grade_key unique (section_id, grade_number),
        unique (id, school_id));
      create table public.academic_cycles (id uuid primary key default gen_random_uuid(),
        school_id uuid not null references public.schools(id), name text not null,
        start_date date not null, end_date date not null, is_current boolean default false,
        created_at timestamptz not null default now(), starts_at timestamptz not null,
        ends_at timestamptz not null, status text not null default 'planned'
          check (status in ('planned', 'active', 'completed', 'archived')),
        created_by uuid, updated_at timestamptz not null default now(),
        constraint valid_dates check (start_date <= end_date), unique (id, school_id));
      create unique index academic_cycles_school_name_lifecycle_key on public.academic_cycles (school_id, name);
      create table public.grade_classes (id uuid primary key default gen_random_uuid(),
        school_id uuid not null references public.schools(id), grade_level_id uuid not null,
        academic_cycle_id uuid not null, name text not null, status text not null default 'active'
          check (status in ('active', 'archived')), created_by uuid references public.users(id),
        created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
        constraint grade_classes_cycle_level_name_key unique (academic_cycle_id, grade_level_id, name),
        foreign key (grade_level_id, school_id) references public.academic_grade_levels(id, school_id),
        foreign key (academic_cycle_id, school_id) references public.academic_cycles(id, school_id));
      create table public.student_grade_class_enrollments (id uuid primary key default gen_random_uuid(),
        school_id uuid not null, academic_cycle_id uuid not null,
        grade_class_id uuid not null references public.grade_classes(id), student_id uuid not null,
        effective_from timestamptz not null, effective_to timestamptz,
        status text not null default 'active', is_primary boolean not null default true);
      alter table public.sections enable row level security;
      alter table public.academic_grade_levels enable row level security;
      alter table public.academic_cycles enable row level security;
      alter table public.grade_classes enable row level security;
      alter table public.student_grade_class_enrollments enable row level security;
      grant select, insert, update, delete on public.sections, public.academic_grade_levels,
        public.academic_cycles, public.grade_classes to authenticated;
      grant select on public.student_grade_class_enrollments to authenticated;
      create policy "School leaders can create sections" on public.sections for insert
        with check ((has_capacity_in_school('principal'::text, school_id)
          or has_capacity_in_school('section_head'::text, school_id) or has_capacity('admin'::text, 'GLOBAL'::text)));
      create policy "School leaders can update sections" on public.sections for update
        using ((has_capacity_in_school('principal'::text, school_id)
          or has_capacity_in_school('section_head'::text, school_id) or has_capacity('admin'::text, 'GLOBAL'::text)));
      create policy "School members can view sections" on public.sections for select
        using ((has_capacity_in_school('student'::text, school_id) or has_capacity_in_school('teacher'::text, school_id)
          or has_capacity_in_school('principal'::text, school_id)));
      create policy "academic_grade_levels_leader_write" on public.academic_grade_levels for all
        to authenticated using (academic_lifecycle_is_leader(school_id)) with check (academic_lifecycle_is_leader(school_id));
      create policy "academic_grade_levels_member_read" on public.academic_grade_levels for select
        to authenticated using (academic_lifecycle_is_school_member(school_id));
      create policy "academic_cycles_leader_write" on public.academic_cycles for all
        to authenticated using (academic_lifecycle_is_leader(school_id)) with check (academic_lifecycle_is_leader(school_id));
      create policy "academic_cycles_member_read" on public.academic_cycles for select
        to authenticated using (academic_lifecycle_is_school_member(school_id));
      create policy "grade_classes_leader_write" on public.grade_classes for all
        to authenticated using (academic_lifecycle_is_leader(school_id)) with check (academic_lifecycle_is_leader(school_id));
      create policy "grade_classes_member_read" on public.grade_classes for select
        to authenticated using (academic_lifecycle_is_school_member(school_id));
      create policy "student_grade_class_enrollments_self_or_school_read" on public.student_grade_class_enrollments
        for select to authenticated using (((student_id = get_my_id()) or academic_lifecycle_is_school_member(school_id)));
    `);
    await pool.query(`insert into public.schools(id, name) values ($1, 'Fixture school')`, [school]);
  });
  afterAll(async () => {
    await pool.query(`
      drop table if exists public.student_grade_class_enrollments, public.grade_classes,
        public.academic_cycles, public.academic_grade_levels, public.sections, public.schools;
    `);
    for (const name of ['academic_lifecycle_is_leader', 'academic_lifecycle_is_school_member', 'has_capacity', 'has_capacity_in_school'])
      if (made.includes(name)) await pool.query(`drop function public.${name}`);
  });

  const inst = (who: Who) => client(who).ops.institutions;
  const bond = (who: Who) => ({ bondId: as(who).bondId });
  let running = '';
  let coming = '';
  let past = '';
  let primary = '';
  let fifth = '';
  let fiveA = '';

  it('draws school years that never overlap, and works out where each stands', async () => {
    const year = await inst('principal').drawCycle({
      ...as('principal'),
      name: '2027',
      startsOn: shift(-10),
      endsOn: shift(300),
    });
    expect(year).toMatchObject({ name: '2027', drawnById: school, startsOn: shift(-10), endsOn: shift(300), phase: 'running' });
    running = year.id;
    const stored = await pool.query<{ status: string; starts: string; ends: string }>(
      `select status, to_char(starts_at at time zone 'Asia/Colombo', 'YYYY-MM-DD HH24:MI') as starts,
              to_char(ends_at at time zone 'Asia/Colombo', 'YYYY-MM-DD HH24:MI') as ends
         from public.academic_cycles where id = $1`,
      [running],
    );
    expect(stored.rows[0]).toEqual({ status: 'active', starts: `${shift(-10)} 00:00`, ends: `${shift(301)} 00:00` });
    await expect(
      inst('principal').drawCycle({ ...as('principal'), name: 'Overlap', startsOn: shift(200), endsOn: shift(400) }),
    ).rejects.toMatchObject({ code: 'CYCLE_DATES' });
    await expect(
      inst('principal').drawCycle({ ...as('principal'), name: 'Backwards', startsOn: shift(500), endsOn: shift(499) }),
    ).rejects.toMatchObject({ code: 'CYCLE_DATES' });
    await expect(
      inst('principal').drawCycle({ ...as('principal'), name: '2027', startsOn: shift(500), endsOn: shift(600) }),
    ).rejects.toMatchObject({ code: 'CYCLE_EXISTS' });
    const next = await inst('principal').drawCycle({ ...as('principal'), name: 'Next', startsOn: shift(301), endsOn: shift(600) });
    expect(next.phase).toBe('planned');
    coming = next.id;
    const renamed = await inst('principal').redrawCycle({ ...as('principal'), cycleId: coming, name: '2028' });
    expect(renamed).toMatchObject({ name: '2028', startsOn: shift(301), endsOn: shift(600) });
    await expect(
      inst('principal').redrawCycle({ ...as('principal'), cycleId: coming, startsOn: shift(250) }),
    ).rejects.toMatchObject({ code: 'CYCLE_DATES' });
    await expect(
      inst('principal').redrawCycle({ ...as('principal'), cycleId: randomUUID(), name: 'Nowhere' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    past = (await inst('principal').drawCycle({ ...as('principal'), name: '2025', startsOn: shift(-400), endsOn: shift(-20) })).id;
    await expect(
      inst('teacher').drawCycle({ ...as('teacher'), name: 'Mine', startsOn: shift(700), endsOn: shift(800) }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('marks out sections, holds each grade once, and opens classes in a running or coming year', async () => {
    const section = await inst('principal').addSection({ ...as('principal'), name: 'Primary', nameSi: 'ප්‍රාථමික' });
    expect(section).toMatchObject({ name: 'Primary', nameSi: 'ප්‍රාථමික', nameTa: null, state: 'active', grades: [] });
    primary = section.id;
    await expect(inst('principal').addSection({ ...as('principal'), name: 'Primary' })).rejects.toMatchObject({
      code: 'SECTION_EXISTS',
    });
    const junior = await inst('principal').addSection({ ...as('principal'), name: 'Junior' });
    const withGrade = await inst('principal').addGrade({ ...as('principal'), sectionId: primary, grade: 5 });
    expect(withGrade.grades.map((g) => g.grade)).toEqual([5]);
    fifth = withGrade.grades[0]?.gradeId ?? '';
    await expect(inst('principal').addGrade({ ...as('principal'), sectionId: junior.id, grade: 5 })).rejects.toMatchObject({
      code: 'GRADE_EXISTS',
    });
    await expect(inst('principal').addGrade({ ...as('principal'), sectionId: randomUUID(), grade: 6 })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    const opened = await inst('principal').openClass({ ...as('principal'), gradeId: fifth, cycleId: running, name: '5A' });
    expect(opened).toMatchObject({ name: '5A', grade: 5, academicCycleId: running, state: 'active', students: 0 });
    fiveA = opened.id;
    await expect(
      inst('principal').openClass({ ...as('principal'), gradeId: fifth, cycleId: running, name: '5A' }),
    ).rejects.toMatchObject({ code: 'CLASS_EXISTS' });
    await expect(
      inst('principal').openClass({ ...as('principal'), gradeId: fifth, cycleId: past, name: '5A' }),
    ).rejects.toMatchObject({ code: 'CYCLE_OVER' });
    expect(
      (await inst('principal').openClass({ ...as('principal'), gradeId: fifth, cycleId: coming, name: '5A' })).academicCycleId,
    ).toBe(coming);
    await expect(
      inst('teacher').openClass({ ...as('teacher'), gradeId: fifth, cycleId: running, name: '5B' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it("shows any member the school's arrangement, with the running year's classes", async () => {
    await pool.query(
      `insert into public.student_grade_class_enrollments
         (school_id, academic_cycle_id, grade_class_id, student_id, effective_from)
       values ($1, $2, $3, $4, now() - interval '1 day')`,
      [school, running, fiveA, student],
    );
    const seen = await inst('student').structure(bond('student'));
    expect(seen.cycleId).toBe(running);
    expect(seen.cycles.map((c) => [c.name, c.phase])).toEqual([
      ['2025', 'over'],
      ['2027', 'running'],
      ['2028', 'planned'],
    ]);
    expect(seen.sections.map((s) => s.name)).toEqual(['Junior', 'Primary']);
    const five = seen.sections.find((s) => s.id === primary)?.grades[0];
    expect(five?.classes.map((c) => [c.name, c.students])).toEqual([['5A', 1]]);
    const later = await inst('teacher').structure({ ...bond('teacher'), cycleId: coming });
    expect(later.sections.find((s) => s.id === primary)?.grades[0]?.classes.map((c) => c.students)).toEqual([0]);
    await expect(inst('teacher').structure({ ...bond('teacher'), cycleId: randomUUID() })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('closes classes and sections, keeping them', async () => {
    await expect(inst('principal').closeSection({ ...as('principal'), sectionId: primary })).rejects.toMatchObject({
      code: 'SECTION_IN_USE',
    });
    const closed = await inst('principal').closeClass({ ...as('principal'), gradeClassId: fiveA });
    expect(closed).toMatchObject({ state: 'ended', students: 1 });
    await expect(inst('principal').closeClass({ ...as('principal'), gradeClassId: fiveA })).rejects.toMatchObject({
      code: 'CLASS_CLOSED',
    });
    // The class opened for the coming year still holds the section open.
    await expect(inst('principal').closeSection({ ...as('principal'), sectionId: primary })).rejects.toMatchObject({
      code: 'SECTION_IN_USE',
    });
    const comingClass = (
      await pool.query<{ id: string }>(
        'select id::text from public.grade_classes where academic_cycle_id = $1',
        [coming],
      )
    ).rows[0]?.id;
    await inst('principal').closeClass({ ...as('principal'), gradeClassId: comingClass ?? '' });
    const ended = await inst('principal').closeSection({ ...as('principal'), sectionId: primary });
    expect(ended.state).toBe('ended');
    await expect(inst('principal').closeSection({ ...as('principal'), sectionId: primary })).rejects.toMatchObject({
      code: 'SECTION_CLOSED',
    });
    await expect(inst('principal').addGrade({ ...as('principal'), sectionId: primary, grade: 6 })).rejects.toMatchObject({
      code: 'SECTION_CLOSED',
    });
    const rows = await pool.query('select count(*)::int as n from public.sections where id = $1', [primary]);
    expect(rows.rows[0]).toEqual({ n: 1 });
  });
});

describe(`ops.enrolment on PostgreSQL ${['classMembers', 'unplaced', 'place', 'move', 'endPlacement', 'assignTeacher', 'endAssignment'].map((verb) => capabilityTag(`ops.enrolment.${verb}`)).join(' ')}`, () => {
  const pupil = '01234567-89ab-8101-8000-a1a2a3a4a521';
  const leaver = '01234567-89ab-8101-8000-a1a2a3a4a522';
  const running = randomUUID();
  const coming = randomUUID();
  const past = randomUUID();
  const sixA = randomUUID();
  const sixB = randomUUID();
  const nextSix = randomUUID();
  const oldSix = randomUUID();
  const closedSix = randomUUID();
  const maths = randomUUID();
  let made: string[] = [];
  const wanted = ['has_capacity_in_school', 'academic_lifecycle_is_school_member'];

  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    made = (
      await pool.query<{ name: string }>(
        `select n.name from unnest($1::text[]) as n(name)
          where not exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace
                             where s.nspname = 'public' and p.proname = n.name)`,
        [wanted],
      )
    ).rows.map((r) => r.name);
    for (const name of wanted) if (made.includes(name)) await pool.query(liveHelpers[name] ?? '');
    // is_school_leader as the attendance migration makes it; this area's migration builds on it.
    const roll = await readFile(new URL('20270101270000_attendance_roll.sql', migrations), 'utf8');
    const leader = roll.match(/CREATE OR REPLACE FUNCTION public\.is_school_leader[\s\S]*?\n\$\$;/)?.[0];
    if (!leader) throw new Error('Missing from 20270101270000: is_school_leader');
    await pool.query(leader);
    // The tables with their live columns, checks and read and write policies (14 Dec schema dump).
    await pool.query(`
      create table public.schools (id uuid primary key, name text not null,
        timezone text not null default 'Asia/Colombo');
      create table public.academic_cycles (id uuid primary key, school_id uuid not null,
        name text not null, start_date date not null, end_date date not null,
        starts_at timestamptz not null, ends_at timestamptz not null);
      create table public.grade_classes (id uuid primary key, school_id uuid not null,
        academic_cycle_id uuid not null references public.academic_cycles(id), name text not null,
        status text not null default 'active');
      create table public.academic_subjects (id uuid primary key, school_id uuid not null,
        code text not null, name text not null, is_active boolean not null default true);
      create table public.grade_class_teacher_assignments (id uuid primary key default gen_random_uuid(),
        grade_class_id uuid not null references public.grade_classes(id), academic_cycle_id uuid not null,
        teacher_id uuid not null, subject_id uuid, role text not null check (length(trim(role)) > 0),
        effective_from timestamptz not null, effective_to timestamptz,
        status text not null default 'active' check (status in ('active', 'completed', 'ended')),
        created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
        check (effective_to is null or effective_to >= effective_from));
      create table public.student_grade_class_enrollments (id uuid primary key default gen_random_uuid(),
        school_id uuid not null, academic_cycle_id uuid not null,
        grade_class_id uuid not null references public.grade_classes(id), student_id uuid not null,
        effective_from timestamptz not null, effective_to timestamptz,
        status text not null default 'active' check (status in ('active', 'completed', 'withdrawn')),
        is_primary boolean not null default true, created_by uuid,
        created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
        check (effective_to is null or effective_to >= effective_from));
      alter table public.academic_cycles enable row level security;
      alter table public.grade_classes enable row level security;
      alter table public.grade_class_teacher_assignments enable row level security;
      alter table public.student_grade_class_enrollments enable row level security;
      grant select on public.academic_cycles, public.grade_classes to authenticated;
      grant select, insert, update on public.grade_class_teacher_assignments,
        public.student_grade_class_enrollments to authenticated;
      create policy "academic_cycles_member_read" on public.academic_cycles for select
        to authenticated using (academic_lifecycle_is_school_member(school_id));
      create policy "grade_classes_member_read" on public.grade_classes for select
        to authenticated using (academic_lifecycle_is_school_member(school_id));
      create policy "grade_class_teacher_assignments_member_read" on public.grade_class_teacher_assignments
        for select to authenticated using (exists (select 1 from grade_classes c
          where c.id = grade_class_teacher_assignments.grade_class_id and academic_lifecycle_is_school_member(c.school_id)));
      create policy "grade_class_teacher_assignments_leader_write" on public.grade_class_teacher_assignments
        for all to authenticated using (true) with check (true);
      create policy "student_grade_class_enrollments_self_or_school_read" on public.student_grade_class_enrollments
        for select to authenticated using (((student_id = get_my_id()) or academic_lifecycle_is_school_member(school_id)));
      create policy "student_grade_class_enrollments_authorized_write" on public.student_grade_class_enrollments
        for all to authenticated using (true) with check (true);
    `);
    await pool.query(`insert into public.schools(id, name) values ($1, 'Fixture school')`, [school]);
    await pool.query(
      `insert into public.academic_cycles(id, school_id, name, start_date, end_date, starts_at, ends_at) values
         ($1, $4, '2027', current_date - 10, current_date + 300, now() - interval '10 days', now() + interval '300 days'),
         ($2, $4, '2028', current_date + 301, current_date + 600, now() + interval '301 days', now() + interval '600 days'),
         ($3, $4, '2025', current_date - 400, current_date - 20, now() - interval '400 days', now() - interval '20 days')`,
      [running, coming, past, school],
    );
    await pool.query(
      `insert into public.grade_classes(id, school_id, academic_cycle_id, name, status) values
         ($1, $6, $7, '6A', 'active'), ($2, $6, $7, '6B', 'active'), ($3, $6, $8, '6A', 'active'),
         ($4, $6, $9, '6A', 'active'), ($5, $6, $7, '6C', 'archived')`,
      [sixA, sixB, nextSix, oldSix, closedSix, school, running, coming, past],
    );
    await pool.query(`insert into public.academic_subjects(id, school_id, code, name) values ($1, $2, 'MA', 'Maths')`, [
      maths,
      school,
    ]);
    await pool.query('insert into public.users(id, display_name) values ($1, $2), ($3, $4)', [
      pupil,
      'Amaya',
      leaver,
      'Kasun',
    ]);
    await pool.query(`update public.users set display_name = 'Nimali' where id = $1`, [student]);
    await pool.query(`update public.users set display_name = 'Ms Perera' where id = $1`, [teacher]);
    await pool.query(
      `insert into public.bonds(id, user_id, entity_id, entity_type, capacity, status, valid_from) values
         ($1, $3, $5, 'SCHOOL', 'student', 'active', now()), ($2, $4, $5, 'SCHOOL', 'student', 'archived', now())`,
      [randomUUID(), randomUUID(), pupil, leaver, school],
    );
    const sql = await readFile(new URL('20270101280000_class_placements.sql', migrations), 'utf8');
    await pool.query(sql);
    // Safe to apply repeatedly.
    await pool.query(sql);
  });
  afterAll(async () => {
    await pool.query(`
      drop table if exists public.student_grade_class_enrollments, public.grade_class_teacher_assignments,
        public.academic_subjects, public.grade_classes, public.academic_cycles, public.schools;
      drop function if exists public.school_people(uuid, text), public.grade_class_school(uuid),
        public.is_school_leader(uuid);
    `);
    if (made.includes('academic_lifecycle_is_school_member'))
      await pool.query('drop function public.academic_lifecycle_is_school_member(uuid)');
    if (made.includes('has_capacity_in_school'))
      await pool.query('drop function public.has_capacity_in_school(text, uuid)');
    await pool.query('delete from public.bonds where user_id = any($1::uuid[])', [[pupil, leaver]]);
    await pool.query('delete from public.users where id = any($1::uuid[])', [[pupil, leaver]]);
  });

  const enrol = (who: Who) => client(who).ops.enrolment;
  const bond = (who: Who) => ({ bondId: as(who).bondId });
  let nimali = '';

  it('places each student once a cycle, only in an open class of a cycle not over', async () => {
    const unplaced = await enrol('principal').unplaced({ ...bond('principal'), cycleId: running });
    // The student whose bond was archived is not offered.
    expect(unplaced.items.map((s) => s.displayName)).toEqual(['Amaya', 'Nimali']);

    const placed = await enrol('principal').place({ ...as('principal'), gradeClassId: sixA, studentId: student });
    expect(placed).toMatchObject({
      personId: student,
      circleId: sixA,
      capacity: 'student',
      state: 'active',
      displayName: 'Nimali',
      academicCycleId: running,
      validTo: null,
    });
    nimali = placed.id;
    await expect(
      enrol('principal').place({ ...as('principal'), gradeClassId: sixB, studentId: student }),
    ).rejects.toMatchObject({ code: 'ALREADY_PLACED' });
    await expect(
      enrol('principal').place({ ...as('principal'), gradeClassId: sixA, studentId: leaver }),
    ).rejects.toMatchObject({ code: 'NOT_A_STUDENT' });
    await expect(
      enrol('principal').place({ ...as('principal'), gradeClassId: sixA, studentId: teacher }),
    ).rejects.toMatchObject({ code: 'NOT_A_STUDENT' });
    await expect(
      enrol('principal').place({ ...as('principal'), gradeClassId: closedSix, studentId: pupil }),
    ).rejects.toMatchObject({ code: 'CLASS_CLOSED' });
    await expect(
      enrol('principal').place({ ...as('principal'), gradeClassId: oldSix, studentId: pupil }),
    ).rejects.toMatchObject({ code: 'CYCLE_OVER' });
    await expect(
      enrol('principal').place({ ...as('principal'), gradeClassId: randomUUID(), studentId: pupil }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      enrol('teacher').place({ ...as('teacher'), gradeClassId: sixA, studentId: pupil }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // A place in a coming cycle starts on its first day.
    const later = await enrol('principal').place({ ...as('principal'), gradeClassId: nextSix, studentId: student });
    const starts = await pool.query<{ at: Date }>('select starts_at as at from public.academic_cycles where id = $1', [coming]);
    expect(later.validFrom).toBe(starts.rows[0]?.at.toISOString());
    expect((await enrol('principal').unplaced({ ...bond('principal'), cycleId: running })).items.map((s) => s.displayName)).toEqual([
      'Amaya',
    ]);
    await expect(enrol('principal').unplaced({ ...bond('principal'), cycleId: randomUUID() })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('assigns one homeroom teacher per class, and subject teachers with a subject', async () => {
    const home = await enrol('principal').assignTeacher({
      ...as('principal'),
      gradeClassId: sixA,
      teacherId: teacher,
      role: 'homeroom',
    });
    expect(home).toMatchObject({ personId: teacher, circleId: sixA, capacity: 'teacher', role: 'homeroom', subjectId: null, displayName: 'Ms Perera', state: 'active' });
    await expect(
      enrol('principal').assignTeacher({ ...as('principal'), gradeClassId: sixA, teacherId: stranger, role: 'homeroom' }),
    ).rejects.toMatchObject({ code: 'HOMEROOM_TAKEN' });
    await expect(
      enrol('principal').assignTeacher({ ...as('principal'), gradeClassId: sixA, teacherId: teacher, role: 'homeroom' }),
    ).rejects.toMatchObject({ code: 'ALREADY_ASSIGNED' });
    await expect(
      enrol('principal').assignTeacher({ ...as('principal'), gradeClassId: sixA, teacherId: stranger, role: 'subject' }),
    ).rejects.toMatchObject({ code: 'SUBJECT_ROLE' });
    await expect(
      enrol('principal').assignTeacher({ ...as('principal'), gradeClassId: sixA, teacherId: stranger, role: 'assistant', subjectId: maths }),
    ).rejects.toMatchObject({ code: 'SUBJECT_ROLE' });
    await expect(
      enrol('principal').assignTeacher({ ...as('principal'), gradeClassId: sixA, teacherId: stranger, role: 'subject', subjectId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'SUBJECT_ROLE' });
    await expect(
      enrol('principal').assignTeacher({ ...as('principal'), gradeClassId: sixA, teacherId: student, role: 'assistant' }),
    ).rejects.toMatchObject({ code: 'NOT_A_TEACHER' });
    const subject = await enrol('principal').assignTeacher({
      ...as('principal'),
      gradeClassId: sixA,
      teacherId: stranger,
      role: 'subject',
      subjectId: maths,
    });
    expect(subject).toMatchObject({ role: 'subject', subjectId: maths });
    await expect(
      enrol('principal').assignTeacher({ ...as('principal'), gradeClassId: oldSix, teacherId: stranger, role: 'assistant' }),
    ).rejects.toMatchObject({ code: 'CYCLE_OVER' });

    const members = await enrol('principal').classMembers({ ...bond('principal'), gradeClassId: sixA });
    expect(members).toMatchObject({ gradeClassId: sixA, name: '6A', academicCycleId: running });
    expect(members.students.map((s) => s.displayName)).toEqual(['Nimali']);
    expect(members.teachers.map((t) => [t.role, t.personId])).toEqual(
      expect.arrayContaining([
        ['homeroom', teacher],
        ['subject', stranger],
      ]),
    );
    await expect(enrol('teacher').classMembers({ ...bond('teacher'), gradeClassId: sixA })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    const ended = await enrol('principal').endAssignment({ ...as('principal'), assignmentId: home.id });
    expect(ended.state).toBe('ended');
    expect(ended.validTo).not.toBeNull();
    await expect(enrol('principal').endAssignment({ ...as('principal'), assignmentId: home.id })).rejects.toMatchObject({
      code: 'ALREADY_ENDED',
    });
    // Once the homeroom assignment ends, another teacher can take it.
    await enrol('principal').assignTeacher({ ...as('principal'), gradeClassId: sixA, teacherId: stranger, role: 'homeroom' });
  });

  it('moves a student within the cycle and ends places, keeping both rows', async () => {
    await expect(
      enrol('principal').move({ ...as('principal'), placementId: nimali, gradeClassId: nextSix }),
    ).rejects.toMatchObject({ code: 'SAME_CYCLE_ONLY' });
    await expect(
      enrol('principal').move({ ...as('principal'), placementId: nimali, gradeClassId: sixA }),
    ).rejects.toMatchObject({ code: 'ALREADY_PLACED' });
    await expect(
      enrol('principal').move({ ...as('principal'), placementId: nimali, gradeClassId: closedSix }),
    ).rejects.toMatchObject({ code: 'CLASS_CLOSED' });
    const moved = await enrol('principal').move({ ...as('principal'), placementId: nimali, gradeClassId: sixB });
    expect(moved).toMatchObject({ circleId: sixB, personId: student, state: 'active' });
    await expect(
      enrol('principal').move({ ...as('principal'), placementId: nimali, gradeClassId: sixA }),
    ).rejects.toMatchObject({ code: 'ALREADY_ENDED' });

    const history = await enrol('principal').classMembers({ ...bond('principal'), gradeClassId: sixA, ended: true });
    expect(history.students.map((s) => [s.displayName, s.state])).toEqual([['Nimali', 'ended']]);
    expect((await enrol('principal').classMembers({ ...bond('principal'), gradeClassId: sixA })).students).toEqual([]);

    const gone = await enrol('principal').endPlacement({ ...as('principal'), placementId: moved.id });
    expect(gone.state).toBe('ended');
    await expect(enrol('principal').endPlacement({ ...as('principal'), placementId: moved.id })).rejects.toMatchObject({
      code: 'ALREADY_ENDED',
    });
    await expect(enrol('principal').endPlacement({ ...as('principal'), placementId: randomUUID() })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    const rows = await pool.query<{ status: string }>(
      'select status from public.student_grade_class_enrollments where student_id = $1 and academic_cycle_id = $2 order by created_at',
      [student, running],
    );
    expect(rows.rows.map((r) => r.status)).toEqual(['withdrawn', 'withdrawn']);
    // Ended, the student is offered again.
    expect((await enrol('principal').unplaced({ ...bond('principal'), cycleId: running })).items.map((s) => s.displayName)).toEqual([
      'Amaya',
      'Nimali',
    ]);
  });

  it("keeps placement writes to the school's leaders under RLS", async () => {
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: teacherSubject, role: 'authenticated' })]);
      await db.query('set local role authenticated');
      await expect(
        db.query(
          `insert into public.student_grade_class_enrollments (school_id, academic_cycle_id, grade_class_id, student_id, effective_from)
           values ($1, $2, $3, $4, now())`,
          [school, running, sixA, pupil],
        ),
      ).rejects.toMatchObject({ code: '42501' });
    } finally {
      await db.query('rollback');
      db.release();
    }
  });
});

describe(`community groups, posts, conversations and moderation on PostgreSQL ${[...['get', 'create', 'update', 'join', 'leave', 'members', 'decide', 'acceptAll', 'setRole', 'remove'].map((verb) => capabilityTag(`community.groups.${verb}`)), ...['feed', 'write', 'edit', 'remove', 'comments', 'comment', 'removeComment', 'react', 'unreact', 'vote'].map((verb) => capabilityTag(`community.posts.${verb}`)), ...['list', 'open', 'messages', 'send', 'unsend', 'groupMessages', 'sendToGroup', 'unsendInGroup'].map((verb) => capabilityTag(`community.conversations.${verb}`)), ...['block', 'unblock', 'blocked', 'blockStatus', 'report', 'reports'].map((verb) => capabilityTag(`community.moderation.${verb}`)), ...['missions', 'startMission', 'endorse', 'unendorse', 'resonance'].map((verb) => capabilityTag(`community.posts.${verb}`))].join(' ')}`, () => {
  const otherSchool = randomUUID();
  const elsewhere = randomUUID();
  let made: string[] = [];
  const wanted = ['is_group_member', 'is_group_admin', 'update_group_member_count'];
  // The live definitions (14 Dec schema dump), made where the foundation database lacks them.
  const live: Record<string, string> = {
    is_group_member: `create function public.is_group_member(p_group_id uuid) returns boolean
      language sql security definer set search_path to 'public' as $f$
      select exists (select 1 from community_group_members where group_id = p_group_id
        and user_id = get_my_id() and status = 'active'); $f$`,
    is_group_admin: `create function public.is_group_admin(p_group_id uuid) returns boolean
      language sql stable security definer set search_path to 'public', 'pg_temp' as $f$
      select exists (select 1 from public.community_group_members where group_id = p_group_id
        and user_id = get_my_id() and role = 'admin' and status = 'active'); $f$`,
    update_group_member_count: `create function public.update_group_member_count() returns trigger
      language plpgsql set search_path to 'public' as $f$
      begin
        if tg_op = 'INSERT' or tg_op = 'UPDATE' then
          update public.community_groups set member_count = (select count(*) from public.community_group_members
            where group_id = new.group_id and status = 'active') where id = new.group_id;
        end if;
        if tg_op = 'DELETE' then
          update public.community_groups set member_count = (select count(*) from public.community_group_members
            where group_id = old.group_id and status = 'active') where id = old.group_id;
        end if;
        return null;
      end; $f$`,
  };

  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    await pool.query(`
      create table public.community_groups (id uuid primary key default gen_random_uuid(),
        school_id uuid not null, name text not null, description text, created_by uuid,
        created_at timestamptz not null default now(), classroom_id uuid,
        join_policy text default 'open' check (join_policy in ('open', 'approval_required', 'invite_only')),
        group_type text default 'general', image_url text, member_count integer default 0,
        handle text unique check (handle is null or handle ~* '^[a-z0-9_-]{3,30}$'),
        is_public boolean default true);
      create table public.community_group_members (id uuid primary key default gen_random_uuid(),
        group_id uuid not null references public.community_groups(id) on delete cascade,
        user_id uuid not null, role text not null default 'member', joined_at timestamptz default now(),
        status text not null default 'pending',
        constraint community_group_members_status_check check (status in ('pending', 'active', 'rejected')));
      create table public.community_posts (id uuid primary key default gen_random_uuid(), school_id uuid,
        group_id uuid not null references public.community_groups(id) on delete cascade, author_id uuid not null,
        content text not null, created_at timestamptz not null default now(), media_url text, media_type text,
        post_type text default 'text', poll_data jsonb, author_role text,
        updated_at timestamptz not null default now(), deleted_at timestamptz);
      create table public.community_comments (id uuid primary key default gen_random_uuid(),
        post_id uuid not null references public.community_posts(id) on delete cascade, author_id uuid,
        content text not null, is_edited boolean default false, created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(), deleted_at timestamptz);
      create table public.community_reactions (id uuid primary key default gen_random_uuid(),
        post_id uuid not null references public.community_posts(id) on delete cascade, user_id uuid not null,
        emoji text not null, created_at timestamptz default now());
      create table public.community_poll_votes (id uuid primary key default gen_random_uuid(),
        post_id uuid references public.community_posts(id) on delete cascade, user_id uuid,
        option_id text not null, created_at timestamptz default now(), unique (post_id, user_id));
      create table public.user_blocks (id uuid primary key default gen_random_uuid(), blocker_id uuid not null,
        blocked_id uuid not null, created_at timestamptz not null default now());
      create table public.community_entity_versions (id uuid primary key default gen_random_uuid(),
        entity_type text not null, entity_id uuid not null, event_type text not null,
        changed_at timestamptz not null default now(), changed_by uuid, snapshot jsonb not null);
      -- set_row_updated_at as live: every change stamps updated_at.
      create function public.community_touch() returns trigger language plpgsql as $f$
        begin new.updated_at := now(); return new; end; $f$;
      create trigger tr_community_posts_updated_at before update on public.community_posts
        for each row execute function public.community_touch();
      create trigger tr_community_comments_updated_at before update on public.community_comments
        for each row execute function public.community_touch();
      create table public.direct_conversations (id uuid primary key default gen_random_uuid(),
        user1_id uuid not null, user2_id uuid not null, created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(), constraint unique_user_pair unique (user1_id, user2_id));
      create table public.direct_messages (id uuid primary key default gen_random_uuid(),
        conversation_id uuid not null references public.direct_conversations(id) on delete cascade,
        author_id uuid not null, content text not null, created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(), deleted_at timestamptz);
      create table public.group_messages (id uuid primary key default gen_random_uuid(),
        group_id uuid not null references public.community_groups(id) on delete cascade, author_id uuid not null,
        content text not null, created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(), deleted_at timestamptz, idempotency_key text unique);
      create trigger tr_direct_messages_updated_at before update on public.direct_messages
        for each row execute function public.community_touch();
      create trigger tr_group_messages_updated_at before update on public.group_messages
        for each row execute function public.community_touch();
      -- As live: not the definer, so it needs a right to change the conversation.
      create function public.update_conversation_timestamp() returns trigger language plpgsql
        set search_path to 'public' as $f$
        begin update public.direct_conversations set updated_at = now() where id = new.conversation_id;
        return new; end; $f$;
      create trigger trigger_update_conv_timestamp after insert on public.direct_messages
        for each row execute function public.update_conversation_timestamp();
    `);
    made = (
      await pool.query<{ name: string }>(
        `select n.name from unnest($1::text[]) as n(name)
          where not exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace
                             where s.nspname = 'public' and p.proname = n.name)`,
        [wanted],
      )
    ).rows.map((r) => r.name);
    for (const name of wanted) if (made.includes(name)) await pool.query(live[name] ?? '');
    await pool.query(`
      create trigger trg_group_member_count after insert or delete or update on public.community_group_members
        for each row execute function update_group_member_count();
      alter table public.community_groups enable row level security;
      alter table public.community_group_members enable row level security;
      grant select, insert, update, delete on public.community_groups, public.community_group_members to authenticated;
      create policy "Anyone can view groups" on public.community_groups for select to authenticated using (true);
      create policy "Creators and admins can manage groups" on public.community_groups for all
        using (((get_my_id() = created_by) or is_group_admin(id)));
      create policy "Members can view group membership" on public.community_group_members for select
        using (is_group_member(group_id));
      create policy "Users can join groups" on public.community_group_members for insert
        with check ((get_my_id() = user_id));
      create policy "group_members_join" on public.community_group_members for insert to authenticated
        with check (((user_id = get_my_id()) and (role = 'member'::text) and (exists (select 1
          from community_groups g where ((g.id = community_group_members.group_id)
            and (((g.join_policy = 'open'::text) and (community_group_members.status = 'active'::text))
              or ((g.join_policy = any (array['approval_required'::text, 'invite_only'::text]))
                and (community_group_members.status = 'pending'::text))))))));
      create policy "group_members_management_v3" on public.community_group_members for all
        using ((is_group_admin(group_id) or (user_id = get_my_id())))
        with check ((is_group_admin(group_id) or (user_id = get_my_id())));
      create policy "group_members_self_read" on public.community_group_members for select to authenticated
        using ((user_id = get_my_id()));
      alter table public.community_posts enable row level security;
      alter table public.community_comments enable row level security;
      alter table public.community_reactions enable row level security;
      alter table public.community_poll_votes enable row level security;
      alter table public.community_entity_versions enable row level security;
      grant select, insert, update, delete on public.community_posts, public.community_comments,
        public.community_reactions, public.community_poll_votes to authenticated;
      grant select on public.community_entity_versions, public.user_blocks to authenticated;
      create policy "Group members can create posts" on public.community_posts for insert to authenticated
        with check (((exists (select 1 from community_group_members
          where ((community_group_members.group_id = community_posts.group_id)
            and (community_group_members.user_id = get_my_id()) and (community_group_members.status = 'active'::text))))
          and (get_my_id() = author_id)));
      create policy "Group members can view posts" on public.community_posts for select using (is_group_member(group_id));
      create policy "Users cannot see posts from blocked users" on public.community_posts for select
        using ((not (exists (select 1 from user_blocks
          where (((user_blocks.blocker_id = get_my_id()) and (user_blocks.blocked_id = community_posts.author_id))
            or ((user_blocks.blocker_id = community_posts.author_id) and (user_blocks.blocked_id = get_my_id())))))));
      create policy "Authors can update/delete posts" on public.community_posts for all to authenticated
        using ((get_my_id() = author_id));
      create policy "Anyone in school can read comments" on public.community_comments for select
        to anon, authenticated using (true);
      create policy "Users can manage own comments" on public.community_comments for all to authenticated
        using ((author_id = get_my_id()));
      create policy "Users can view poll votes" on public.community_poll_votes for select using (true);
      create policy "Users can vote" on public.community_poll_votes for insert with check (true);
      create policy "Group members can view reactions" on public.community_reactions for select
        using ((exists (select 1 from community_posts p where ((p.id = community_reactions.post_id) and is_group_member(p.group_id)))));
      create policy "Users can manage their own reactions" on public.community_reactions for all to authenticated
        using ((get_my_id() = user_id));
      create policy "community_entity_versions_select_own_scope" on public.community_entity_versions
        for select to authenticated using (true);
      alter table public.direct_conversations enable row level security;
      alter table public.direct_messages enable row level security;
      alter table public.group_messages enable row level security;
      grant select, insert, update, delete on public.direct_conversations, public.direct_messages,
        public.group_messages to authenticated;
      create policy "direct_conversations_read" on public.direct_conversations for select to authenticated
        using (((get_my_id() = user1_id) or (get_my_id() = user2_id)));
      create policy "Users cannot message blocked users" on public.direct_messages for insert
        with check ((not (exists (select 1 from user_blocks
          where (((user_blocks.blocker_id = get_my_id()) and (user_blocks.blocked_id = (select direct_conversations.user1_id
              from direct_conversations where (direct_conversations.id = direct_messages.conversation_id)
            union select direct_conversations.user2_id from direct_conversations
              where (direct_conversations.id = direct_messages.conversation_id))))
          or ((user_blocks.blocker_id = (select direct_conversations.user1_id from direct_conversations
              where (direct_conversations.id = direct_messages.conversation_id)
            union select direct_conversations.user2_id from direct_conversations
              where (direct_conversations.id = direct_messages.conversation_id)))
            and (user_blocks.blocked_id = get_my_id())))))));
      create policy "direct_messages_insert" on public.direct_messages for insert to authenticated
        with check (((author_id = get_my_id()) and (exists (select 1 from direct_conversations c
          where ((c.id = direct_messages.conversation_id) and ((get_my_id() = c.user1_id) or (get_my_id() = c.user2_id))
            and (not (exists (select 1 from user_blocks b where ((b.blocker_id = case when (c.user1_id = get_my_id())
              then c.user2_id else c.user1_id end) and (b.blocked_id = get_my_id()))))))))));
      create policy "direct_messages_read" on public.direct_messages for select to authenticated
        using ((exists (select 1 from direct_conversations c where ((c.id = direct_messages.conversation_id)
          and ((get_my_id() = c.user1_id) or (get_my_id() = c.user2_id))))));
      create policy "group_messages_member_insert" on public.group_messages for insert
        with check (((author_id = get_my_id()) and (exists (select 1 from community_group_members m
          where ((m.group_id = group_messages.group_id) and (m.user_id = get_my_id()) and (m.status = 'active'::text))))));
      create policy "group_messages_member_read" on public.group_messages for select
        using ((exists (select 1 from community_group_members m
          where ((m.group_id = group_messages.group_id) and (m.user_id = get_my_id()) and (m.status = 'active'::text)))));
      create policy "group_messages_own_delete" on public.group_messages for delete to authenticated
        using ((author_id = get_my_id()));
      -- Blocks and reports as live (14 Dec schema dump; Supabase grants tables to authenticated).
      alter table public.user_blocks add constraint unique_block_pair unique (blocker_id, blocked_id),
        add constraint no_self_block check ((blocker_id <> blocked_id));
      alter table public.user_blocks enable row level security;
      grant insert, delete on public.user_blocks to authenticated;
      create policy "user_blocks_delete_own" on public.user_blocks for delete to authenticated using ((get_my_id() = blocker_id));
      create policy "user_blocks_insert_own" on public.user_blocks for insert to authenticated with check ((get_my_id() = blocker_id));
      create policy "user_blocks_read_own" on public.user_blocks for select to authenticated using ((get_my_id() = blocker_id));
      create type public.report_target_type as enum ('teacher', 'principal', 'platform');
      create table public.community_reports (id uuid primary key default gen_random_uuid(), reporter_id uuid not null,
        post_id uuid references public.community_posts(id) on delete set null,
        group_id uuid references public.community_groups(id) on delete set null, target_user_id uuid,
        reason text not null, report_target public.report_target_type default 'platform'::public.report_target_type,
        assigned_handler_id uuid, status text default 'pending'::text, created_at timestamptz not null default now());
      alter table public.community_reports enable row level security;
      grant select, insert, update, delete on public.community_reports to authenticated;
      create policy "community_reports_insert_own" on public.community_reports for insert to authenticated
        with check ((get_my_id() = reporter_id));
      create policy "community_reports_read_own" on public.community_reports for select to authenticated
        using ((get_my_id() = reporter_id));
      -- School missions as live. Live get_my_active_school_id() reads teacher and principal
      -- profiles; the fixture has bonds, so this stand-in reads the same two capacities there.
      create function public.get_my_active_school_id() returns uuid language sql stable security definer
        set search_path to 'public' as $f$
        select entity_id::uuid from public.bonds where user_id = public.get_my_id() and entity_type = 'SCHOOL'
          and capacity in ('teacher', 'principal') and status = 'active' limit 1; $f$;
      create table public.sanctuary_manifestos (id uuid primary key default gen_random_uuid(), school_id uuid not null,
        creator_id uuid not null, title text not null, content text not null, vibe text default 'visionary'::text,
        status text default 'active'::text, target_date timestamptz, metadata jsonb default '{}'::jsonb,
        created_at timestamptz default now(), updated_at timestamptz default now(),
        endorsement_count integer default 0 not null);
      create table public.manifesto_endorsements (id uuid primary key default gen_random_uuid(),
        manifesto_id uuid not null references public.sanctuary_manifestos(id) on delete cascade, user_id uuid not null,
        commitment_text text, created_at timestamptz default now(), unique (manifesto_id, user_id));
      alter table public.sanctuary_manifestos enable row level security;
      alter table public.manifesto_endorsements enable row level security;
      grant select, insert, update, delete on public.sanctuary_manifestos, public.manifesto_endorsements to authenticated;
      create policy "Users can endorse manifestos in their school" on public.manifesto_endorsements for all to authenticated
        using ((exists (select 1 from sanctuary_manifestos m
          where ((m.id = manifesto_endorsements.manifesto_id) and (m.school_id = get_my_active_school_id())))));
      create policy "Users can view endorsements in their school" on public.manifesto_endorsements for select to authenticated
        using ((exists (select 1 from sanctuary_manifestos m
          where ((m.id = manifesto_endorsements.manifesto_id) and (m.school_id = get_my_active_school_id())))));
      create policy "Users can view manifestos in their school" on public.sanctuary_manifestos for select to authenticated
        using ((get_my_active_school_id() = school_id));
    `);
    await pool.query(
      `insert into public.community_groups(id, school_id, name, created_by, is_public) values ($1, $2, 'Elsewhere', $3, true)`,
      [elsewhere, otherSchool, principal],
    );
    for (const file of [
      '20270101290000_community_groups.sql',
      '20270101300000_community_posts.sql',
      '20270101310000_community_conversations.sql',
      '20270101330000_community_moderation.sql',
      '20270102020000_community_missions.sql',
    ]) {
      // The principal check the missions rely on comes with the notices migration.
      if (file.includes('missions')) {
        const notices = await readFile(new URL('20270101320000_community_notices.sql', migrations), 'utf8');
        const from = notices.indexOf('CREATE OR REPLACE FUNCTION public.is_school_principal');
        await pool.query(notices.slice(from, notices.indexOf('GRANT INSERT, UPDATE ON TABLE public.school_mode_policies', from)));
      }
      const sql = await readFile(new URL(file, migrations), 'utf8');
      await pool.query(sql);
      // Safe to apply repeatedly.
      await pool.query(sql);
    }
  });
  afterAll(async () => {
    await pool.query(`
      drop table if exists public.manifesto_endorsements, public.sanctuary_manifestos;
      drop function if exists public.mission_endorsement_counts(uuid), public.get_my_active_school_id(),
        public.is_school_principal(uuid);
      drop table if exists public.community_reports;
      drop type if exists public.report_target_type;
      drop function if exists public.my_blocked_people();
      drop table if exists public.group_messages, public.direct_messages, public.direct_conversations,
        public.community_entity_versions, public.user_blocks, public.community_poll_votes,
        public.community_reactions, public.community_comments, public.community_posts,
        public.community_group_members, public.community_groups;
      drop function if exists public.group_member_names(uuid), public.holds_school_bond(uuid),
        public.post_group(uuid), public.community_words_guard(), public.community_touch(),
        public.shares_school_with(uuid), public.blocked_between(uuid), public.conversation_partner(uuid),
        public.conversation_people(), public.get_or_create_direct_conversation(uuid),
        public.update_conversation_timestamp(), public.message_fixed_guard();
    `);
    for (const name of wanted)
      if (made.includes(name)) await pool.query(`drop function public.${name}`);
  });

  const g = (who: Who) => client(who).community.groups;
  const bond = (who: Who) => ({ bondId: as(who).bondId });
  let chess = '';
  let staffRoom = '';
  let secret = '';

  /** Runs SQL as one account under RLS, as the app's own session would. */
  async function asAccount(subject: string, sql: string, values: unknown[]) {
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query(`select set_config('request.jwt.claims',$1,true)`, [
        JSON.stringify({ sub: subject, role: 'authenticated' }),
      ]);
      await db.query('set local role authenticated');
      return await db.query(sql, values);
    } finally {
      await db.query('rollback');
      db.release();
    }
  }

  it('starts groups in the school, with their maker as the first admin', async () => {
    const made = await g('student').create({ ...as('student'), name: 'Chess', joinPolicy: 'open', isPublic: true, handle: 'chess-club' });
    expect(made).toMatchObject({
      name: 'Chess',
      institutionId: school,
      joinPolicy: 'open',
      isPublic: true,
      handle: 'chess-club',
      memberCount: 1,
      myRole: 'admin',
      myState: 'active',
    });
    chess = made.id;
    await expect(
      g('teacher').create({ ...as('teacher'), name: 'Chess again', joinPolicy: 'open', isPublic: true, handle: 'chess-club' }),
    ).rejects.toMatchObject({ code: 'HANDLE_TAKEN' });
    await expect(
      g('teacher').create({ ...as('teacher'), name: 'Bad', joinPolicy: 'open', isPublic: true, handle: 'No Spaces' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    staffRoom = (
      await g('teacher').create({ ...as('teacher'), name: 'Staff room', description: 'For staff', joinPolicy: 'approval_required', isPublic: true })
    ).id;
    secret = (await g('teacher').create({ ...as('teacher'), name: 'Secret', joinPolicy: 'invite_only', isPublic: false })).id;
    await expect(g('principal').get({ ...bond('principal'), groupId: secret })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(g('principal').join({ ...as('principal'), groupId: secret })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    // A group of another school is not reached through this school's bond.
    await expect(g('principal').get({ ...bond('principal'), groupId: elsewhere })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(g('principal').get({ ...bond('principal'), groupId: randomUUID() })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const seen = await g('principal').get({ ...bond('principal'), groupId: staffRoom });
    expect(seen).toMatchObject({ name: 'Staff room', myRole: null, myState: null, memberCount: 1 });
  });

  it('lets people into an open group at once and asks the admins of the others', async () => {
    const joined = await g('teacher').join({ ...as('teacher'), groupId: chess });
    expect(joined).toMatchObject({ myState: 'active', myRole: 'member', memberCount: 2 });
    await expect(g('teacher').join({ ...as('teacher'), groupId: chess })).rejects.toMatchObject({ code: 'ALREADY_MEMBER' });

    const asked = await g('principal').join({ ...as('principal'), groupId: staffRoom });
    expect(asked).toMatchObject({ myState: 'pending', myRole: null, memberCount: 1 });
    await expect(g('principal').join({ ...as('principal'), groupId: staffRoom })).rejects.toMatchObject({ code: 'REQUEST_PENDING' });
    await expect(g('principal').members({ ...bond('principal'), groupId: staffRoom })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await g('stranger').join({ ...as('stranger'), groupId: staffRoom });
    const waiting = await g('teacher').members({ ...bond('teacher'), groupId: staffRoom, membership: 'pending' });
    expect(waiting.items.map((m) => m.personId).sort()).toEqual([principal, stranger].sort());

    const accepted = await g('teacher').decide({ ...as('teacher'), groupId: staffRoom, personId: principal, accept: true });
    expect(accepted).toMatchObject({ membership: 'active', role: 'member', personId: principal });
    const declined = await g('teacher').decide({ ...as('teacher'), groupId: staffRoom, personId: stranger, accept: false });
    expect(declined.membership).toBe('declined');
    expect(declined.endedAt).not.toBeNull();
    await expect(
      g('teacher').decide({ ...as('teacher'), groupId: staffRoom, personId: stranger, accept: true }),
    ).rejects.toMatchObject({ code: 'NO_REQUEST' });
    // A member who is not an admin sees the members, not the requests, and runs nothing.
    expect((await g('principal').members({ ...bond('principal'), groupId: staffRoom })).items.map((m) => m.role).sort()).toEqual([
      'admin',
      'member',
    ]);
    await expect(
      g('principal').members({ ...bond('principal'), groupId: staffRoom, membership: 'pending' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      g('principal').decide({ ...as('principal'), groupId: staffRoom, personId: stranger, accept: true }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // Declined, they may ask again; the admins accept every request at once.
    expect((await g('stranger').join({ ...as('stranger'), groupId: staffRoom })).myState).toBe('pending');
    const all = await g('teacher').acceptAll({ ...as('teacher'), groupId: staffRoom });
    expect(all.items.map((m) => m.personId)).toEqual([stranger]);
    expect((await g('teacher').get({ ...bond('teacher'), groupId: staffRoom })).memberCount).toBe(3);
  });

  it('keeps an admin in every group, and keeps the rows of those who leave', async () => {
    await expect(
      g('teacher').setRole({ ...as('teacher'), groupId: chess, personId: student, role: 'member' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(g('student').leave({ ...as('student'), groupId: chess })).rejects.toMatchObject({ code: 'LAST_ADMIN' });
    await expect(
      g('student').setRole({ ...as('student'), groupId: chess, personId: student, role: 'member' }),
    ).rejects.toMatchObject({ code: 'LAST_ADMIN' });
    const promoted = await g('student').setRole({ ...as('student'), groupId: chess, personId: teacher, role: 'admin' });
    expect(promoted.role).toBe('admin');
    const left = await g('student').leave({ ...as('student'), groupId: chess });
    expect(left).toMatchObject({ myState: 'left', myRole: null, memberCount: 1 });
    await expect(g('student').leave({ ...as('student'), groupId: chess })).rejects.toMatchObject({ code: 'NOT_MEMBER' });
    await expect(
      g('teacher').remove({ ...as('teacher'), groupId: chess, personId: student }),
    ).rejects.toMatchObject({ code: 'NOT_MEMBER' });
    const rejoined = await g('student').join({ ...as('student'), groupId: chess });
    expect(rejoined).toMatchObject({ myState: 'active', myRole: 'member' });
    const removed = await g('teacher').remove({ ...as('teacher'), groupId: chess, personId: student });
    expect(removed.membership).toBe('left');
    const rows = await pool.query('select count(*)::int as n from public.community_group_members where group_id = $1', [chess]);
    expect(rows.rows[0]).toEqual({ n: 2 });

    const changed = await g('teacher').update({ ...as('teacher'), groupId: chess, joinPolicy: 'approval_required', description: 'Fridays' });
    expect(changed).toMatchObject({ joinPolicy: 'approval_required', description: 'Fridays', name: 'Chess' });
    expect((await g('teacher').update({ ...as('teacher'), groupId: chess, description: null })).description).toBeNull();
    await expect(g('student').update({ ...as('student'), groupId: chess, name: 'Mine' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('closes the live ways to make yourself an admin or see hidden groups', async () => {
    // The stranger is a plain member of the staff room now.
    await expect(
      asAccount(strangerSubject, `update public.community_group_members set role = 'admin' where group_id = $1 and user_id = $2`, [
        staffRoom,
        stranger,
      ]),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asAccount(
        strangerSubject,
        `insert into public.community_group_members (group_id, user_id, role, status) values ($1, $2, 'admin', 'active')`,
        [secret, stranger],
      ),
    ).rejects.toThrow(/row-level security/);
    expect((await asAccount(strangerSubject, 'select id from public.community_groups where id = $1', [secret])).rows).toEqual([]);
    await expect(
      asAccount(strangerSubject, `insert into public.community_groups (school_id, name, created_by) values ($1, 'Mine', $2)`, [
        otherSchool,
        stranger,
      ]),
    ).rejects.toThrow(/row-level security/);
    // Groups are kept: nobody may delete one.
    expect((await asAccount(teacherSubject, 'delete from public.community_groups where id = $1', [chess])).rowCount).toBe(0);
  });

  const p = (who: Who) => client(who).community.posts;
  let question = '';
  let poll = '';

  it("lets a group's members write, read, react and vote, and no one else", async () => {
    // The staff room: teacher (admin), principal and stranger are active members.
    const said = await p('principal').write({ ...as('principal'), groupId: staffRoom, content: 'Sports day on Friday?' });
    expect(said).toMatchObject({ groupId: staffRoom, authorId: principal, content: 'Sports day on Friday?', comments: 0, reactions: 0, poll: null, editedAt: null });
    question = said.id;
    await expect(p('student').write({ ...as('student'), groupId: staffRoom, content: 'Me too' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(p('student').feed({ ...bond('student'), groupId: staffRoom })).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const asked = await p('teacher').write({
      ...as('teacher'),
      groupId: staffRoom,
      content: 'Which day?',
      poll: { options: [{ id: 'fri', text: 'Friday' }, { id: 'sat', text: 'Saturday' }], endsAt: new Date(Date.now() + 86_400_000).toISOString() },
    });
    poll = asked.id;
    expect(asked.poll).toMatchObject({ total: 0, myChoice: null, counts: [{ choice: 'fri', votes: 0 }, { choice: 'sat', votes: 0 }] });
    await expect(
      p('teacher').write({ ...as('teacher'), groupId: staffRoom, content: 'Twice', poll: { options: [{ id: 'a', text: 'A' }, { id: 'a', text: 'B' }] } }),
    ).rejects.toMatchObject({ code: 'BAD_POLL' });

    expect((await p('principal').vote({ ...as('principal'), postId: poll, choice: 'fri' })).poll).toMatchObject({ total: 1, myChoice: 'fri' });
    const changed = await p('principal').vote({ ...as('principal'), postId: poll, choice: 'sat' });
    expect(changed.poll?.counts).toEqual([{ choice: 'fri', votes: 0 }, { choice: 'sat', votes: 1 }]);
    await expect(p('principal').vote({ ...as('principal'), postId: poll, choice: 'sun' })).rejects.toMatchObject({ code: 'BAD_CHOICE' });
    await expect(p('principal').vote({ ...as('principal'), postId: question, choice: 'fri' })).rejects.toMatchObject({ code: 'NOT_A_POLL' });
    await pool.query(`update public.community_posts set poll_data = jsonb_set(poll_data, '{ends_at}', to_jsonb((now() - interval '1 minute')::text)) where id = $1`, [poll]);
    await expect(p('stranger').vote({ ...as('stranger'), postId: poll, choice: 'fri' })).rejects.toMatchObject({ code: 'POLL_CLOSED' });

    expect((await p('teacher').react({ ...as('teacher'), postId: question, emoji: '👍' })).myReaction).toBe('👍');
    const swapped = await p('teacher').react({ ...as('teacher'), postId: question, emoji: '🎉' });
    expect(swapped).toMatchObject({ myReaction: '🎉', reactions: 1 });
    expect((await p('teacher').unreact({ ...as('teacher'), postId: question })).reactions).toBe(0);
    await expect(p('teacher').unreact({ ...as('teacher'), postId: question })).rejects.toMatchObject({ code: 'NO_REACTION' });
    await expect(p('student').react({ ...as('student'), postId: question, emoji: '👍' })).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const page = await p('stranger').feed({ ...bond('stranger'), groupId: staffRoom, limit: 1 });
    expect(page.items.map((x) => x.id)).toEqual([poll]);
    expect(page.items[0]?.authorName).toBe('Ms Perera');
    const rest = await p('stranger').feed({ ...bond('stranger'), groupId: staffRoom, limit: 1, cursor: page.nextCursor ?? undefined });
    expect(rest.items.map((x) => x.id)).toEqual([question]);
    await expect(p('stranger').feed({ ...bond('stranger'), groupId: staffRoom, cursor: 'nope' })).rejects.toMatchObject({ code: 'BAD_CURSOR' });
  });

  it('lets members answer, authors edit, and authors or admins take things down, keeping them', async () => {
    const reply = await p('stranger').comment({ ...as('stranger'), postId: question, content: 'Friday works' });
    expect(reply).toMatchObject({ postId: question, authorId: stranger, content: 'Friday works', authorName: 'Mr Stranger' });
    await expect(p('student').comment({ ...as('student'), postId: question, content: 'Hi' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await p('principal').comments({ ...bond('principal'), postId: question })).items.map((c) => c.content)).toEqual(['Friday works']);

    await expect(p('teacher').edit({ ...as('teacher'), postId: question, content: 'Changed by someone else' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const edited = await p('principal').edit({ ...as('principal'), postId: question, content: 'Sports day on Friday 9th?' });
    expect(edited.content).toBe('Sports day on Friday 9th?');

    // The admin takes a member's comment down; its author's words are kept, shown to no one.
    const gone = await p('teacher').removeComment({ ...as('teacher'), commentId: reply.id });
    expect(gone.content).toBeNull();
    await expect(p('stranger').removeComment({ ...as('stranger'), commentId: reply.id })).rejects.toMatchObject({ code: 'REMOVED' });
    expect((await p('principal').comments({ ...bond('principal'), postId: question })).items).toEqual([]);
    expect((await pool.query('select content from public.community_comments where id = $1', [reply.id])).rows[0]).toEqual({ content: 'Friday works' });

    await expect(p('stranger').remove({ ...as('stranger'), postId: question })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const down = await p('principal').remove({ ...as('principal'), postId: question });
    expect(down).toMatchObject({ content: null, poll: null });
    await expect(p('principal').edit({ ...as('principal'), postId: question, content: 'Back' })).rejects.toMatchObject({ code: 'REMOVED' });
    await expect(p('principal').comment({ ...as('principal'), postId: question, content: 'Hello?' })).rejects.toMatchObject({ code: 'REMOVED' });
    expect((await p('principal').feed({ ...bond('principal'), groupId: staffRoom })).items.map((x) => x.id)).toEqual([poll]);
  });

  it('closes the live ways to read, write or vote outside the group', async () => {
    // The student is in no group with these posts.
    expect((await asAccount(studentSubject, 'select id from public.community_posts where group_id = $1', [staffRoom])).rows).toEqual([]);
    expect((await asAccount(studentSubject, 'select id from public.community_comments', [])).rows).toEqual([]);
    await expect(
      asAccount(studentSubject, `insert into public.community_poll_votes (post_id, user_id, option_id) values ($1, $2, 'fri')`, [poll, student]),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asAccount(strangerSubject, `insert into public.community_poll_votes (post_id, user_id, option_id) values ($1, $2, 'fri')`, [poll, principal]),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asAccount(studentSubject, `insert into public.community_comments (post_id, author_id, content) values ($1, $2, 'sneaky')`, [poll, student]),
    ).rejects.toThrow(/row-level security/);
    // An admin may take a post down but not change its words; nobody deletes one outright.
    await expect(
      asAccount(teacherSubject, `update public.community_posts set content = 'rewritten' where id = $1`, [question]),
    ).rejects.toThrow(/kept as it was|only its author/);
    expect((await asAccount(teacherSubject, 'delete from public.community_posts where id = $1', [poll])).rowCount).toBe(0);
    // Blocking hides the blocked person's posts.
    await pool.query('insert into public.user_blocks (blocker_id, blocked_id) values ($1, $2)', [stranger, teacher]);
    expect((await asAccount(strangerSubject, 'select id from public.community_posts where id = $1', [poll])).rows).toEqual([]);
    await pool.query('delete from public.user_blocks');
  });

  const c = (who: Who) => client(who).community.conversations;
  let talk = '';

  it('lets two people at the same school write to each other, and take words back', async () => {
    await expect(c('teacher').open({ ...as('teacher'), personId: teacher })).rejects.toMatchObject({ code: 'SELF' });
    // Someone with no bond at the school is out of reach, like anyone else the caller may not reach.
    await expect(c('teacher').open({ ...as('teacher'), personId: randomUUID() })).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const opened = await c('teacher').open({ ...as('teacher'), personId: student });
    expect(opened).toMatchObject({ personId: student, lastMessage: null, lastAt: null });
    talk = opened.id;
    // Opening again, from either side, finds the same conversation.
    expect((await c('student').open({ ...as('student'), personId: teacher })).id).toBe(talk);

    const hello = await c('teacher').send({ ...as('teacher'), conversationId: talk, content: 'Your essay was lovely' });
    expect(hello).toMatchObject({ conversationId: talk, groupId: null, authorId: teacher, authorName: 'Ms Perera', content: 'Your essay was lovely' });
    await c('student').send({ ...as('student'), conversationId: talk, content: 'Thank you!' });
    await expect(c('stranger').messages({ ...bond('stranger'), conversationId: talk })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(c('stranger').send({ ...as('stranger'), conversationId: talk, content: 'Hi' })).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const first = await c('student').messages({ ...bond('student'), conversationId: talk, limit: 1 });
    expect(first.items.map((m) => m.content)).toEqual(['Thank you!']);
    const rest = await c('student').messages({ ...bond('student'), conversationId: talk, cursor: first.nextCursor ?? undefined });
    expect(rest.items.map((m) => m.content)).toEqual(['Your essay was lovely']);
    const mine = await c('student').list(bond('student'));
    expect(mine.items).toEqual([expect.objectContaining({ id: talk, personId: teacher, displayName: 'Ms Perera', lastMessage: 'Thank you!' })]);

    await expect(c('student').unsend({ ...as('student'), messageId: hello.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await c('teacher').unsend({ ...as('teacher'), messageId: hello.id })).content).toBeNull();
    await expect(c('teacher').unsend({ ...as('teacher'), messageId: hello.id })).rejects.toMatchObject({ code: 'REMOVED' });
    expect((await c('student').messages({ ...bond('student'), conversationId: talk })).items.map((m) => m.content)).toEqual([
      'Thank you!',
      null,
    ]);

    // A block stops new words both ways, and new conversations; what was said stays.
    await pool.query('insert into public.user_blocks (blocker_id, blocked_id) values ($1, $2)', [student, teacher]);
    await expect(c('teacher').send({ ...as('teacher'), conversationId: talk, content: 'Still there?' })).rejects.toMatchObject({ code: 'BLOCKED' });
    await expect(c('student').open({ ...as('student'), personId: teacher })).rejects.toMatchObject({ code: 'BLOCKED' });
    expect((await c('teacher').messages({ ...bond('teacher'), conversationId: talk })).items).toHaveLength(2);
    await pool.query('delete from public.user_blocks');
  });

  it("keeps a group's chat to its members, taken back by its author or an admin", async () => {
    const said = await c('stranger').sendToGroup({ ...as('stranger'), groupId: staffRoom, content: 'Tea at ten?' });
    expect(said).toMatchObject({ groupId: staffRoom, conversationId: null, authorId: stranger, authorName: 'Mr Stranger' });
    await expect(c('student').sendToGroup({ ...as('student'), groupId: staffRoom, content: 'Me too' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(c('student').groupMessages({ ...bond('student'), groupId: staffRoom })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const reply = await c('principal').sendToGroup({ ...as('principal'), groupId: staffRoom, content: 'Yes' });
    expect((await c('teacher').groupMessages({ ...bond('teacher'), groupId: staffRoom })).items.map((m) => m.content)).toEqual(['Yes', 'Tea at ten?']);

    await expect(c('stranger').unsendInGroup({ ...as('stranger'), messageId: reply.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    // The teacher is the staff room's admin.
    expect((await c('teacher').unsendInGroup({ ...as('teacher'), messageId: reply.id })).content).toBeNull();
    expect((await c('stranger').unsendInGroup({ ...as('stranger'), messageId: said.id })).content).toBeNull();
    expect((await pool.query('select count(*)::int as n from public.group_messages where group_id = $1', [staffRoom])).rows[0]).toEqual({ n: 2 });
  });

  it('closes the live ways to write as someone else or reach anyone', async () => {
    // The permissive block rule let anyone write into any conversation under any name.
    await expect(
      asAccount(strangerSubject, 'insert into public.direct_messages (conversation_id, author_id, content) values ($1, $2, $3)', [talk, teacher, 'forged']),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asAccount(strangerSubject, 'insert into public.direct_messages (conversation_id, author_id, content) values ($1, $2, $3)', [talk, stranger, 'sneaking in']),
    ).rejects.toThrow(/row-level security/);
    // The old definer function no longer opens a conversation with anyone at all.
    await expect(asAccount(teacherSubject, 'select public.get_or_create_direct_conversation($1)', [randomUUID()])).rejects.toThrow(
      /no conversation with this person/,
    );
    expect((await asAccount(teacherSubject, 'select public.get_or_create_direct_conversation($1) as id', [student])).rows[0]).toEqual({ id: talk });
    // Nobody can swap the other person of a conversation, change sent words or delete messages.
    expect((await asAccount(teacherSubject, 'update public.direct_conversations set user2_id = $2 where id = $1', [talk, stranger])).rowCount).toBe(0);
    await expect(
      asAccount(studentSubject, `update public.direct_messages set content = 'edited' where conversation_id = $1 and author_id = $2`, [talk, student]),
    ).rejects.toThrow(/kept as it was sent/);
    expect((await asAccount(principalSubject, 'delete from public.group_messages where group_id = $1', [staffRoom])).rowCount).toBe(0);
  });

  const m = (who: Who) => client(who).community.moderation;

  it("lets a person keep someone away, see only their own blocks, and lift them", async () => {
    await expect(m('student').block({ ...as('student'), personId: student })).rejects.toMatchObject({ code: 'SELF' });
    await expect(m('student').block({ ...as('student'), personId: randomUUID() })).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const wall = await m('student').block({ ...as('student'), personId: teacher });
    expect(wall).toMatchObject({ blockerId: student, blockedId: teacher, state: 'held', displayName: 'Ms Perera' });
    // Blocking again returns the block as it stands.
    expect((await m('student').block({ ...as('student'), personId: teacher })).id).toBe(wall.id);
    expect((await m('student').blocked(bond('student'))).items.map((b) => b.blockedId)).toEqual([teacher]);
    expect((await m('teacher').blocked(bond('teacher'))).items).toEqual([]);
    expect(await m('student').blockStatus({ ...bond('student'), personId: teacher })).toEqual({ personId: teacher, blocked: true, byMe: true });
    // The other person knows only that a wall stands, as the old screens did, not who set it up.
    expect(await m('teacher').blockStatus({ ...bond('teacher'), personId: student })).toEqual({ personId: student, blocked: true, byMe: false });
    // It holds everywhere: no new conversation.
    await expect(c('teacher').open({ ...as('teacher'), personId: student })).rejects.toMatchObject({ code: 'BLOCKED' });
    // Only its maker lifts it.
    expect(await m('teacher').unblock({ ...as('teacher'), personId: student })).toEqual({ personId: student, blocked: true, byMe: false });
    expect(await m('student').unblock({ ...as('student'), personId: teacher })).toEqual({ personId: teacher, blocked: false, byMe: false });
    expect((await pool.query('select count(*)::int as n from public.user_blocks')).rows[0]).toEqual({ n: 0 });
  });

  it('takes reports of what the reporter can see, and shows them only to the reporter', async () => {
    // The student asks to join chess again, is let in, and reads a post there.
    await g('student').join({ ...as('student'), groupId: chess });
    await pool.query(`update public.community_group_members set status = 'active' where group_id = $1 and user_id = $2`, [chess, student]);
    const post = (await client('teacher').community.posts.write({ ...as('teacher'), groupId: chess, content: 'Who mocked whom?' })).id;
    const worry = 'This post makes fun of a classmate';
    await expect(m('student').report({ ...as('student'), concern: worry, sendTo: 'teacher' })).rejects.toMatchObject({ code: 'BAD_TARGET' });
    await expect(m('student').report({ ...as('student'), postId: post, groupId: chess, concern: worry, sendTo: 'teacher' })).rejects.toMatchObject({ code: 'BAD_TARGET' });
    await expect(m('student').report({ ...as('student'), personId: student, concern: worry, sendTo: 'teacher' })).rejects.toMatchObject({ code: 'SELF' });
    // What the caller can't see is not confirmed: a hidden group, a person they never met.
    await expect(m('student').report({ ...as('student'), groupId: secret, concern: worry, sendTo: 'principal' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(m('student').report({ ...as('student'), personId: randomUUID(), concern: worry, sendTo: 'platform' })).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const made = await m('student').report({ ...as('student'), postId: post, concern: worry, sendTo: 'teacher' });
    expect(made).toMatchObject({ authorId: student, reportedPostId: post, reportedGroupId: null, reportedPersonId: null, concern: worry, reportTarget: 'teacher', status: 'pending' });
    const aboutPerson = await m('student').report({ ...as('student'), personId: stranger, concern: 'He keeps sending me messages', sendTo: 'principal' });
    const mine = await m('student').reports({ ...bond('student'), limit: 1 });
    expect(mine.items.map((r) => r.id)).toEqual([aboutPerson.id]);
    expect((await m('student').reports({ ...bond('student'), cursor: mine.nextCursor ?? undefined })).items.map((r) => r.id)).toEqual([made.id]);
    expect((await m('teacher').reports(bond('teacher'))).items).toEqual([]);
  });

  it('closes the live ways to settle or forge a report, and to block for someone else', async () => {
    // A reporter could write the status and handler themselves.
    await expect(
      asAccount(studentSubject, `insert into public.community_reports (reporter_id, target_user_id, reason, status) values ($1, $2, 'Already sorted out', 'resolved')`, [student, stranger]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asAccount(studentSubject, `insert into public.community_reports (reporter_id, target_user_id, reason) values ($1, $2, 'Forged report here')`, [teacher, stranger]),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asAccount(studentSubject, `insert into public.community_reports (reporter_id, reason) values ($1, 'About nothing at all')`, [student]),
    ).rejects.toThrow(/community_reports_one_target/);
    await expect(asAccount(studentSubject, `update public.community_reports set status = 'dismissed'`, [])).rejects.toThrow(/permission denied/);
    await expect(
      asAccount(studentSubject, 'insert into public.user_blocks (blocker_id, blocked_id) values ($1, $2)', [teacher, stranger]),
    ).rejects.toThrow(/row-level security/);
  });

  const mp = (who: Who) => client(who).community.posts;
  let mission = '';

  it("lets the principal put a mission to the school, and everyone there stand behind it", async () => {
    const words = { title: 'Plant a tree each', content: 'Every class plants and looks after one tree this year.' };
    await expect(mp('teacher').startMission({ ...as('teacher'), ...words })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(mp('student').startMission({ ...as('student'), ...words })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const made = await mp('principal').startMission({ ...as('principal'), ...words, vibe: 'wellbeing' });
    expect(made).toMatchObject({ institutionId: school, authorId: principal, vibe: 'wellbeing', endorsements: 0, endorsed: false, myCommitment: null });
    mission = made.id;

    // The student saw no missions before (live read policy knew only staff profiles).
    const mine = await mp('student').endorse({ ...as('student'), missionId: mission, commitment: 'I will water ours' });
    expect(mine).toMatchObject({ endorsements: 1, endorsed: true, myCommitment: 'I will water ours' });
    expect((await mp('student').endorse({ ...as('student'), missionId: mission, commitment: 'I will water it daily' })).myCommitment).toBe('I will water it daily');
    const theirs = await mp('teacher').endorse({ ...as('teacher'), missionId: mission });
    // The teacher sees the count, never the student's words.
    expect(theirs).toMatchObject({ endorsements: 2, endorsed: true, myCommitment: null });
    expect((await mp('student').missions(bond('student'))).items).toEqual([expect.objectContaining({ id: mission, endorsements: 2, endorsed: true })]);

    expect(await mp('student').unendorse({ ...as('student'), missionId: mission })).toMatchObject({ endorsements: 1, endorsed: false, myCommitment: null });
    expect((await mp('student').unendorse({ ...as('student'), missionId: mission })).endorsements).toBe(1);
    // A mission of another school reads as no school at all.
    await expect(mp('student').endorse({ ...as('student'), missionId: randomUUID() })).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const echo = await mp('student').resonance(bond('student'));
    expect(echo.posts).toBeGreaterThanOrEqual(0);
    const teacherEcho = await mp('teacher').resonance(bond('teacher'));
    expect(teacherEcho.posts).toBeGreaterThan(0);
  });

  it('closes the live ways to endorse as someone else, rewrite their words, or start a mission', async () => {
    await expect(
      asAccount(teacherSubject, 'insert into public.manifesto_endorsements (manifesto_id, user_id) values ($1, $2)', [mission, student]),
    ).rejects.toThrow(/row-level security/);
    expect(
      (await asAccount(teacherSubject, `update public.manifesto_endorsements set commitment_text = 'nothing' where manifesto_id = $1`, [mission])).rowCount,
    ).toBe(1);
    // Only the teacher's own row was touched; nobody sees another person's words.
    expect((await asAccount(teacherSubject, 'select user_id::text from public.manifesto_endorsements where manifesto_id = $1', [mission])).rows).toEqual([
      { user_id: teacher },
    ]);
    expect((await asAccount(principalSubject, 'delete from public.manifesto_endorsements where manifesto_id = $1', [mission])).rowCount).toBe(0);
    await expect(
      asAccount(teacherSubject, `insert into public.sanctuary_manifestos (school_id, creator_id, title, content) values ($1, $2, 'Mine', 'Mine')`, [school, teacher]),
    ).rejects.toThrow(/row-level security/);
    await expect(asAccount(principalSubject, `update public.sanctuary_manifestos set title = 'Changed' where id = $1`, [mission])).rejects.toThrow(
      /permission denied/,
    );
  });
});

describe(`community.notices on PostgreSQL ${['classes', 'settings', 'preview', 'list', 'board', 'schedule', 'reschedule', 'cancel', 'setQuietHours'].map((verb) => capabilityTag(`community.notices.${verb}`)).join(' ')}`, () => {
  const guardian = '01234567-89ab-8101-8000-a1a2a3a4a521';
  const cycle = randomUUID();
  const eightA = randomUUID();
  const eightB = randomUUID();
  const elsewhereEvent = randomUUID();
  const planBridge = new URL('20261017210000_plan_bridge_calm_notices.sql', migrations);
  const roll = new URL('20270101270000_attendance_roll.sql', migrations);
  let made: string[] = [];
  const wanted = [
    'has_capacity_in_school',
    'academic_lifecycle_is_school_member',
    'academic_lifecycle_is_assigned_teacher',
    'academic_lifecycle_is_leader',
    'plan_bridge_viewer_id',
    'plan_bridge_can_view_grade_class',
    'release_school_notice',
  ];
  /** One function's text from a migration, from its CREATE up to a marker. */
  const cut = (sql: string, from: string, to: string) => sql.slice(sql.indexOf(from), sql.indexOf(to, sql.indexOf(from)));

  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    made = (
      await pool.query<{ name: string }>(
        `select n.name from unnest($1::text[]) as n(name)
          where not exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace
                             where s.nspname = 'public' and p.proname = n.name)`,
        [wanted],
      )
    ).rows.map((r) => r.name);
    await pool.query(`
      alter table public.users add column school_id uuid;
      -- The live read policy looks up the reader's legacy school column (Supabase grants users reads).
      grant select (id, school_id) on public.users to authenticated;
      create table public.schools (id uuid primary key, name text not null,
        timezone text not null default 'Asia/Colombo', guardian_verification_required boolean not null default false,
        usage_signal_opt_in boolean not null default false);
      create table public.academic_cycles (id uuid primary key, school_id uuid not null,
        name text not null, start_date date not null, end_date date not null);
      create table public.grade_classes (id uuid primary key, school_id uuid not null,
        grade_level_id uuid not null, academic_cycle_id uuid not null references public.academic_cycles(id),
        name text not null, status text not null default 'active' check (status in ('active', 'archived')));
      create table public.grade_class_teacher_assignments (id uuid primary key default gen_random_uuid(),
        grade_class_id uuid not null references public.grade_classes(id), academic_cycle_id uuid not null,
        teacher_id uuid not null, subject_id uuid, role text not null, effective_from timestamptz not null,
        effective_to timestamptz, status text not null default 'active'
          check (status in ('active', 'completed', 'ended')));
      create table public.student_grade_class_enrollments (id uuid primary key default gen_random_uuid(),
        school_id uuid not null, academic_cycle_id uuid not null,
        grade_class_id uuid not null references public.grade_classes(id), student_id uuid not null,
        effective_from timestamptz not null, effective_to timestamptz,
        status text not null default 'active' check (status in ('active', 'completed', 'withdrawn')),
        is_primary boolean not null default true);
      create table public.student_guardian_relationships (id uuid primary key default gen_random_uuid(),
        student_id uuid not null, guardian_id uuid not null, relationship_type text not null default 'parent',
        created_at timestamptz not null default now(), verification_status text not null default 'pending',
        verified_by uuid, verified_at timestamptz);
      create table public.calendar_events (id uuid primary key default gen_random_uuid(), school_id uuid not null,
        title text not null, type text not null, start_date timestamptz not null, end_date timestamptz,
        is_public boolean not null default true, created_by uuid, created_at timestamptz not null default now(),
        grade_class_id uuid, notice_lead_days integer, description text);
      create table public.announcements (id uuid primary key default gen_random_uuid(), school_id uuid not null,
        author_id uuid, title text not null, content text not null, is_pinned boolean default false,
        created_at timestamptz not null default now(), audience_scope text not null default 'school',
        grade_class_id uuid references public.grade_classes(id), status text not null default 'sent',
        send_at timestamptz, sent_at timestamptz, calendar_event_id uuid references public.calendar_events(id),
        held_by_mode text, drafted_in_quiet_hours boolean not null default false, override_reason text,
        overridden_by uuid, overridden_at timestamptz, schedule_version integer not null default 0,
        recipient_count integer, failure_code text, updated_at timestamptz not null default now(),
        constraint announcements_audience_check check ((((audience_scope = 'school'::text) and (grade_class_id is null))
          or ((audience_scope = 'grade_class'::text) and (grade_class_id is not null)))),
        constraint announcements_override_check check ((((overridden_by is null) and (override_reason is null)
          and (overridden_at is null)) or ((overridden_by is not null) and (overridden_at is not null)
          and ((char_length(btrim(override_reason)) >= 10) and (char_length(btrim(override_reason)) <= 500))))),
        constraint announcements_status_check check (((status = any (array['draft'::text, 'scheduled'::text,
          'sent'::text, 'failed'::text, 'cancelled'::text])) and ((status <> 'scheduled'::text) or (send_at is not null)))));
      create table public.school_notice_events (id uuid primary key default gen_random_uuid(),
        notice_id uuid not null references public.announcements(id) on delete cascade, school_id uuid not null,
        actor_id uuid, event text not null check (event in ('created', 'scheduled', 'rescheduled', 'override',
          'cancelled', 'released', 'failed')), detail jsonb not null default '{}'::jsonb,
        created_at timestamptz not null default now());
      create table public.school_mode_policies (id uuid primary key default gen_random_uuid(),
        school_id uuid not null references public.schools(id) on delete cascade,
        mode_key text not null check (mode_key in ('good_night', 'rest_day', 'school_day', 'office_hours', 'teaching', 'exam')),
        capacities text[], lock text not null check (lock in ('locked', 'suggested', 'off')), schedule jsonb not null,
        trigger jsonb not null default '{"source":"schedule"}'::jsonb, effects jsonb not null default '{}'::jsonb,
        override_roles text[] not null, override_rate_limit_per_day integer, version integer not null default 1,
        created_by uuid, updated_by uuid, created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        constraint school_mode_policies_school_mode_key unique (school_id, mode_key));
      create table public.notifications (id uuid primary key default gen_random_uuid(), user_id uuid not null,
        type text not null, title text not null, body text not null, metadata jsonb default '{}'::jsonb,
        read_at timestamptz, created_at timestamptz not null default now(), is_read boolean not null default false,
        reference_id uuid, reference_type text, idempotency_key text unique);
    `);
    // The live helpers the notice policies and the sweep call (14 Dec schema dump and the Plan &
    // Bridge migration), made where the foundation database lacks them.
    const bridge = await readFile(planBridge, 'utf8');
    const live: Record<string, string> = {
      has_capacity_in_school: `create function public.has_capacity_in_school(p_capacity text, p_school_id uuid)
        returns boolean language plpgsql security definer as $f$
        begin return exists (select 1 from public.bonds where user_id = public.get_my_id()
          and capacity = p_capacity and entity_id = p_school_id::text); end; $f$`,
      academic_lifecycle_is_school_member: `create function public.academic_lifecycle_is_school_member(p_school_id uuid)
        returns boolean language sql stable security definer set search_path to 'public', 'pg_temp' as $f$
        select public.get_my_id() is not null and (public.has_capacity_in_school('student', p_school_id)
          or public.has_capacity_in_school('teacher', p_school_id)
          or public.has_capacity_in_school('principal', p_school_id)); $f$`,
      academic_lifecycle_is_assigned_teacher: `create function public.academic_lifecycle_is_assigned_teacher(
          p_grade_class_id uuid, p_subject_id uuid default null::uuid)
        returns boolean language sql stable security definer set search_path to 'public', 'pg_temp' as $f$
        select public.get_my_id() is not null and exists (select 1 from public.grade_class_teacher_assignments a
          join public.grade_classes c on c.id = a.grade_class_id where a.grade_class_id = p_grade_class_id
          and a.teacher_id = public.get_my_id() and a.status = 'active' and a.effective_from <= now()
          and (a.effective_to is null or a.effective_to >= now())
          and (p_subject_id is null or a.subject_id is null or a.subject_id = p_subject_id)
          and public.academic_lifecycle_is_school_member(c.school_id)); $f$`,
      // Live also counts a platform admin (has_capacity('admin', 'GLOBAL')); no fixture account is one.
      academic_lifecycle_is_leader: `create function public.academic_lifecycle_is_leader(p_school_id uuid)
        returns boolean language sql stable security definer set search_path to 'public', 'pg_temp' as $f$
        select public.get_my_id() is not null and (public.has_capacity_in_school('principal', p_school_id)
          or public.has_capacity_in_school('section_head', p_school_id)
          or public.has_capacity_in_school('grade_head', p_school_id)); $f$`,
      plan_bridge_viewer_id: `create function public.plan_bridge_viewer_id() returns uuid language sql stable
        security definer set search_path = '' as $f$ select coalesce(public.get_my_id(), public.get_my_id()); $f$`,
      plan_bridge_can_view_grade_class: cut(bridge, 'CREATE OR REPLACE FUNCTION public.plan_bridge_can_view_grade_class', 'REVOKE ALL ON FUNCTION public.plan_bridge_can_view_grade_class'),
      release_school_notice: cut(bridge, 'CREATE OR REPLACE FUNCTION public.release_school_notice(', '-- Sweep:'),
    };
    for (const name of wanted) if (made.includes(name)) await pool.query(live[name] as string);
    await pool.query(`
      alter table public.grade_classes enable row level security;
      alter table public.grade_class_teacher_assignments enable row level security;
      alter table public.student_grade_class_enrollments enable row level security;
      alter table public.student_guardian_relationships enable row level security;
      alter table public.calendar_events enable row level security;
      alter table public.announcements enable row level security;
      alter table public.school_notice_events enable row level security;
      alter table public.school_mode_policies enable row level security;
      grant select on public.schools, public.grade_classes, public.grade_class_teacher_assignments,
        public.student_grade_class_enrollments to authenticated;
      grant select, insert, update, delete on public.announcements to authenticated;
      revoke all on table public.school_notice_events from authenticated;
      revoke all on table public.school_mode_policies from authenticated;
      grant select on table public.school_mode_policies to authenticated;
      create policy "grade_classes_member_read" on public.grade_classes for select
        to authenticated using (academic_lifecycle_is_school_member(school_id));
      create policy "grade_class_teacher_assignments_member_read" on public.grade_class_teacher_assignments
        for select to authenticated using ((exists (select 1 from grade_classes c
          where ((c.id = grade_class_teacher_assignments.grade_class_id)
            and academic_lifecycle_is_school_member(c.school_id)))));
      create policy "student_grade_class_enrollments_self_or_school_read" on public.student_grade_class_enrollments
        for select to authenticated using (((student_id = get_my_id()) or academic_lifecycle_is_school_member(school_id)));
      create policy school_mode_policies_member_read on public.school_mode_policies
        for select to authenticated using (public.academic_lifecycle_is_school_member(school_id));
      create policy "announcements_audience_read" on public.announcements for select to authenticated
        using (((author_id = plan_bridge_viewer_id()) or ((status = 'sent'::text) and (((audience_scope = 'school'::text)
          and ((school_id in (select u.school_id from users u where (u.id = plan_bridge_viewer_id())))
            or academic_lifecycle_is_school_member(school_id)))
          or ((audience_scope = 'grade_class'::text) and plan_bridge_can_view_grade_class(grade_class_id))))));
    `);
    await pool.query('insert into public.users(id, display_name) values ($1, $2)', [guardian, 'Mrs Silva']);
    await pool.query(`insert into public.schools(id, name) values ($1, 'Fixture school')`, [school]);
    await pool.query(
      `insert into public.academic_cycles(id, school_id, name, start_date, end_date)
       values ($1, $2, '2027', current_date - 10, current_date + 300)`,
      [cycle, school],
    );
    await pool.query(
      `insert into public.grade_classes(id, school_id, grade_level_id, academic_cycle_id, name)
       values ($1, $3, gen_random_uuid(), $4, '8A'), ($2, $3, gen_random_uuid(), $4, '8B')`,
      [eightA, eightB, school, cycle],
    );
    await pool.query(
      `insert into public.grade_class_teacher_assignments (grade_class_id, academic_cycle_id, teacher_id, role, effective_from)
       values ($1, $2, $3, 'homeroom', now() - interval '3 days')`,
      [eightA, cycle, teacher],
    );
    await pool.query(
      `insert into public.student_grade_class_enrollments (school_id, academic_cycle_id, grade_class_id, student_id, effective_from)
       values ($1, $2, $3, $4, now() - interval '3 days')`,
      [school, cycle, eightA, student],
    );
    await pool.query(
      `insert into public.student_guardian_relationships (student_id, guardian_id, verification_status)
       values ($1, $2, 'verified')`,
      [student, guardian],
    );
    await pool.query(
      `insert into public.calendar_events (id, school_id, title, type, start_date, grade_class_id)
       values ($1, $2, '8B trip', 'trip', now() + interval '9 days', $3)`,
      [elsewhereEvent, school, eightB],
    );
    const rollSql = await readFile(roll, 'utf8');
    await pool.query(cut(rollSql, 'CREATE OR REPLACE FUNCTION public.is_school_leader', 'DROP POLICY IF EXISTS "daily_attendance_self_or_school_read"'));
    const sql = await readFile(new URL('20270101320000_community_notices.sql', migrations), 'utf8');
    await pool.query(sql);
    // Safe to apply repeatedly.
    await pool.query(sql);
  });
  afterAll(async () => {
    await pool.query(`
      drop table if exists public.notifications, public.school_mode_policies, public.school_notice_events,
        public.announcements, public.calendar_events, public.student_guardian_relationships,
        public.student_grade_class_enrollments, public.grade_class_teacher_assignments, public.grade_classes,
        public.academic_cycles, public.schools;
      drop function if exists public.notice_fixed_guard(), public.log_school_notice_event(uuid, text, jsonb),
        public.my_notice_overrides_since(uuid, timestamptz), public.notice_audience(uuid), public.notice_reach(uuid, uuid),
        public.school_grade_class_names(uuid), public.is_school_principal(uuid), public.set_school_timezone(uuid, text),
        public.is_school_leader(uuid), public.is_assigned_teacher_of(uuid);
      revoke select (id, school_id) on public.users from authenticated;
      alter table public.users drop column if exists school_id;
    `);
    for (const name of [...wanted].reverse()) {
      if (!made.includes(name)) continue;
      await pool.query(`drop function public.${name}`);
    }
    await pool.query('delete from public.users where id = $1', [guardian]);
  });

  const n = (who: Who) => client(who).community.notices;
  const bond = (who: Who) => ({ bondId: as(who).bondId });
  const allWeek = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  let waiting = '';
  let urgent = '';

  /** Runs SQL as one account under RLS, as the app's own session would. */
  async function asAccount(subject: string, sql: string, values: unknown[]) {
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: subject, role: 'authenticated' })]);
      await db.query('set local role authenticated');
      return await db.query(sql, values);
    } finally {
      await db.query('rollback');
      db.release();
    }
  }

  it('lets the principal set quiet hours, and shows them to staff', async () => {
    const before = await n('teacher').settings(bond('teacher'));
    expect(before).toMatchObject({ schoolId: school, timezone: 'Asia/Colombo', canEdit: false, canOverride: false });
    expect(before.quietTimes.map((q) => [q.mode, q.provisional])).toEqual([['good_night', true], ['rest_day', true]]);
    await expect(n('student').settings(bond('student'))).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const rule = { days: allWeek, start: '00:00', end: '23:59' };
    await expect(n('teacher').setQuietHours({ ...as('teacher'), mode: 'good_night', weekly: [rule] })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(n('principal').setQuietHours({ ...as('principal'), mode: 'good_night', weekly: [{ ...rule, days: ['funday'] }] })).rejects.toMatchObject({ code: 'BAD_SCHEDULE' });
    await expect(n('principal').setQuietHours({ ...as('principal'), mode: 'good_night', weekly: [rule], timezone: 'Mars/Olympus' })).rejects.toMatchObject({ code: 'BAD_TIMEZONE' });
    // Quiet all day, so every notice meets it; the principal may send anyway, once a day.
    const set = await n('principal').setQuietHours({
      ...as('principal'),
      mode: 'good_night',
      weekly: [rule],
      lock: 'locked',
      overrideRoles: ['principal'],
      overridesPerDay: 1,
      timezone: 'Asia/Kolkata',
    });
    expect(set).toMatchObject({ timezone: 'Asia/Kolkata', canEdit: true, canOverride: true });
    expect(set.quietTimes[0]).toMatchObject({ mode: 'good_night', lock: 'locked', provisional: false, overridesPerDay: 1 });
    expect((await pool.query('select timezone from public.schools where id = $1', [school])).rows[0]).toEqual({ timezone: 'Asia/Kolkata' });

    expect((await n('teacher').classes(bond('teacher'))).map((c) => [c.name, c.enrolled, c.reaches])).toEqual([['8A', 1, 1]]);
    expect((await n('principal').classes(bond('principal'))).map((c) => c.name)).toEqual(['8A', '8B']);
  });

  it('holds notices for quiet hours unless the school lets the sender override', async () => {
    const shown = await n('teacher').preview({ ...bond('teacher'), gradeClassId: eightA });
    expect(shown).toMatchObject({ inQuietHours: true, mode: 'good_night', lock: 'locked', canOverride: false, reaches: 1 });

    const words = { title: 'Sports day', body: 'Sports day is on Friday; bring water.' };
    await expect(n('teacher').schedule({ ...as('teacher'), gradeClassId: eightB, ...words, timing: 'next_allowed' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(n('teacher').schedule({ ...as('teacher'), ...words, timing: 'next_allowed' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(n('teacher').schedule({ ...as('teacher'), gradeClassId: eightA, ...words, timing: 'as_requested' })).rejects.toMatchObject({ code: 'QUIET_HOURS' });
    await expect(
      n('teacher').schedule({ ...as('teacher'), gradeClassId: eightA, ...words, timing: 'override', overrideReason: 'It cannot wait at all' }),
    ).rejects.toMatchObject({ code: 'OVERRIDE_NOT_ALLOWED' });
    await expect(
      n('teacher').schedule({ ...as('teacher'), gradeClassId: eightA, ...words, timing: 'next_allowed', calendarEventId: elsewhereEvent }),
    ).rejects.toMatchObject({ code: 'BAD_EVENT' });
    await expect(
      n('teacher').schedule({ ...as('teacher'), gradeClassId: eightA, ...words, timing: 'next_allowed', sendAt: new Date(Date.now() - 3_600_000).toISOString() }),
    ).rejects.toMatchObject({ code: 'IN_THE_PAST' });

    const held = await n('teacher').schedule({ ...as('teacher'), gradeClassId: eightA, ...words, timing: 'next_allowed' });
    expect(held).toMatchObject({ noticeState: 'scheduled', gradeClassName: '8A', heldBy: 'good_night', authorId: teacher, sentAt: null });
    expect(Date.parse(held.sendAt ?? '')).toBeGreaterThan(Date.now());
    waiting = held.id;

    await expect(n('principal').schedule({ ...as('principal'), ...words, timing: 'override' })).rejects.toMatchObject({ code: 'OVERRIDE_REASON_REQUIRED' });
    const now = await n('principal').schedule({ ...as('principal'), title: 'Water cut', body: 'No water after noon today.', timing: 'override', overrideReason: 'The water board told us an hour ago' });
    expect(now).toMatchObject({ gradeClassId: null, heldBy: null, overrideReason: 'The water board told us an hour ago' });
    expect(Math.abs(Date.parse(now.sendAt ?? '') - Date.now())).toBeLessThan(60_000);
    urgent = now.id;
    await expect(
      n('principal').schedule({ ...as('principal'), ...words, timing: 'override', overrideReason: 'Another urgent one today' }),
    ).rejects.toMatchObject({ code: 'OVERRIDE_RATE_LIMITED' });
    const log = await pool.query<{ event: string }>('select event from public.school_notice_events where notice_id = $1 order by created_at, event', [urgent]);
    expect(log.rows.map((r) => r.event).sort()).toEqual(['created', 'override', 'scheduled']);
  });

  it('lets staff see what they oversee, readers what was sent, and authors move or call off', async () => {
    expect((await n('teacher').list(bond('teacher'))).items.map((x) => x.id)).toEqual([waiting]);
    expect((await n('principal').list(bond('principal'))).items.map((x) => x.id)).toEqual([urgent, waiting]);
    expect((await n('student').board(bond('student'))).items).toEqual([]);

    // The school's sweep sends what is due.
    await pool.query('select * from public.release_school_notice($1, null, now())', [urgent]);
    const board = await n('student').board(bond('student'));
    expect(board.items.map((x) => [x.id, x.noticeState, x.reached])).toEqual([[urgent, 'sent', 1]]);
    expect((await pool.query('select user_id from public.notifications where reference_id = $1', [urgent])).rows).toEqual([{ user_id: guardian }]);
    await expect(n('principal').cancel({ ...as('principal'), noticeId: urgent })).rejects.toMatchObject({ code: 'NOT_SCHEDULED' });

    await expect(
      n('stranger').reschedule({ ...as('stranger'), noticeId: waiting, title: 'Changed', body: 'Changed by someone else', timing: 'next_allowed' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const moved = await n('teacher').reschedule({ ...as('teacher'), noticeId: waiting, title: 'Sports day moved', body: 'Sports day is now on Monday.', timing: 'next_allowed' });
    expect(moved).toMatchObject({ title: 'Sports day moved', noticeState: 'scheduled' });
    expect((await pool.query('select schedule_version from public.announcements where id = $1', [waiting])).rows[0]).toEqual({ schedule_version: 1 });
    const off = await n('teacher').cancel({ ...as('teacher'), noticeId: waiting });
    expect(off).toMatchObject({ noticeState: 'ended', content: null });
    await expect(n('teacher').cancel({ ...as('teacher'), noticeId: waiting })).rejects.toMatchObject({ code: 'NOT_SCHEDULED' });
  });

  it('closes the ways around the notice rules under RLS', async () => {
    await expect(
      asAccount(teacherSubject, `insert into public.announcements (school_id, author_id, title, content, status, send_at) values ($1, $2, 'All', 'To everyone', 'scheduled', now())`, [school, teacher]),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asAccount(teacherSubject, `insert into public.announcements (school_id, author_id, title, content, audience_scope, grade_class_id, status, send_at, sent_at) values ($1, $2, 'Sent', 'Pretend sent', 'grade_class', $3, 'sent', now(), now())`, [school, teacher, eightA]),
    ).rejects.toThrow(/row-level security/);
    expect((await asAccount(principalSubject, `update public.announcements set content = 'rewritten' where id = $1`, [urgent])).rowCount).toBe(0);
    await expect(
      asAccount(teacherSubject, `insert into public.school_mode_policies (school_id, mode_key, lock, schedule, override_roles, created_by) values ($1, 'rest_day', 'off', '{"weekly":[]}', '{}', $2)`, [school, teacher]),
    ).rejects.toThrow(/permission denied|row-level security/);
    await expect(asAccount(strangerSubject, `select public.log_school_notice_event($1, 'cancelled', '{}')`, [urgent])).rejects.toThrow(/not your notice/);
    await expect(asAccount(teacherSubject, `select public.set_school_timezone($1, 'UTC')`, [school])).rejects.toThrow(/only the principal/);
    // A student sees no notice still waiting.
    const fresh = await n('principal').schedule({ ...as('principal'), gradeClassId: eightA, title: 'Later', body: 'A notice for later.', timing: 'next_allowed' });
    expect((await asAccount(studentSubject, 'select id from public.announcements where id = $1', [fresh.id])).rows).toEqual([]);
  });
});

describe(`notify on PostgreSQL ${['list', 'unreadCount', 'markRead', 'markAllRead'].map((verb) => capabilityTag(`notify.${verb}`)).join(' ')}`, () => {
  const ids = { grade: randomUUID(), post: randomUUID(), notice: randomUUID(), theirs: randomUUID() };

  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    // The live table, grants and policies (14 Dec schema dump; Supabase grants tables to authenticated).
    await pool.query(`
      create table public.notifications (id uuid primary key default gen_random_uuid(), user_id uuid not null,
        type text not null, title text not null, body text not null, metadata jsonb default '{}'::jsonb,
        read_at timestamptz, created_at timestamptz not null default now(), is_read boolean not null default false,
        reference_id uuid, reference_type text, idempotency_key text unique);
      alter table public.notifications enable row level security;
      grant select, insert, update, delete on public.notifications to authenticated;
      create policy "Users can update own notifications" on public.notifications for update to authenticated
        using ((get_my_id() = user_id));
      create policy "Users can view own notifications" on public.notifications for select to authenticated
        using ((get_my_id() = user_id));
    `);
    await pool.query(
      `insert into public.notifications (id, user_id, type, title, body, created_at, is_read) values
        ($1, $5, 'grade', 'New mark', 'Your essay was marked', now() - interval '3 hours', false),
        ($2, $5, 'group_post', 'New post', 'Chess club posted', now() - interval '2 hours', true),
        ($3, $5, 'school_notice', 'Sports day', 'Sports day is on Friday', now() - interval '1 hour', false),
        ($4, $6, 'grade', 'Not yours', 'Someone else', now(), false)`,
      [ids.grade, ids.post, ids.notice, ids.theirs, student, teacher],
    );
    const sql = await readFile(new URL('20270102010000_notify_read_marks.sql', migrations), 'utf8');
    await pool.query(sql);
    // Safe to apply repeatedly.
    await pool.query(sql);
  });
  afterAll(async () => {
    await pool.query('drop table if exists public.notifications');
  });

  const n = (who: Who) => client(who).notify;

  /** Runs SQL as one account under RLS, as the app's own session would. */
  async function asAccount(subject: string, sql: string, values: unknown[]) {
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: subject, role: 'authenticated' })]);
      await db.query('set local role authenticated');
      return await db.query(sql, values);
    } finally {
      await db.query('rollback');
      db.release();
    }
  }

  it("shows a person only their own notifications, and lets them mark them read", async () => {
    expect(await n('student').unreadCount({})).toEqual({ count: 2 });
    const first = await n('student').list({ limit: 2 });
    expect(first.items.map((x) => [x.id, x.kind, x.readAt === null])).toEqual([
      [ids.notice, 'school_notice', true],
      [ids.post, 'group_post', false],
    ]);
    expect((await n('student').list({ cursor: first.nextCursor ?? undefined })).items.map((x) => x.id)).toEqual([ids.grade]);
    expect((await n('student').list({ unreadOnly: true })).items.map((x) => x.id)).toEqual([ids.notice, ids.grade]);

    const read = await n('student').markRead({ notificationId: ids.notice });
    expect(read).toMatchObject({ id: ids.notice, recipientId: student, title: 'Sports day', content: 'Sports day is on Friday' });
    expect(read.readAt).not.toBeNull();
    // Again changes nothing.
    expect((await n('student').markRead({ notificationId: ids.notice })).readAt).toBe(read.readAt);
    // Someone else's reads as not there.
    await expect(n('student').markRead({ notificationId: ids.theirs })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await n('student').markAllRead({})).toEqual({ count: 0 });
    expect(await n('teacher').unreadCount({})).toEqual({ count: 1 });
    expect((await n('teacher').list({})).items.map((x) => x.id)).toEqual([ids.theirs]);
  });

  it('closes the live way to rewrite a notification, and lets no one write or delete one', async () => {
    await expect(
      asAccount(studentSubject, `update public.notifications set body = 'Your essay got full marks' where id = $1`, [ids.grade]),
    ).rejects.toThrow(/permission denied/);
    await expect(asAccount(studentSubject, 'update public.notifications set user_id = $2 where id = $1', [ids.grade, teacher])).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      asAccount(studentSubject, `insert into public.notifications (user_id, type, title, body) values ($1, 'grade', 'Fake', 'Fake')`, [student]),
    ).rejects.toThrow(/permission denied/);
    await expect(asAccount(studentSubject, 'delete from public.notifications where id = $1', [ids.grade])).rejects.toThrow(/permission denied/);
    expect((await asAccount(studentSubject, 'update public.notifications set is_read = false where id = $1', [ids.theirs])).rowCount).toBe(0);
  });
});

/** The live collections tables, grants and policies (14 Dec schema dump), for the library blocks. */
const LIVE_COLLECTIONS_SQL = `
      create table public.collections (id uuid primary key default gen_random_uuid(), creator_id uuid, name text not null,
        is_public boolean default false, created_at timestamptz not null default now(), description text, icon_emoji text,
        metadata jsonb default '{}'::jsonb, updated_at timestamptz not null default now(), verified boolean default false,
        type text default 'subject', subject text, subjects text[] not null default '{}', grades integer[] not null default '{}',
        resource_ids uuid[] not null default '{}', sequence_order integer[] not null default '{}',
        visibility text not null default 'public', is_official boolean not null default false, forks integer not null default 0,
        used_by_count integer not null default 0, endorsements integer not null default 0, estimated_duration text,
        school_id uuid, original_collection_id uuid references public.collections(id) on delete set null,
        thumbnail_url text, topics text[] not null default '{}',
        constraint collections_visibility_check check (visibility = any (array['private','class','grade','school','public'])));
      alter table public.collections enable row level security;
      grant select, insert, update, delete on public.collections to authenticated;
      create policy "Public collections are viewable by everyone" on public.collections for select to anon, authenticated
        using (((is_public = true) or (verified = true)));
      create policy "Users can manage their own collections" on public.collections for all to authenticated
        using ((get_my_id() = creator_id));
      create table public.collection_nodes (id uuid primary key default gen_random_uuid(), collection_id uuid references public.collections(id) on delete cascade,
        node_id uuid references public.nodes(id), added_at timestamptz default now(), position integer not null default 0, added_by uuid,
        constraint collection_nodes_collection_id_node_id_key unique (collection_id, node_id));
      alter table public.collection_nodes enable row level security;
      grant select, insert, update, delete on public.collection_nodes to authenticated;
      create policy "collection_nodes_owner_delete" on public.collection_nodes for delete to authenticated using ((exists (select 1
        from collections c where ((c.id = collection_nodes.collection_id) and (c.creator_id = get_my_id())))));
      create policy "collection_nodes_owner_insert" on public.collection_nodes for insert to authenticated with check ((exists (select 1
        from collections c where ((c.id = collection_nodes.collection_id) and (c.creator_id = get_my_id())))));
      create policy "collection_nodes_select_visible_collection" on public.collection_nodes for select to authenticated using ((exists (select 1
        from collections c where ((c.id = collection_nodes.collection_id) and ((c.visibility = any (array['public'::text, 'school'::text, 'shared'::text]))
          or (c.creator_id = get_my_id()))))));
`;

describe(`library.collections writes on PostgreSQL ${['make', 'update', 'add', 'remove', 'withdraw'].map((verb) => capabilityTag(`library.collections.${verb}`)).join(' ')}`, () => {
  const res = { a: randomUUID(), b: randomUUID(), c: randomUUID(), hidden: randomUUID() };
  const theirs = randomUUID();

  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    // The live tables, grants and policies (14 Dec schema dump; Supabase grants tables to authenticated).
    await pool.query(`
      create table public.nodes (id uuid primary key, creator_id uuid, title text not null,
        visibility text not null default 'public', verified boolean default false, description text, type text not null default 'article',
        format text not null default 'text', url text, thumbnail_url text, subjects text[] default '{}', topics text[] default '{}',
        grades integer[] default '{}', creator_name text, views integer default 0, uses_count integer default 0,
        endorsements integer default 0, bookmarks integer default 0);
      alter table public.nodes enable row level security;
      grant select, insert, update, delete on public.nodes to authenticated;
      create policy "Public library nodes are viewable by everyone" on public.nodes for select to anon, authenticated
        using (((visibility = 'public'::text) or (verified = true)));
      create policy "nodes_creator_read_own" on public.nodes for select to authenticated using ((creator_id = get_my_id()));
      ${LIVE_COLLECTIONS_SQL}
    `);
    await pool.query(
      `insert into public.nodes (id, creator_id, title, visibility) values
        ($1, $5, 'Photosynthesis', 'public'), ($2, $5, 'Cell division', 'public'), ($3, $5, 'Osmosis', 'public'),
        ($4, $6, 'Draft notes', 'private')`,
      [res.a, res.b, res.c, res.hidden, teacher, stranger],
    );
    await pool.query(`insert into public.collections (id, creator_id, name, visibility, is_public) values ($1, $2, 'Stranger''s pack', 'private', false)`, [
      theirs,
      stranger,
    ]);
    const sql = await readFile(new URL('20270102030000_library_collection_writes.sql', migrations), 'utf8');
    await pool.query(sql);
    // Safe to apply repeatedly.
    await pool.query(sql);
  });
  afterAll(async () => {
    await pool.query('drop table if exists public.collection_nodes, public.collections, public.nodes');
    await pool.query('drop function if exists public.collection_withdrawn_guard()');
  });

  const lc = (who: Who) => client(who).library.collections;

  /** Runs SQL as one account under RLS, as the app's own session would. */
  async function asAccount(subject: string, sql: string, values: unknown[]) {
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: subject, role: 'authenticated' })]);
      await db.query('set local role authenticated');
      return await db.query(sql, values);
    } finally {
      await db.query('rollback');
      db.release();
    }
  }

  it('lets a maker make, change, fill, reorder and withdraw their own collection', async () => {
    const made = await lc('teacher').make({ name: 'Biology unit 1', subjects: ['biology'], grades: [10], resourceIds: [res.a, res.b, res.a] });
    expect(made).toMatchObject({ name: 'Biology unit 1', authorId: teacher, state: 'published', visibility: 'private', resourceIds: [res.a, res.b] });
    // Someone else's private resource reads as not there.
    await expect(lc('teacher').make({ name: 'Peek', resourceIds: [res.hidden] })).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const shared = await lc('teacher').update({ collectionId: made.id, visibility: 'public', description: 'Plants and cells' });
    expect(shared).toMatchObject({ visibility: 'public', description: 'Plants and cells', name: 'Biology unit 1' });
    expect((await lc('teacher').update({ collectionId: made.id, description: null })).description).toBeNull();

    expect((await lc('teacher').add({ collectionId: made.id, resourceId: res.c, position: 0 })).resourceIds).toEqual([res.c, res.a, res.b]);
    // Adding one already there moves it.
    expect((await lc('teacher').add({ collectionId: made.id, resourceId: res.c })).resourceIds).toEqual([res.a, res.b, res.c]);
    expect((await lc('teacher').remove({ collectionId: made.id, resourceId: res.a })).resourceIds).toEqual([res.b, res.c]);
    expect((await lc('teacher').remove({ collectionId: made.id, resourceId: res.a })).resourceIds).toEqual([res.b, res.c]);
    const stored = await pool.query('select resource_ids::text[] as ids from public.collections where id = $1', [made.id]);
    expect(stored.rows[0].ids).toEqual([res.b, res.c]);

    // Shared, others see it through the existing reads.
    expect((await client('student').library.collections.get({ id: made.id })).resources.map((r) => r.id)).toEqual([res.b, res.c]);

    // Someone else's reads as not there, whatever they try.
    await expect(lc('student').update({ collectionId: made.id, name: 'Mine now' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(lc('student').add({ collectionId: made.id, resourceId: res.a })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(lc('teacher').withdraw({ collectionId: theirs })).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const ended = await lc('teacher').withdraw({ collectionId: made.id });
    expect(ended).toMatchObject({ state: 'ended', resourceIds: [res.b, res.c] });
    await expect(lc('teacher').withdraw({ collectionId: made.id })).rejects.toMatchObject({ code: 'WITHDRAWN' });
    await expect(lc('teacher').add({ collectionId: made.id, resourceId: res.a })).rejects.toMatchObject({ code: 'WITHDRAWN' });
    // Kept, and shown to no one but its maker.
    await expect(client('student').library.collections.get({ id: made.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await pool.query('select count(*)::int as n from public.collections where id = $1', [made.id])).rows[0].n).toBe(1);
  });

  it('closes the live ways to mark your own collection verified or official, set its counts, or delete it', async () => {
    const made = await lc('stranger').make({ name: 'My pack' });
    for (const set of ['verified = true', 'is_official = true', 'forks = 999', 'endorsements = 999', 'creator_id = null']) {
      await expect(asAccount(strangerSubject, `update public.collections set ${set} where id = $1`, [made.id])).rejects.toThrow(/permission denied/);
    }
    await expect(asAccount(strangerSubject, 'delete from public.collections where id = $1', [made.id])).rejects.toThrow(/permission denied/);
    await expect(
      asAccount(strangerSubject, `insert into public.collections (creator_id, name, verified) values ($1, 'Fake', true)`, [stranger]),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asAccount(strangerSubject, `insert into public.collections (creator_id, name) values ($1, 'As someone else')`, [teacher]),
    ).rejects.toThrow(/row-level security/);
    // A withdrawn collection stays as it was, even written to directly.
    await lc('stranger').withdraw({ collectionId: made.id });
    await expect(asAccount(strangerSubject, `update public.collections set name = 'Back' where id = $1`, [made.id])).rejects.toThrow(/withdrawn/);
    // Someone else's membership can't be moved.
    const mine = await lc('teacher').make({ name: 'Order', resourceIds: [res.a] });
    expect(
      (await asAccount(strangerSubject, 'update public.collection_nodes set position = 5 where collection_id = $1', [mine.id])).rowCount,
    ).toBe(0);
  });
});

describe(`library.resources writes on PostgreSQL ${['add', 'update', 'withdraw', 'verify', 'reportBrokenLink', 'search', 'map', 'related'].map((verb) => capabilityTag(`library.resources.${verb}`)).join(' ')}`, () => {
  const staffBond = randomUUID();
  const theirs = randomUUID();

  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    // The live table, grants and policies (14 Dec schema dump; Supabase grants tables to authenticated).
    await pool.query(`
      create table public.nodes (id uuid primary key default gen_random_uuid(), school_id uuid, creator_id uuid, title text not null,
        description text, url text, thumbnail_url text, created_at timestamptz not null default now(), type text not null,
        creator_name text, creator_role text not null, subjects text[] not null default '{}', topics text[] not null default '{}',
        grades integer[] not null default '{}', difficulty text default 'intermediate', language text[] not null default array['si'],
        tags text[] default '{}', verified boolean not null default false, verified_by uuid, curriculum_aligned boolean default false,
        copyright_notice text, views integer not null default 0, uses_count integer not null default 0,
        endorsements integer not null default 0, bookmarks integer not null default 0, link_status text default 'unknown',
        last_checked_at timestamptz, fail_count integer default 0, title_si text, title_ta text, title_en text,
        description_si text, description_ta text, description_en text, is_community boolean not null default false,
        format text not null default 'document', license text, is_ministry_official boolean default false, media jsonb,
        updated_at timestamptz not null default now(), visibility text not null default 'public', file_path text);
      alter table public.nodes enable row level security;
      grant select, insert, update, delete on public.nodes to authenticated;
      create policy "Public library nodes are viewable by everyone" on public.nodes for select to anon, authenticated
        using (((visibility = 'public'::text) or (verified = true)));
      create policy "nodes_community_insert" on public.nodes for insert to authenticated with check ((creator_id = get_my_id()));
      create policy "nodes_creator_read_own" on public.nodes for select to authenticated using ((creator_id = get_my_id()));
      create table public.edges (id uuid primary key default gen_random_uuid(), from_node_id uuid, to_node_id uuid,
        relationship text not null default 'related', weight double precision default 1.0);
      alter table public.edges enable row level security;
      grant select, insert, update, delete on public.edges to authenticated;
      create policy "Public edges are viewable by everyone" on public.edges for select to anon, authenticated using (true);
      ${LIVE_COLLECTIONS_SQL}
    `);
    await pool.query(
      `insert into public.nodes (id, creator_id, creator_role, title, type, visibility) values ($1, $2, 'member', 'Stranger''s photosynthesis notes', 'document', 'private')`,
      [theirs, stranger],
    );
    // The principal is platform staff for this block.
    await pool.query(
      `insert into public.bonds (id, user_id, entity_id, entity_type, capacity, status, valid_from) values ($1, $2, 'GLOBAL', 'PLATFORM', 'admin', 'active', now())`,
      [staffBond, principal],
    );
    await pool.query(await readFile(new URL('20270102030000_library_collection_writes.sql', migrations), 'utf8'));
    const sql = await readFile(new URL('20270102040000_library_resource_writes.sql', migrations), 'utf8');
    await pool.query(sql);
    // Safe to apply repeatedly.
    await pool.query(sql);
  });
  afterAll(async () => {
    await pool.query('delete from public.bonds where id = $1', [staffBond]);
    await pool.query('drop table if exists public.edges, public.collection_nodes, public.collections, public.nodes');
    await pool.query('drop function if exists public.collection_withdrawn_guard()');
    await pool.query(
      'drop function if exists public.verify_library_resource(uuid), public.mark_library_link_broken(uuid), public.library_resource_withdrawn_guard(), public.is_platform_admin()',
    );
  });

  const lr = (who: Who) => client(who).library.resources;

  /** Runs SQL as one account under RLS, as the app's own session would. */
  async function asAccount(subject: string, sql: string, values: unknown[]) {
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: subject, role: 'authenticated' })]);
      await db.query('set local role authenticated');
      return await db.query(sql, values);
    } finally {
      await db.query('rollback');
      db.release();
    }
  }

  it('lets a person add, change and withdraw their own resource, and finds what they may see', async () => {
    const added = await lr('teacher').add({
      title: 'Photosynthesis explained',
      description: 'How plants make food from light',
      kind: 'video',
      format: 'video',
      url: 'https://example.org/photosynthesis',
      subjects: ['biology'],
      grades: [10],
      languages: ['si', 'en'],
    });
    expect(added).toMatchObject({ authorId: teacher, state: 'published', visibility: 'public', verified: false, languages: ['si', 'en'], linkStatus: 'unknown' });
    await expect(lr('teacher').add({ title: 'Bad', kind: 'link', format: 'web', url: 'javascript:alert(1)' })).rejects.toMatchObject({ code: 'BAD_LINK' });

    const changed = await lr('teacher').update({ resourceId: added.id, title: 'Photosynthesis, explained', description: null, url: null });
    expect(changed).toMatchObject({ title: 'Photosynthesis, explained', description: null, url: null, kind: 'video' });

    // Search finds what the caller may see, and not someone else's private notes.
    expect((await lr('student').search({ query: 'photosynthesis' })).items.map((r) => r.id)).toEqual([added.id]);
    expect((await lr('stranger').search({ query: 'photosynthesis' })).items.map((r) => r.id).sort()).toEqual([added.id, theirs].sort());
    expect((await lr('student').search({ query: 'photosynthesis', kind: 'document' })).items).toEqual([]);
    expect((await lr('student').search({ query: '100%' })).items).toEqual([]);

    // Someone else's reads as not there.
    await expect(lr('student').update({ resourceId: added.id, title: 'Mine now' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(lr('teacher').withdraw({ resourceId: theirs })).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const ended = await lr('teacher').withdraw({ resourceId: added.id });
    expect(ended.state).toBe('ended');
    await expect(lr('teacher').withdraw({ resourceId: added.id })).rejects.toMatchObject({ code: 'WITHDRAWN' });
    await expect(lr('teacher').update({ resourceId: added.id, title: 'Back' })).rejects.toMatchObject({ code: 'WITHDRAWN' });
    // Kept, and shown to no one but its maker.
    expect((await lr('student').search({ query: 'photosynthesis' })).items).toEqual([]);
    await expect(client('student').library.resources.get({ id: added.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('lets only platform staff verify a resource or mark its link broken', async () => {
    const added = await lr('teacher').add({ title: 'Cell division', kind: 'document', format: 'pdf' });
    await expect(lr('teacher').verify({ resourceId: added.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(lr('teacher').reportBrokenLink({ resourceId: added.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await lr('principal').verify({ resourceId: added.id })).toMatchObject({ verified: true });
    expect(await lr('principal').reportBrokenLink({ resourceId: added.id })).toMatchObject({ linkStatus: 'broken' });
    expect((await pool.query('select verified_by::text as by, fail_count from public.nodes where id = $1', [added.id])).rows[0]).toEqual({
      by: principal,
      fail_count: 1,
    });
    await expect(lr('principal').verify({ resourceId: randomUUID() })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('closes the live ways to add a resource already verified, set its counts, or delete it', async () => {
    const added = await lr('stranger').add({ title: 'My resource', kind: 'document', format: 'text' });
    for (const set of ['verified = true', 'is_ministry_official = true', 'views = 999', 'fail_count = 0', 'creator_id = null']) {
      await expect(asAccount(strangerSubject, `update public.nodes set ${set} where id = $1`, [added.id])).rejects.toThrow(/permission denied/);
    }
    await expect(asAccount(strangerSubject, 'delete from public.nodes where id = $1', [added.id])).rejects.toThrow(/permission denied/);
    await expect(
      asAccount(strangerSubject, `insert into public.nodes (creator_id, creator_role, title, type, verified) values ($1, 'member', 'Fake', 'document', true)`, [stranger]),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asAccount(strangerSubject, `insert into public.nodes (creator_id, creator_role, title, type, endorsements) values ($1, 'member', 'Fake', 'document', 50)`, [stranger]),
    ).rejects.toThrow(/row-level security/);
    await expect(asAccount(strangerSubject, 'select public.verify_library_resource($1)', [added.id])).rejects.toThrow(/platform staff/);
    // A withdrawn resource stays as it was, even written to directly.
    await lr('stranger').withdraw({ resourceId: added.id });
    await expect(asAccount(strangerSubject, `update public.nodes set title = 'Back' where id = $1`, [added.id])).rejects.toThrow(/withdrawn/);
  });

  it('draws the library map from shared resources, their topics, links and official paths, and finds related ones', async () => {
    const a = await lr('teacher').add({ title: 'Light and leaves', kind: 'video', format: 'video', subjects: ['science'], topics: ['plants', 'light'] });
    const b = await lr('teacher').add({ title: 'Leaf structure', kind: 'document', format: 'pdf', subjects: ['science'], topics: ['plants'] });
    const hidden = await lr('teacher').add({ title: 'My own plants draft', kind: 'document', format: 'text', subjects: ['science'], topics: ['plants'], visibility: 'private' });
    const gone = await lr('teacher').add({ title: 'Old plants sheet', kind: 'document', format: 'pdf', subjects: ['science'], topics: ['plants'] });
    await lr('teacher').withdraw({ resourceId: gone.id });
    await pool.query(`insert into public.edges (from_node_id, to_node_id, relationship, weight) values ($1, $2, 'prerequisite', 3), ($1, $3, 'related', 1)`, [
      b.id,
      a.id,
      hidden.id,
    ]);
    await pool.query(
      `insert into public.collections (id, creator_id, name, visibility, is_official) values ($1, $2, 'Official plants path', 'public', true)`,
      [randomUUID(), principal],
    );
    const path = (await pool.query(`select id from public.collections where name = 'Official plants path'`)).rows[0].id;
    await pool.query(`insert into public.collection_nodes (collection_id, node_id, position) values ($1, $2, 0), ($1, $3, 1)`, [path, a.id, b.id]);

    const map = await lr('student').map({ subject: 'science' });
    expect(map.points.filter((p) => p.kind === 'resource').map((p) => p.id).sort()).toEqual([a.id, b.id].sort());
    expect(map.points.filter((p) => p.kind === 'topic').map((p) => p.id).sort()).toEqual(['topic:light', 'topic:plants']);
    expect(map.lines).toContainEqual({ source: b.id, target: a.id, weight: 3, relationship: 'prerequisite' });
    expect(map.lines).toContainEqual({ source: a.id, target: b.id, weight: 2, relationship: 'path' });
    // A private or withdrawn resource is never on the map, nor any line to it.
    expect(map.lines.some((l) => l.target === hidden.id || l.source === gone.id || l.target === gone.id)).toBe(false);

    expect((await lr('student').related({ resourceId: a.id })).items.map((r) => r.id)).toEqual([b.id]);
    await expect(lr('student').related({ resourceId: hidden.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe(`knowledge maps on PostgreSQL ${['maps', 'openMap', 'saveMap', 'shareMap', 'stopSharingMap'].map((verb) => capabilityTag(`library.collections.${verb}`)).join(' ')}`, () => {
  const oldMap = randomUUID();

  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    // The live table, grants and policies (14 Dec schema dump; Supabase grants tables to anon and authenticated).
    await pool.query(`
      create table public.mapping_topologies (id uuid primary key default gen_random_uuid(), owner_id uuid references public.users(id) on delete cascade,
        name text not null, description text, nodes jsonb not null default '[]', links jsonb not null default '[]',
        supported_perspectives text[] default '{}', context jsonb default '{}', is_public boolean default false,
        share_token text unique default encode(sha256(gen_random_uuid()::text::bytea), 'hex'),
        created_at timestamptz default now(), updated_at timestamptz default now(), share_token_expires_at timestamptz);
      alter table public.mapping_topologies enable row level security;
      grant select, insert, update, delete on public.mapping_topologies to anon, authenticated;
      create policy "Owners can manage their own topologies" on public.mapping_topologies for all
        using ((get_my_id() = owner_id)) with check ((get_my_id() = owner_id));
      create policy "Public can view public or shared topologies" on public.mapping_topologies for select
        using (((is_public = true) or ((share_token is not null) and ((share_token_expires_at is null) or (share_token_expires_at > now())))));
    `);
    // Drawn before the fix: it got a token by default that never expires.
    await pool.query(`insert into public.mapping_topologies (id, owner_id, name) values ($1, $2, 'Stranger''s private map')`, [oldMap, stranger]);
    // Live, anyone can read it.
    expect(
      (await asAccount(studentSubject, 'select count(*)::int as n from public.mapping_topologies where id = $1', [oldMap])).rows[0].n,
    ).toBe(1);
    const sql = await readFile(new URL('20270102050000_library_knowledge_maps.sql', migrations), 'utf8');
    await pool.query(sql);
    // Safe to apply repeatedly.
    await pool.query(sql);
  });
  afterAll(async () => {
    await pool.query('drop table if exists public.mapping_topologies');
    await pool.query('drop function if exists public.open_shared_map(text)');
  });

  const lc = (who: Who) => client(who).library.collections;

  /** Runs SQL as one account under RLS, as the app's own session would. */
  async function asAccount(subject: string, sql: string, values: unknown[]) {
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: subject, role: 'authenticated' })]);
      await db.query('set local role authenticated');
      return await db.query(sql, values);
    } finally {
      await db.query('rollback');
      db.release();
    }
  }

  it('keeps a map its maker’s alone until they make it public or share a link, and the link stops', async () => {
    const id = randomUUID();
    const points = [{ id: 'a', label: 'Photosynthesis', x: 10, y: 20 }, { id: 'b', label: 'Light' }];
    const lines = [{ source: 'a', target: 'b', relationship: 'needs' }];
    await expect(lc('student').saveMap({ mapId: id, title: 'Plants' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    const made = await lc('student').saveMap({ mapId: id, title: 'Plants', points, lines, perspectives: ['network'] });
    expect(made).toMatchObject({ id, authorId: student, title: 'Plants', points, lines, isPublic: false, mine: true, shareToken: null });
    // Saving again changes it; unnamed parts stay.
    expect(await lc('student').saveMap({ mapId: id, description: 'For the test' })).toMatchObject({ description: 'For the test', points });
    expect((await lc('student').maps({})).items.map((m) => m.id)).toEqual([id]);

    // Private: someone else can't open it, change it, or take its id.
    await expect(lc('teacher').openMap({ mapId: id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(lc('teacher').saveMap({ mapId: id, title: 'Mine', points: [], lines: [] })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(lc('teacher').shareMap({ mapId: id })).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const link = await lc('student').shareMap({ mapId: id, days: 3 });
    expect(link.token).toMatch(/^[0-9a-f]{32}$/);
    const opened = await lc('teacher').openMap({ shareToken: link.token });
    expect(opened).toMatchObject({ id, title: 'Plants', mine: false, shareToken: null, sharedUntil: null });
    expect((await lc('student').openMap({ mapId: id })).shareToken).toBe(link.token);
    // Through the link, still not by id, and the token shows nowhere in the table for others.
    await expect(lc('teacher').openMap({ mapId: id })).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const again = await lc('student').shareMap({ mapId: id });
    await expect(lc('teacher').openMap({ shareToken: link.token })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await lc('student').stopSharingMap({ mapId: id });
    await expect(lc('teacher').openMap({ shareToken: again.token })).rejects.toMatchObject({ code: 'NOT_FOUND' });

    await lc('student').saveMap({ mapId: id, isPublic: true });
    expect(await lc('teacher').openMap({ mapId: id })).toMatchObject({ isPublic: true, mine: false });
  });

  it('closes the live way everyone read every map, and links that never stop', async () => {
    expect(
      (await asAccount(studentSubject, 'select count(*)::int as n from public.mapping_topologies where id = $1', [oldMap])).rows[0].n,
    ).toBe(0);
    expect((await pool.query('select share_token from public.mapping_topologies where id = $1', [oldMap])).rows[0].share_token).toBeNull();
    const expired = 'a'.repeat(32);
    await pool.query(`update public.mapping_topologies set share_token = $2, share_token_expires_at = now() - interval '1 day' where id = $1`, [
      oldMap,
      expired,
    ]);
    await expect(lc('teacher').openMap({ shareToken: expired })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      asAccount(studentSubject, `insert into public.mapping_topologies (owner_id, name) values ($1, 'As someone else')`, [stranger]),
    ).rejects.toThrow(/row-level security/);
  });
});

describe(`journey.profile on PostgreSQL ${['me', 'card', 'update', 'links', 'setLink', 'removeLink'].map((verb) => capabilityTag(`journey.profile.${verb}`)).join(' ')}`, () => {
  const elsewhere = randomUUID();
  const elsewhereBond = randomUUID();

  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    // The live columns, table, grants and policies (14 Dec schema dump; Supabase grants tables to authenticated).
    await pool.query(`
      alter table public.users add column if not exists email text, add column if not exists full_name text not null default 'Sanctuary User',
        add column if not exists avatar_url text, add column if not exists created_at timestamptz not null default now(),
        add column if not exists updated_at timestamptz not null default now(), add column if not exists bio text,
        add column if not exists public_profile boolean default true, add column if not exists username text unique,
        add column if not exists escrowed_recovery_key text, add column if not exists deleted_by uuid,
        add column if not exists deletion_reason text, add column if not exists index_number text,
        add column if not exists nic_number text, add column if not exists experience_years integer,
        add column if not exists subjects_taught text[] not null default '{}', add column if not exists qualifications text[] not null default '{}',
        add column if not exists school_id uuid, add column if not exists tenant_kind text,
        add column if not exists citizenship text not null default 'THIRD_CLASS', add column if not exists pricing_tier text not null default 'FREE',
        add column if not exists phone text, add column if not exists profile_completed boolean default false,
        add column if not exists metadata jsonb, add column if not exists display_name text, add column if not exists first_name text,
        add column if not exists last_name text, add column if not exists capacity text, add column if not exists is_thuthimal boolean default false,
        add column if not exists thuthimal_gifter text, add column if not exists thuthimal_gifted_at timestamptz,
        add column if not exists capacity_label text;
      -- The foundation keeps users without row security (its get_my_id reads the table as the caller), so
      -- the live update policies can't be replayed here; the guard below holds whichever policy lets a write through.
      grant select, update on public.users to authenticated;
      create table public.user_social_links (id uuid primary key default gen_random_uuid(), user_id uuid not null references public.users(id) on delete cascade,
        platform text not null, url text not null, is_public boolean not null default true, privacy_level text not null default 'public',
        order_index integer not null default 0, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
      alter table public.user_social_links enable row level security;
      grant select, insert, update, delete on public.user_social_links to authenticated;
      create policy "Anyone can view public social links" on public.user_social_links for select to authenticated
        using (((is_public = true) or (user_id = get_my_id())));
      create policy "Users can manage their own social links" on public.user_social_links for all to authenticated
        using ((user_id = get_my_id())) with check ((user_id = get_my_id()));
    `);
    // Someone at another school, with a public link.
    await pool.query(`insert into public.users (id, display_name, public_profile) values ($1, 'Other school teacher', true)`, [elsewhere]);
    await pool.query(
      `insert into public.bonds (id, user_id, entity_id, entity_type, capacity, status, valid_from) values ($1, $2, $3, 'SCHOOL', 'teacher', 'active', now())`,
      [elsewhereBond, elsewhere, randomUUID()],
    );
    await pool.query(`insert into public.user_social_links (user_id, platform, url) values ($1, 'website', 'https://example.org/elsewhere')`, [elsewhere]);
    // Live, any account reads that link, and sets its own plan.
    expect((await asAccount(studentSubject, 'select count(*)::int as n from public.user_social_links where user_id = $1', [elsewhere])).rows[0].n).toBe(1);
    expect((await asAccount(studentSubject, `update public.users set pricing_tier = 'PRO' where id = $1`, [student])).rowCount).toBe(1);
    const sql = await readFile(new URL('20270102060000_journey_profile.sql', migrations), 'utf8');
    await pool.query(sql);
    // Safe to apply repeatedly.
    await pool.query(sql);
  });
  afterAll(async () => {
    await pool.query('drop table if exists public.user_social_links');
    await pool.query('drop trigger if exists users_protected_columns_guard on public.users');
    await pool.query(
      'drop function if exists public.profile_card_links(uuid), public.profile_card(uuid), public.may_see_profile(uuid), public.users_protected_columns_guard()',
    );
    await pool.query('delete from public.bonds where id = $1', [elsewhereBond]);
  });

  const jp = (who: Who) => client(who).journey.profile;

  /** Runs SQL as one account under RLS, as the app's own session would. */
  async function asAccount(subject: string, sql: string, values: unknown[]) {
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: subject, role: 'authenticated' })]);
      await db.query('set local role authenticated');
      return await db.query(sql, values);
    } finally {
      await db.query('rollback');
      db.release();
    }
  }

  it('lets a person keep their own profile and links, and shows others only their card', async () => {
    const mine = await jp('teacher').update({
      displayName: 'Ms Perera',
      username: 'msperera',
      bio: 'Maths and music',
      subjectsTaught: ['maths'],
      phone: '+94 77 000 0000',
      nicNumber: '900000000V',
    });
    expect(mine).toMatchObject({ id: teacher, displayName: 'Ms Perera', fullName: 'Ms Perera', username: 'msperera', phone: '+94 77 000 0000', state: 'active' });
    expect((await jp('teacher').me({})).nicNumber).toBe('900000000V');
    await expect(jp('student').update({ username: 'msperera' })).rejects.toMatchObject({ code: 'USERNAME_TAKEN' });
    await expect(jp('teacher').update({ avatarUrl: 'javascript:alert(1)' })).rejects.toMatchObject({ code: 'BAD_LINK' });

    const site = await jp('teacher').setLink({ platform: 'Website', url: 'https://example.org/perera' });
    expect(site).toMatchObject({ ownerId: teacher, platform: 'website', isPublic: true, position: 0 });
    const hidden = await jp('teacher').setLink({ platform: 'phone-book', url: 'https://example.org/private', isPublic: false });
    // One per platform: setting it again changes it.
    const moved = await jp('teacher').setLink({ platform: 'website', url: 'https://example.org/perera-new' });
    expect(moved.id).toBe(site.id);
    expect((await jp('teacher').links({})).items.map((l) => l.linkUrl)).toEqual(['https://example.org/perera-new', 'https://example.org/private']);

    // A student at the same school sees the card: no phone or NIC, and only shown links.
    const card = await jp('student').card({ personId: teacher });
    expect(card).toMatchObject({ displayName: 'Ms Perera', username: 'msperera', subjectsTaught: ['maths'] });
    expect(card.links.map((l) => l.id)).toEqual([site.id]);
    expect(JSON.stringify(card)).not.toMatch(/900000000V|\+94/);

    // Someone at another school, or who keeps their profile private, reads as not there.
    await expect(jp('student').card({ personId: elsewhere })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await jp('teacher').update({ publicProfile: false });
    await expect(jp('student').card({ personId: teacher })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await jp('teacher').card({ personId: teacher })).links.map((l) => l.id).sort()).toEqual([site.id, hidden.id].sort());
    await jp('teacher').update({ publicProfile: true });

    expect((await jp('teacher').removeLink({ linkId: hidden.id })).items.map((l) => l.id)).toEqual([site.id]);
    await expect(jp('student').removeLink({ linkId: site.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('closes the live ways to set your own school, role, plan or gift, and to read everyone’s links', async () => {
    for (const set of [`pricing_tier = 'INSTITUTIONAL'`, `capacity = 'principal'`, `school_id = gen_random_uuid()`, 'is_thuthimal = true', `citizenship = 'FIRST_CLASS'`, 'deleted_at = now()']) {
      await expect(asAccount(studentSubject, `update public.users set ${set} where id = $1`, [student])).rejects.toThrow(/not the person's to change/);
    }
    // Their own words still change directly, as the settings screen does.
    expect((await asAccount(studentSubject, `update public.users set metadata = '{"settings":{}}' where id = $1`, [student])).rowCount).toBe(1);
    expect((await asAccount(studentSubject, 'select count(*)::int as n from public.user_social_links where user_id = $1', [elsewhere])).rows[0].n).toBe(0);
  });
});

describe(`family.verification on PostgreSQL ${['claim', 'verify', 'end', 'schoolLinks'].map((verb) => capabilityTag(`family.verification.${verb}`)).join(' ')}`, () => {
  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    // The live table, constraints, grants and policies (14 Dec schema dump; Supabase grants tables to
    // authenticated). plan_bridge_viewer_id is live's alias of get_my_id for these policies.
    await pool.query(`
      create or replace function public.plan_bridge_viewer_id() returns uuid language sql stable as 'select public.get_my_id()';
      create table public.student_guardian_relationships (id uuid primary key default gen_random_uuid(),
        student_id uuid not null references public.users(id) on delete cascade,
        guardian_id uuid not null references public.users(id) on delete cascade,
        relationship_type text not null default 'parent', created_at timestamptz not null default now(),
        verification_status text not null default 'pending', verified_by uuid references public.users(id) on delete set null,
        verified_at timestamptz,
        constraint student_guardian_relationships_student_id_guardian_id_key unique (student_id, guardian_id),
        constraint student_guardian_relationships_relationship_type_check check (relationship_type = any (array['parent','legal_guardian','other'])),
        constraint student_guardian_relationships_verification_check check (((verification_status = any (array['pending','verified','revoked']))
          and ((verification_status <> 'verified') or ((verified_by is not null) and (verified_at is not null))))));
      alter table public.student_guardian_relationships enable row level security;
      grant select, insert, update, delete on public.student_guardian_relationships to authenticated;
      create policy "sgr_read_own" on public.student_guardian_relationships for select to authenticated
        using (((guardian_id = plan_bridge_viewer_id()) or (student_id = plan_bridge_viewer_id())));
      create policy "sgr_request_link" on public.student_guardian_relationships for insert to authenticated
        with check (((guardian_id = plan_bridge_viewer_id()) and (verification_status = 'pending'::text) and (verified_by is null) and (verified_at is null)));
      create policy "sgr_withdraw_own" on public.student_guardian_relationships for delete to authenticated
        using ((guardian_id = plan_bridge_viewer_id()));
      create table public.guardian_assessment_permissions (id uuid primary key default gen_random_uuid(),
        relationship_id uuid not null references public.student_guardian_relationships(id) on delete cascade,
        guardian_id uuid not null references public.users(id) on delete cascade,
        student_id uuid not null references public.users(id) on delete cascade,
        permission_key text not null default 'assessment_results', access_level text not null default 'read',
        granted_at timestamptz not null default now(), revoked_at timestamptz,
        constraint guardian_assessment_permissions_relationship_key foreign key (student_id, guardian_id)
          references public.student_guardian_relationships(student_id, guardian_id) on delete cascade);
    `);
    await pool.query(`update public.users set display_name = 'Nimal' where id = $1`, [student]);
    const sql = await readFile(new URL('20270102070000_family_verification.sql', migrations), 'utf8');
    await pool.query(sql);
    // Safe to apply repeatedly.
    await pool.query(sql);
  });
  afterAll(async () => {
    await pool.query('drop table if exists public.guardian_assessment_permissions, public.student_guardian_relationships');
    await pool.query(
      'drop function if exists public.my_family_links(), public.school_guardian_links(text), public.guardian_link_guard(), public.guardian_link_ended(), public.principal_of_student(uuid), public.plan_bridge_viewer_id()',
    );
  });

  const fv = (who: Who) => client(who).family.verification;

  /** Runs SQL as one account under RLS, as the app's own session would. */
  async function asAccount(subject: string, sql: string, values: unknown[]) {
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: subject, role: 'authenticated' })]);
      await db.query('set local role authenticated');
      return await db.query(sql, values);
    } finally {
      await db.query('rollback');
      db.release();
    }
  }

  it('lets a guardian claim a student and the principal confirm, turn down or end it, keeping what happened', async () => {
    await expect(fv('teacher').claim({ studentId: teacher })).rejects.toMatchObject({ code: 'SELF' });
    await expect(fv('teacher').claim({ studentId: randomUUID() })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const claim = await fv('teacher').claim({ studentId: student, relationship: 'parent' });
    expect(claim).toMatchObject({ guardianId: teacher, studentId: student, state: 'pending', relationship: 'parent', verifiedAt: null });
    await expect(fv('teacher').claim({ studentId: student })).rejects.toMatchObject({ code: 'ALREADY_LINKED' });

    // The school sees the claim with names; nobody else does.
    const school = await fv('principal').schoolLinks({ state: 'pending' });
    expect(school.items.map((l) => [l.id, l.studentName])).toEqual([[claim.id, 'Nimal']]);
    expect((await fv('stranger').schoolLinks({})).items).toEqual([]);
    // The guardian can't confirm themselves; a teacher at the school can't either.
    await expect(fv('teacher').verify({ linkId: claim.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(fv('stranger').verify({ linkId: claim.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const confirmed = await fv('principal').verify({ linkId: claim.id });
    expect(confirmed.state).toBe('verified');
    expect(confirmed.verifiedAt).not.toBeNull();
    expect((await client('student').family.access.list()).items.map((l) => [l.guardianId, l.verificationStatus])).toEqual([[teacher, 'verified']]);
    // Each side sees the other's name, and only their own links.
    expect((await client('teacher').family.access.list()).items.map((l) => l.otherName)).toEqual(['Nimal']);
    expect((await client('stranger').family.access.list()).items).toEqual([]);

    await pool.query('insert into public.guardian_assessment_permissions (relationship_id, guardian_id, student_id) values ($1, $2, $3)', [
      claim.id,
      teacher,
      student,
    ]);
    const ended = await fv('teacher').end({ linkId: claim.id });
    // What the link let the guardian read ends with it.
    expect((await pool.query('select revoked_at from public.guardian_assessment_permissions where relationship_id = $1', [claim.id])).rows[0].revoked_at).not.toBeNull();
    expect(ended).toMatchObject({ state: 'ended', verifiedAt: confirmed.verifiedAt });
    await expect(fv('principal').verify({ linkId: claim.id })).rejects.toMatchObject({ code: 'ENDED' });
    // A new claim may follow; the ended one stays.
    const again = await fv('teacher').claim({ studentId: student });
    expect(again.id).not.toBe(claim.id);
    expect((await fv('principal').end({ linkId: again.id })).state).toBe('ended');
    expect((await fv('principal').schoolLinks({ state: 'ended' })).items.map((l) => l.id).sort()).toEqual([claim.id, again.id].sort());

    // The principal never confirms their own claim.
    const own = await fv('principal').claim({ studentId: student, relationship: 'other' });
    await expect(fv('principal').verify({ linkId: own.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('refuses any other change to a link, and keeps it rather than deleting it', async () => {
    const link = (await pool.query(`select id from public.student_guardian_relationships where verification_status = 'pending' limit 1`)).rows[0].id;
    await expect(
      asAccount(principalSubject, `update public.student_guardian_relationships set verification_status = 'verified', verified_by = get_my_id(), verified_at = now() where id = $1`, [link]),
    ).rejects.toThrow(/principal confirms/);
    await expect(asAccount(principalSubject, 'update public.student_guardian_relationships set student_id = $2 where id = $1', [link, teacher])).rejects.toThrow(
      /permission denied/,
    );
    await expect(asAccount(principalSubject, 'delete from public.student_guardian_relationships where id = $1', [link])).rejects.toThrow(/permission denied/);
    await expect(
      asAccount(teacherSubject, `insert into public.student_guardian_relationships (student_id, guardian_id, verification_status, verified_by, verified_at) values ($1, $2, 'verified', $2, now())`, [student, teacher]),
    ).rejects.toThrow(/row-level security/);
  });
});

describe(`wellbeing.journal and wellbeing.practice on PostgreSQL ${[
  ...['write', 'entries', 'noteDecision', 'decisions', 'review', 'burn', 'burned'].map((verb) => `wellbeing.journal.${verb}`),
  'wellbeing.practice.today',
]
  .map((name) => capabilityTag(name))
  .join(' ')}`, () => {
  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    // The live tables, constraints and policies (14 Dec schema dump; Supabase grants tables to authenticated).
    await pool.query(`
      create table public.journal_entries (id uuid primary key default gen_random_uuid(),
        user_id uuid not null references public.users(id) on delete cascade, content text not null,
        created_at timestamptz not null default now());
      alter table public.journal_entries enable row level security;
      create policy "journal_entries_privacy" on public.journal_entries for all to authenticated
        using ((user_id = get_my_id())) with check ((user_id = get_my_id()));
      create table public.decision_journals (id uuid primary key default gen_random_uuid(),
        user_id uuid not null references public.users(id) on delete cascade, decision_text text not null,
        context text, is_reviewed boolean not null default false, idempotency_key text,
        created_at timestamptz not null default now(),
        constraint decision_journals_idempotency_key_key unique (idempotency_key));
      alter table public.decision_journals enable row level security;
      create policy "decision_journals_insert_own" on public.decision_journals for insert to authenticated with check ((user_id = get_my_id()));
      create policy "decision_journals_read_own" on public.decision_journals for select to authenticated using ((user_id = get_my_id()));
      create policy "decision_journals_update_own" on public.decision_journals for update to authenticated
        using ((user_id = get_my_id())) with check ((user_id = get_my_id()));
      create table public.fire_journal (id uuid primary key default gen_random_uuid(),
        user_id uuid not null references public.users(id) on delete cascade, content_preview text,
        is_burned boolean default false, burned_at timestamptz, created_at timestamptz not null default now());
      alter table public.fire_journal enable row level security;
      create policy "fire_journal_privacy" on public.fire_journal for all to authenticated
        using ((user_id = get_my_id())) with check ((user_id = get_my_id()));
      create table public.daily_content (id uuid primary key default gen_random_uuid(), type text not null,
        content text not null, author text, date date not null, active boolean default true,
        created_at timestamptz default now(),
        constraint daily_content_type_check check ((type = any (array['motivation'::text, 'did_you_know'::text]))));
      alter table public.daily_content enable row level security;
      create policy "Anyone can view daily content" on public.daily_content for select to authenticated using (true);
      grant select, insert, update, delete on public.journal_entries, public.decision_journals, public.fire_journal, public.daily_content to authenticated;
    `);
  });
  afterAll(async () => {
    await pool.query('drop table if exists public.journal_entries, public.decision_journals, public.fire_journal, public.daily_content');
  });

  const wj = (who: Who) => client(who).wellbeing.journal;

  it('keeps a journal that only its writer reads, a page at a time', async () => {
    const first = await wj('student').write({ content: 'Today I understood fractions.' });
    expect(first).toMatchObject({ personId: student, content: 'Today I understood fractions.' });
    for (let i = 0; i < 3; i += 1) await wj('student').write({ content: `entry ${i}` });
    const one = await wj('student').entries({ limit: 2 });
    expect(one.items.map((e) => e.content)).toEqual(['entry 2', 'entry 1']);
    const two = await wj('student').entries({ limit: 2, cursor: one.nextCursor ?? undefined });
    expect(two.items.map((e) => e.content)).toEqual(['entry 0', 'Today I understood fractions.']);
    expect(two.nextCursor).toBeNull();
    // Nobody else: not a teacher, not the principal.
    expect((await wj('teacher').entries({})).items).toEqual([]);
    expect((await wj('principal').entries({})).items).toEqual([]);
    await expect(wj('student').entries({ cursor: 'nope' })).rejects.toMatchObject({ code: 'BAD_CURSOR' });
  });

  it('notes decisions once per key, marks them reviewed, and keeps them to their writer', async () => {
    const key = randomUUID();
    const noted = await wj('teacher').noteDecision({ decision: 'Move the test to Friday', context: 'Sports meet', idempotencyKey: key });
    expect(noted).toMatchObject({ content: 'Move the test to Friday', context: 'Sports meet', reviewed: false });
    expect((await wj('teacher').noteDecision({ decision: 'Move the test to Friday', context: 'Sports meet', idempotencyKey: key })).id).toBe(noted.id);
    await expect(wj('teacher').noteDecision({ decision: 'Cancel it', idempotencyKey: key })).rejects.toMatchObject({ code: 'CONFLICT' });
    // Someone else's key is a conflict, never a peek at their decision.
    await expect(wj('student').noteDecision({ decision: 'Move the test to Friday', context: 'Sports meet', idempotencyKey: key })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await expect(wj('student').review({ decisionId: noted.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const looked = await wj('teacher').review({ decisionId: noted.id });
    expect(looked).toMatchObject({ reviewed: true, content: 'Move the test to Friday' });
    await wj('teacher').noteDecision({ decision: 'Start a reading club', idempotencyKey: randomUUID() });
    expect((await wj('teacher').decisions({ reviewed: false })).items.map((d) => d.content)).toEqual(['Start a reading club']);
    expect((await wj('teacher').decisions({})).items).toHaveLength(2);
    expect((await wj('student').decisions({})).items).toEqual([]);
  });

  it('burns without keeping a word', async () => {
    const gone = await wj('student').burn({});
    expect(gone.personId).toBe(student);
    const row = (await pool.query('select content_preview, is_burned, burned_at from public.fire_journal where id = $1', [gone.id])).rows[0];
    expect(row).toMatchObject({ content_preview: null, is_burned: true });
    expect(row.burned_at).not.toBeNull();
    expect((await wj('student').burned({})).items.map((b) => b.id)).toEqual([gone.id]);
    expect((await wj('teacher').burned({})).items).toEqual([]);
  });

  it("gives everyone the day's thoughts", async () => {
    await pool.query(
      `insert into public.daily_content (type, content, author, date) values
         ('motivation', 'Small steps count.', 'A teacher', '2027-01-02'),
         ('did_you_know', 'Sri Lanka has two monsoons.', null, '2027-01-02'),
         ('motivation', 'Hidden one', null, '2027-01-03')`,
    );
    await pool.query(`update public.daily_content set active = false where content = 'Hidden one'`);
    const today = await client('student').wellbeing.practice.today({ date: '2027-01-02' });
    expect(today.motivation).toMatchObject({ kind: 'motivation', content: 'Small steps count.', author: 'A teacher', date: '2027-01-02' });
    expect(today.didYouKnow?.content).toBe('Sri Lanka has two monsoons.');
    expect(await client('teacher').wellbeing.practice.today({ date: '2027-01-03' })).toEqual({ motivation: null, didYouKnow: null });
  });
});

describe('Thuthimal gifts stay closed until they are designed (migration 20270102080000)', () => {
  beforeAll(async () => {
    // The live table, policies and function (14 Dec schema dump; Supabase grants functions to PUBLIC).
    await pool.query(`
      create table public.thuthimal_gifts (id uuid primary key default gen_random_uuid(),
        gift_token uuid not null default gen_random_uuid(), gifter_id uuid not null, gifter_name text not null,
        recipient_role text not null, recipient_id uuid, claimed boolean not null default false,
        claimed_at timestamptz, expires_at timestamptz, created_at timestamptz not null default now(),
        deleted_at timestamptz, gift_message text);
      alter table public.thuthimal_gifts enable row level security;
      grant select, insert, update, delete on public.thuthimal_gifts to authenticated;
      create policy "anyone_reads_unclaimed" on public.thuthimal_gifts for select to authenticated using ((claimed = false));
      create policy "gifter_creates_gift" on public.thuthimal_gifts for insert to authenticated with check ((gifter_id = get_my_id()));
      create policy "gifter_reads_own_gifts" on public.thuthimal_gifts for select to authenticated using ((gifter_id = get_my_id()));
      create function public.claim_thuthimal_gift(p_token uuid, p_recipient uuid) returns jsonb
        language plpgsql security definer set search_path to 'public' as $f$
        begin update thuthimal_gifts set claimed = true, claimed_at = now(), recipient_id = p_recipient where gift_token = p_token;
        return jsonb_build_object('success', true); end; $f$;
    `);
    await pool.query(`insert into public.thuthimal_gifts (gifter_id, gifter_name, recipient_role) values ($1, 'An old student', 'teacher')`, [principal]);
    const sql = await readFile(new URL('20270102080000_thuthimal_gift_holes.sql', migrations), 'utf8');
    await pool.query(sql);
    await pool.query(sql);
  });
  afterAll(async () => {
    await pool.query('drop table if exists public.thuthimal_gifts');
    await pool.query('drop function if exists public.claim_thuthimal_gift(uuid, uuid)');
  });

  async function asAccount(subject: string, sql: string, values: unknown[] = []) {
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: subject, role: 'authenticated' })]);
      await db.query('set local role authenticated');
      return await db.query(sql, values);
    } finally {
      await db.query('rollback');
      db.release();
    }
  }

  it("hides others' unclaimed gift tokens, stops self-made gifts, and closes the old claim", async () => {
    expect((await asAccount(teacherSubject, 'select gift_token from public.thuthimal_gifts')).rows).toEqual([]);
    expect((await asAccount(principalSubject, 'select gifter_name from public.thuthimal_gifts')).rows).toEqual([{ gifter_name: 'An old student' }]);
    await expect(
      asAccount(teacherSubject, `insert into public.thuthimal_gifts (gifter_id, gifter_name, recipient_role) values (get_my_id(), 'Me', 'teacher')`),
    ).rejects.toThrow(/row-level security/);
    await expect(asAccount(teacherSubject, 'select public.claim_thuthimal_gift(gen_random_uuid(), get_my_id())')).rejects.toThrow(/permission denied/);
  });
});

describe(`ops.inventory on PostgreSQL ${[
  'items',
  'addItem',
  'updateItem',
  'retireItem',
  'ask',
  'withdrawRequest',
  'approve',
  'refuse',
  'deliver',
  'myRequests',
  'schoolRequests',
]
  .map((verb) => capabilityTag(`ops.inventory.${verb}`))
  .join(' ')}`, () => {
  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    // The live tables and policies (14 Dec schema dump; Supabase grants tables to authenticated).
    await pool.query(`
      create table public.inventory_items (id uuid primary key default gen_random_uuid(), school_id uuid not null,
        name text not null, category text not null, quantity integer not null default 1, unit text default 'pcs',
        condition text not null default 'good', location text, last_audit_at timestamptz default now(),
        created_at timestamptz not null default now(), local_sync_id uuid unique, is_pending_sync boolean default false,
        valid_from timestamptz default now(), valid_to timestamptz,
        classroom_id uuid references public.classrooms(id) on delete cascade, updated_at timestamptz not null default now());
      alter table public.inventory_items enable row level security;
      create policy "inventory_items_school_manage" on public.inventory_items for all to authenticated
        using ((exists (select 1 from bonds b where b.user_id = get_my_id() and b.entity_type = 'SCHOOL'
          and b.entity_id = (inventory_items.school_id)::text and b.capacity = any (array['principal'::text, 'teacher'::text]))))
        with check ((exists (select 1 from bonds b where b.user_id = get_my_id() and b.entity_type = 'SCHOOL'
          and b.entity_id = (inventory_items.school_id)::text and b.capacity = any (array['principal'::text, 'teacher'::text]))));
      create policy "inventory_items_school_read" on public.inventory_items for select to authenticated
        using ((exists (select 1 from bonds b where b.user_id = get_my_id() and b.entity_type = 'SCHOOL'
          and b.entity_id = (inventory_items.school_id)::text)));
      create table public.inventory_requests (id uuid primary key default gen_random_uuid(), school_id uuid,
        classroom_id uuid references public.classrooms(id) on delete cascade, teacher_id uuid references public.users(id),
        item_name text not null, quantity text not null, reason text, status text default 'pending',
        priority text default 'normal', created_at timestamptz not null default timezone('utc'::text, now()),
        constraint inventory_requests_status_check check ((status = any (array['pending'::text, 'approved'::text, 'delivered'::text, 'rejected'::text]))));
      alter table public.inventory_requests enable row level security;
      create policy "Teachers can manage their own requests" on public.inventory_requests for all to authenticated
        using ((get_my_id() = teacher_id));
      grant select, insert, update, delete on public.inventory_items, public.inventory_requests to authenticated;
    `);
    await pool.query(`update public.users set display_name = 'Mr Perera' where id = $1`, [teacher]);
    const sql = await readFile(new URL('20270102090000_ops_inventory.sql', migrations), 'utf8');
    await pool.query(sql);
    await pool.query(sql);
  });
  afterAll(async () => {
    await pool.query('drop table if exists public.inventory_items, public.inventory_requests');
    await pool.query(
      `drop function if exists public.school_supply_requests(uuid), public.supply_request_guard(),
         public.classroom_in_school(uuid, uuid), public.is_staff_of_school(uuid), public.is_principal_of_school(uuid)`,
    );
  });

  const inv = (who: Who) => client(who).ops.inventory;
  const key = () => randomUUID();

  it('lets staff keep the stock, retire items and keep them, and nobody else', async () => {
    const chalk = await inv('teacher').addItem({ bondId: teacherBond, idempotencyKey: key(), name: 'Chalk', category: 'stationery', quantity: 12, unit: 'boxes', classroomId: classroom });
    expect(chalk).toMatchObject({ title: 'Chalk', quantity: 12, unit: 'boxes', condition: 'good', state: 'published', classroomId: classroom, institutionId: school });
    const desk = await inv('principal').addItem({ bondId: principalBond, idempotencyKey: key(), name: 'Desk', category: 'furniture', quantity: 40 });
    await expect(inv('student').items({ bondId: studentBond })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      inv('teacher').addItem({ bondId: teacherBond, idempotencyKey: key(), name: 'X', category: 'y', quantity: 1, classroomId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'NOT_IN_SCHOOL' });

    const counted = await inv('stranger').updateItem({ bondId: strangerBond, idempotencyKey: key(), itemId: chalk.id, quantity: 9, condition: 'fair' });
    expect(counted).toMatchObject({ quantity: 9, condition: 'fair' });
    expect(counted.countedAt).not.toBeNull();
    const page = await inv('teacher').items({ bondId: teacherBond, limit: 1 });
    expect(page.items.map((i) => i.title)).toEqual(['Chalk']);
    expect((await inv('teacher').items({ bondId: teacherBond, cursor: page.nextCursor ?? undefined })).items.map((i) => i.title)).toEqual(['Desk']);

    const retired = await inv('principal').retireItem({ bondId: principalBond, idempotencyKey: key(), itemId: desk.id });
    expect(retired.state).toBe('ended');
    await expect(inv('principal').updateItem({ bondId: principalBond, idempotencyKey: key(), itemId: desk.id, quantity: 1 })).rejects.toMatchObject({ code: 'ITEM_RETIRED' });
    expect((await inv('teacher').items({ bondId: teacherBond })).items.map((i) => i.title)).toEqual(['Chalk']);
    expect((await inv('teacher').items({ bondId: teacherBond, includeRetired: true })).items).toHaveLength(2);
  });

  it('lets a teacher ask and the principal decide and deliver, keeping every request', async () => {
    const asked = await inv('teacher').ask({ bondId: teacherBond, idempotencyKey: key(), item: 'Chart paper', quantity: 20, reason: 'Science fair', priority: 'high', classroomId: classroom });
    expect(asked).toMatchObject({ state: 'asked', quantity: 20, priority: 'high', askerName: 'Mr Perera', personId: teacher });
    await expect(inv('principal').ask({ bondId: principalBond, idempotencyKey: key(), item: 'x', quantity: 1 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(inv('teacher').approve({ bondId: teacherBond, idempotencyKey: key(), requestId: asked.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(inv('stranger').withdrawRequest({ bondId: strangerBond, idempotencyKey: key(), requestId: asked.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await inv('stranger').myRequests({ bondId: strangerBond })).items).toEqual([]);

    await expect(inv('principal').deliver({ bondId: principalBond, idempotencyKey: key(), requestId: asked.id })).rejects.toMatchObject({ code: 'REQUEST_DECIDED' });
    const approved = await inv('principal').approve({ bondId: principalBond, idempotencyKey: key(), requestId: asked.id });
    expect(approved).toMatchObject({ state: 'approved', reviewedById: principal });
    await expect(inv('teacher').withdrawRequest({ bondId: teacherBond, idempotencyKey: key(), requestId: asked.id })).rejects.toMatchObject({ code: 'REQUEST_DECIDED' });
    expect((await inv('principal').deliver({ bondId: principalBond, idempotencyKey: key(), requestId: asked.id })).state).toBe('delivered');

    const second = await inv('teacher').ask({ bondId: teacherBond, idempotencyKey: key(), item: 'Markers', quantity: 5 });
    expect((await inv('teacher').withdrawRequest({ bondId: teacherBond, idempotencyKey: key(), requestId: second.id })).state).toBe('ended');
    const third = await inv('stranger').ask({ bondId: strangerBond, idempotencyKey: key(), item: 'Globe', quantity: 1 });
    expect((await inv('principal').refuse({ bondId: principalBond, idempotencyKey: key(), requestId: third.id })).state).toBe('ended');

    expect((await inv('principal').schoolRequests({ bondId: principalBond })).items.map((r) => r.title)).toEqual(['Globe', 'Markers', 'Chart paper']);
    expect((await inv('principal').schoolRequests({ bondId: principalBond, state: 'ended' })).items).toHaveLength(2);
    expect((await inv('teacher').myRequests({ bondId: teacherBond, state: 'delivered' })).items.map((r) => r.id)).toEqual([asked.id]);
  });

  it('keeps a teacher from deciding their own request or deleting anything, straight on the data', async () => {
    const mine = (await pool.query(`insert into public.inventory_requests (school_id, teacher_id, item_name, quantity) values ($1, $2, 'Ruler', '3') returning id`, [school, teacher])).rows[0].id;
    const db = await pool.connect();
    const asTeacher = async (sql: string, values: unknown[]) => {
      await db.query('begin');
      try {
        await db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: teacherSubject, role: 'authenticated' })]);
        await db.query('set local role authenticated');
        return await db.query(sql, values);
      } finally {
        await db.query('rollback');
      }
    };
    try {
      await expect(asTeacher(`update public.inventory_requests set status = 'approved', decided_by = get_my_id(), decided_at = now() where id = $1`, [mine])).rejects.toThrow(/decided by the school/);
      await expect(asTeacher('delete from public.inventory_requests where id = $1', [mine])).rejects.toThrow(/permission denied/);
      await expect(asTeacher('delete from public.inventory_items where school_id = $1', [school])).rejects.toThrow(/permission denied/);
    } finally {
      db.release();
    }
  });
});

describe("A principal's governance history stays theirs (migration 20270102100000)", () => {
  beforeAll(async () => {
    await pool.query(`
      create or replace function public.get_my_active_school_id() returns uuid language sql stable as
        'select (select entity_id::uuid from public.bonds where user_id = public.get_my_id() and entity_type = ''SCHOOL'' and status = ''active'' limit 1)';
      create table public.principal_governance_events (id uuid primary key default gen_random_uuid(), school_id uuid not null,
        principal_id uuid not null references public.users(id) on delete cascade, entity_type text not null, entity_id text not null,
        event_type text not null, snapshot jsonb not null, occurred_at timestamptz not null, recorded_at timestamptz not null default now(),
        effective_from timestamptz, effective_to timestamptz, recorded_by uuid);
      alter table public.principal_governance_events enable row level security;
      grant select, insert, update, delete on public.principal_governance_events to authenticated;
      create policy "Principal governance same-school read" on public.principal_governance_events for select to authenticated
        using ((get_my_active_school_id() = school_id));
    `);
    await pool.query(
      `insert into public.principal_governance_events (school_id, principal_id, entity_type, entity_id, event_type, snapshot, occurred_at)
       values ($1, $2, 'principal_observation', 'x', 'create', '{"content":"Mr Perera seemed tired"}', now())`,
      [school, principal],
    );
    const sql = await readFile(new URL('20270102100000_principal_governance_private.sql', migrations), 'utf8');
    await pool.query(sql);
    await pool.query(sql);
  });
  afterAll(async () => {
    await pool.query('drop table if exists public.principal_governance_events');
    await pool.query('drop function if exists public.get_my_active_school_id()');
  });

  async function readAs(subject: string) {
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: subject, role: 'authenticated' })]);
      await db.query('set local role authenticated');
      return (await db.query('select snapshot from public.principal_governance_events')).rows;
    } finally {
      await db.query('rollback');
      db.release();
    }
  }

  it('shows the snapshot to the principal alone, not to a student or teacher at the school', async () => {
    expect(await readAs(principalSubject)).toHaveLength(1);
    expect(await readAs(studentSubject)).toEqual([]);
    expect(await readAs(teacherSubject)).toEqual([]);
  });
});

describe(`ops.events on PostgreSQL ${['calendar', 'plan', 'change', 'cancel', 'list']
  .map((verb) => capabilityTag(`ops.events.${verb}`))
  .join(' ')}`, () => {
  const taught = randomUUID();
  const other = randomUUID();
  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    // The live calendar table and its read policy (14 Dec schema dump), with stand-ins for the
    // live helpers it calls, and the grade classes and teacher assignments it needs.
    await pool.query(`
      alter table public.users add column if not exists school_id uuid;
      grant select (id, school_id) on public.users to authenticated;
      create table public.grade_classes (id uuid primary key, school_id uuid not null, name text not null);
      create table public.grade_class_teacher_assignments (id uuid primary key default gen_random_uuid(),
        grade_class_id uuid not null references public.grade_classes(id), teacher_id uuid not null,
        status text not null default 'active', effective_from timestamptz not null default now() - interval '1 day',
        effective_to timestamptz);
      create or replace function public.is_assigned_teacher_of(p_grade_class_id uuid) returns boolean
        language sql stable security definer set search_path = public as $f$
        select exists (select 1 from public.grade_class_teacher_assignments a join public.grade_classes c on c.id = a.grade_class_id
          join public.bonds b on b.user_id = a.teacher_id and b.entity_type = 'SCHOOL' and b.entity_id = c.school_id::text
           and b.capacity = 'teacher' and b.status = 'active'
         where a.grade_class_id = p_grade_class_id and a.teacher_id = public.get_my_id() and a.status = 'active'
           and a.effective_from <= now() and (a.effective_to is null or a.effective_to >= now())) $f$;
      create or replace function public.plan_bridge_viewer_id() returns uuid language sql stable as 'select public.get_my_id()';
      create or replace function public.academic_lifecycle_is_school_member(p_school uuid) returns boolean
        language sql stable security definer set search_path = public as $f$
        select exists (select 1 from public.bonds where user_id = public.get_my_id() and entity_type = 'SCHOOL'
          and entity_id = p_school::text and status = 'active') $f$;
      create or replace function public.plan_bridge_can_view_grade_class(p_class uuid) returns boolean
        language sql stable security definer set search_path = public as $f$
        select exists (select 1 from public.grade_classes c join public.bonds b on b.entity_id = c.school_id::text
          and b.user_id = public.get_my_id() and b.entity_type = 'SCHOOL' and b.status = 'active'
          and b.capacity in ('teacher', 'principal') where c.id = p_class) $f$;
      create table public.calendar_events (id uuid primary key default gen_random_uuid(), school_id uuid not null,
        title text not null, type text not null, start_date timestamptz not null, end_date timestamptz,
        is_public boolean not null default true, created_by uuid, created_at timestamptz not null default now(),
        grade_class_id uuid references public.grade_classes(id) on delete cascade, notice_lead_days integer,
        description text,
        constraint calendar_events_notice_lead_days_check check (((notice_lead_days is null) or ((notice_lead_days >= 0) and (notice_lead_days <= 60)))));
      alter table public.calendar_events enable row level security;
      grant select, insert, update, delete on public.calendar_events to authenticated;
      create policy "calendar_events_read" on public.calendar_events for select to authenticated using (
        case when (grade_class_id is null) then ((school_id in (select u.school_id from users u where (u.id = plan_bridge_viewer_id())))
          or academic_lifecycle_is_school_member(school_id)) else plan_bridge_can_view_grade_class(grade_class_id) end);
    `);
    await pool.query(`insert into public.grade_classes (id, school_id, name) values ($1, $3, '7A'), ($2, $3, '7B')`, [taught, other, school]);
    await pool.query(`insert into public.grade_class_teacher_assignments (grade_class_id, teacher_id) values ($1, $2)`, [taught, teacher]);
    const sql = await readFile(new URL('20270102110000_ops_events.sql', migrations), 'utf8');
    await pool.query(sql);
    await pool.query(sql);
  });
  afterAll(async () => {
    await pool.query('drop table if exists public.calendar_events, public.grade_class_teacher_assignments, public.grade_classes');
    await pool.query(
      `drop function if exists public.may_plan_school_event(uuid, uuid), public.grade_class_in_school(uuid, uuid),
         public.is_principal_of_school(uuid), public.is_assigned_teacher_of(uuid), public.plan_bridge_viewer_id(),
         public.academic_lifecycle_is_school_member(uuid), public.plan_bridge_can_view_grade_class(uuid)`,
    );
    await pool.query('revoke select (id, school_id) on public.users from authenticated');
    await pool.query('alter table public.users drop column if exists school_id');
  });

  const ev = (who: Who) => client(who).ops.events;
  const key = () => randomUUID();
  const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

  it('lets a teacher plan for their class and the principal for anyone, keeping cancelled events', async () => {
    const meet = await ev('teacher').plan({ bondId: teacherBond, idempotencyKey: key(), gradeClassId: taught, title: 'Parents meeting', type: 'meeting', startsAt: at(3), noticeLeadDays: 2 });
    expect(meet).toMatchObject({ gradeClassId: taught, plannedById: teacher, noticeLeadDays: 2, cancelledAt: null, institutionId: school });
    await expect(ev('teacher').plan({ bondId: teacherBond, idempotencyKey: key(), gradeClassId: other, title: 'x', type: 'meeting', startsAt: at(1) })).rejects.toMatchObject({ code: 'NOT_YOUR_CLASS' });
    await expect(ev('teacher').plan({ bondId: teacherBond, idempotencyKey: key(), title: 'School-wide', type: 'sports', startsAt: at(1) })).rejects.toMatchObject({ code: 'NOT_YOUR_CLASS' });
    await expect(ev('stranger').plan({ bondId: strangerBond, idempotencyKey: key(), gradeClassId: taught, title: 'x', type: 'meeting', startsAt: at(1) })).rejects.toMatchObject({ code: 'NOT_YOUR_CLASS' });
    await expect(ev('student').plan({ bondId: studentBond, idempotencyKey: key(), title: 'x', type: 'meeting', startsAt: at(1) })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(ev('principal').plan({ bondId: principalBond, idempotencyKey: key(), title: 'x', type: 'meeting', startsAt: at(2), endsAt: at(1) })).rejects.toMatchObject({ code: 'EVENT_DATES' });
    await expect(ev('principal').plan({ bondId: principalBond, idempotencyKey: key(), gradeClassId: randomUUID(), title: 'x', type: 'meeting', startsAt: at(1) })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const sports = await ev('principal').plan({ bondId: principalBond, idempotencyKey: key(), title: 'Sports meet', type: 'sports', startsAt: at(5), endsAt: at(6) });
    expect(sports.gradeClassId).toBeNull();

    const moved = await ev('teacher').change({ bondId: teacherBond, idempotencyKey: key(), eventId: meet.id, startsAt: at(4), title: 'Parents meeting (moved)' });
    expect(moved.title).toBe('Parents meeting (moved)');
    expect(Date.parse(moved.startsAt)).toBeGreaterThan(Date.parse(meet.startsAt));
    await expect(ev('teacher').change({ bondId: teacherBond, idempotencyKey: key(), eventId: sports.id, title: 'Mine now' })).rejects.toMatchObject({ code: 'NOT_YOUR_CLASS' });

    // Everyone at the school sees the school-wide event; the class event shows to its staff.
    expect((await ev('student').calendar({ bondId: studentBond })).items.map((e) => e.title)).toEqual(['Sports meet']);
    expect((await ev('teacher').calendar({ bondId: teacherBond })).items.map((e) => e.title)).toEqual(['Parents meeting (moved)', 'Sports meet']);

    const off = await ev('principal').cancel({ bondId: principalBond, idempotencyKey: key(), eventId: meet.id });
    expect(off.cancelledAt).not.toBeNull();
    await expect(ev('teacher').change({ bondId: teacherBond, idempotencyKey: key(), eventId: meet.id, title: 'Back on' })).rejects.toMatchObject({ code: 'EVENT_CANCELLED' });
    expect((await ev('teacher').calendar({ bondId: teacherBond })).items.map((e) => e.title)).toEqual(['Sports meet']);
    expect((await ev('teacher').calendar({ bondId: teacherBond, includeCancelled: true })).items).toHaveLength(2);
    expect((await client('student').ops.events.list({ schoolId: school, limit: 10 })).items.map((e) => e.title)).toEqual(['Sports meet']);
  });

  it('keeps events from being deleted or moved to another class, straight on the data', async () => {
    const row = (await pool.query(`select id from public.calendar_events where grade_class_id is null limit 1`)).rows[0].id;
    const db = await pool.connect();
    const asPrincipal = async (sql: string, values: unknown[]) => {
      await db.query('begin');
      try {
        await db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: principalSubject, role: 'authenticated' })]);
        await db.query('set local role authenticated');
        return await db.query(sql, values);
      } finally {
        await db.query('rollback');
      }
    };
    try {
      await expect(asPrincipal('delete from public.calendar_events where id = $1', [row])).rejects.toThrow(/permission denied/);
      await expect(asPrincipal('update public.calendar_events set grade_class_id = $2 where id = $1', [row, taught])).rejects.toThrow(/permission denied/);
    } finally {
      db.release();
    }
  });
});

describe(`ops.institutions.school and classrooms on PostgreSQL ${capabilityTag('ops.institutions.school')} ${capabilityTag('ops.institutions.classrooms')}`, () => {
  const grade = randomUUID();
  const open = randomUUID();
  const closed = randomUUID();
  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    // The live columns these reads need (14 Dec schema dump).
    await pool.query(`
      alter table public.classrooms add column if not exists grade_id uuid;
      create table public.schools (id uuid primary key, name text not null, created_at timestamptz not null default now(),
        deleted_at timestamptz, handle text, type text, avatar_url text, timezone text not null default 'Asia/Colombo',
        guardian_verification_policy text not null default 'open');
      alter table public.schools enable row level security;
    `);
    await pool.query(`insert into public.schools (id, name, handle, type) values ($1, 'Fixture school', 'fixture', 'secondary')`, [school]);
    await pool.query(`insert into public.classrooms (id, school_id, teacher_id, name, grade_id) values ($1, $2, null, 'Grade 6 art', $3)`, [open, school, grade]);
    await pool.query(`insert into public.classrooms (id, school_id, teacher_id, name, is_archived) values ($1, $2, $3, 'Grade 5 music', true)`, [closed, school, teacher]);
  });
  afterAll(async () => {
    await pool.query('delete from public.classrooms where id = any($1::uuid[])', [[open, closed]]);
    await pool.query('drop table if exists public.schools');
    await pool.query('alter table public.classrooms drop column if exists grade_id');
  });

  it('shows the school to its members only, though RLS hides the row', async () => {
    for (const [who, bondId] of [['student', studentBond], ['teacher', teacherBond], ['principal', principalBond]] as const) {
      expect(await client(who).ops.institutions.school({ bondId }), who).toMatchObject({
        id: school, name: 'Fixture school', handle: 'fixture', type: 'secondary', timezone: 'Asia/Colombo', state: 'active',
      });
    }
    await pool.query('update public.schools set deleted_at = now() where id = $1', [school]);
    await expect(client('student').ops.institutions.school({ bondId: studentBond })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await pool.query('update public.schools set deleted_at = null where id = $1', [school]);
  });

  it("lists every classroom of the school for its principal, and nobody else", async () => {
    const all = await client('principal').ops.institutions.classrooms({ bondId: principalBond, limit: 100 });
    const names = all.items.map((c) => c.name);
    expect(names).toContain('Grade 6 art');
    expect(names).not.toContain('Grade 5 music');
    expect(names).toEqual([...names].sort());
    const withClosed = await client('principal').ops.institutions.classrooms({ bondId: principalBond, includeClosed: true, limit: 100 });
    expect(withClosed.items.find((c) => c.id === closed)).toMatchObject({ state: 'ended', teacherId: teacher });
    const free = await client('principal').ops.institutions.classrooms({ bondId: principalBond, unassigned: true, gradeLevelId: grade });
    expect(free.items.map((c) => c.id)).toEqual([open]);
    const untaught = await client('principal').ops.institutions.classrooms({ bondId: principalBond, unassigned: true, includeClosed: true, limit: 100 });
    expect(untaught.items.map((c) => c.id)).toContain(open);
    expect(untaught.items.map((c) => c.id)).not.toContain(closed);
    const first = await client('principal').ops.institutions.classrooms({ bondId: principalBond, includeClosed: true, limit: 1 });
    expect(first.nextCursor).not.toBeNull();
    const second = await client('principal').ops.institutions.classrooms({ bondId: principalBond, includeClosed: true, limit: 1, cursor: first.nextCursor ?? undefined });
    expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
    await expect(client('principal').ops.institutions.classrooms({ bondId: principalBond, cursor: 'nope' })).rejects.toMatchObject({ code: 'BAD_CURSOR' });
    await expect(client('teacher').ops.institutions.classrooms({ bondId: teacherBond })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(client('student').ops.institutions.classrooms({ bondId: studentBond })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe(`identity.preferences and notify.settings on PostgreSQL ${[
  ...['get', 'update', 'layout', 'saveLayout', 'resetLayout'].map((verb) => `identity.preferences.${verb}`),
  'notify.settings',
  'notify.updateSettings',
]
  .map((name) => capabilityTag(name))
  .join(' ')}`, () => {
  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    // The live tables, checks, trigger and policies (14 Dec schema dump), then the migration.
    await pool.query(`
      create table public.user_preferences (id uuid primary key default gen_random_uuid(),
        user_id uuid not null unique references public.users(id) on delete cascade,
        favorite_features text[] not null default array['mood','fire','rhythm'],
        hidden_features text[] not null default array[]::text[],
        morning_check_time time default '08:00', afternoon_check_time time default '14:47',
        evening_wind_down_time time default '17:00', enable_contextual_prompts boolean not null default true,
        enable_usage_tracking boolean not null default false, updated_at timestamptz not null default now(),
        created_at timestamptz not null default now(),
        notification_settings jsonb default '{"channels": {"push": true, "email": false, "in_app": true}, "categories": {"academic": {"push": true, "email": true}, "security": {"push": true, "email": true}, "community": {"push": true, "email": false}, "direct_messages": {"push": true, "email": false}}, "quiet_hours": {"end": "07:00", "start": "22:00", "enabled": false}}'::jsonb,
        tab_order text[] default array['profile','community','self','workspace','library'], tab_order_mobile text[],
        tab_order_web text[], last_community_mode text default 'feed', last_community_filter text default 'all',
        community_mode_order text[] default array['feed','circles','messages','announcements'],
        active_bond_id uuid unique, deleted_at timestamptz,
        constraint chk_user_preferences_tab_order_values check (tab_order is null or tab_order <@ array['self','workspace','community','library','profile','notifications','settings']));
      alter table public.user_preferences enable row level security;
      grant select, insert, update, delete on public.user_preferences to authenticated;
      create policy "Users can manage their own preferences" on public.user_preferences for all to authenticated using ((get_my_id() = user_id));
      create table public.user_workspace_layouts (id uuid primary key default gen_random_uuid(),
        user_id uuid not null references public.users(id) on delete cascade, workspace_id text not null,
        order_json jsonb not null default '[]', hidden_json jsonb not null default '[]', pinned_json jsonb not null default '[]',
        zone_by_surface_jsonb jsonb not null default '{}', layout_version integer not null default 1 check (layout_version in (1, 2)),
        created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
        layout_target text not null default 'shared' check (layout_target in ('shared', 'web', 'mobile')),
        is_default boolean not null default true, surface_metadata_jsonb jsonb not null default '{}',
        revision bigint not null default 0, last_operation_id uuid,
        constraint uq_user_workspace_layout unique (user_id, workspace_id, layout_target));
      create or replace function public.bump_user_workspace_layout_revision() returns trigger language plpgsql as $f$
      begin
        if tg_op = 'UPDATE' then new.revision := old.revision + 1; else new.revision := 1; end if;
        return new;
      end; $f$;
      create trigger trg_bump_user_workspace_layout_revision before insert or update on public.user_workspace_layouts
        for each row execute function public.bump_user_workspace_layout_revision();
      alter table public.user_workspace_layouts enable row level security;
      create policy "Users can read own workspace layouts" on public.user_workspace_layouts for select to authenticated using ((user_id = get_my_id()));
    `);
    const sql = await readFile(new URL('20270102120000_preferences_layouts.sql', migrations), 'utf8');
    await pool.query(sql);
    await pool.query(sql);
  });
  afterAll(async () => {
    await pool.query('drop table if exists public.user_workspace_layouts, public.user_preferences');
    await pool.query('drop function if exists public.bump_user_workspace_layout_revision()');
  });

  it('keeps each person’s preferences and delivery settings their own, changing only what is given', async () => {
    const mine = await client('teacher').identity.preferences.get({});
    expect(mine).toMatchObject({ morningCheckAt: '08:00', contextualPrompts: true, tabOrder: ['profile', 'community', 'self', 'workspace', 'library'] });
    const changed = await client('teacher').identity.preferences.update({ morningCheckAt: '06:30', tabOrderMobile: ['self', 'workspace'], eveningWindDownAt: null });
    expect(changed).toMatchObject({ morningCheckAt: '06:30', afternoonCheckAt: '14:47', eveningWindDownAt: null, tabOrderMobile: ['self', 'workspace'] });
    expect((await client('student').identity.preferences.get({})).morningCheckAt).toBe('08:00');
    await expect(client('teacher').identity.preferences.update({ morningCheckAt: '25:00' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    const settings = await client('teacher').notify.settings({});
    expect(settings).toMatchObject({ push: true, email: false, academic: { push: true, email: true }, quietHours: { enabled: false, start: '22:00' } });
    const quiet = await client('teacher').notify.updateSettings({ quietHours: { enabled: true, start: '21:00', end: '06:00' }, community: { push: false, email: false } });
    expect(quiet).toMatchObject({ push: true, community: { push: false }, quietHours: { enabled: true, start: '21:00' } });
    expect((await client('teacher').notify.settings({})).quietHours.start).toBe('21:00');
    const stored = await pool.query(`select notification_settings from public.user_preferences where user_id = $1`, [teacher]);
    expect(stored.rows[0].notification_settings.quiet_hours).toEqual({ enabled: true, start: '21:00', end: '06:00' });
    expect((await client('student').notify.settings({})).quietHours.enabled).toBe(false);
  });

  it('saves a floor’s arrangement over the revision it replaces, never over another device’s save', async () => {
    const floor = 'workspace:teacher';
    expect((await client('teacher').identity.preferences.layout({ floorId: floor })).layout).toBeNull();
    const first = await client('teacher').identity.preferences.saveLayout({ floorId: floor, order: ['roll', 'notes'], zones: { roll: 'today' }, revision: 0 });
    expect(first).toMatchObject({ revision: 1, order: ['roll', 'notes'], target: 'shared', zones: { roll: 'today' } });
    await expect(client('teacher').identity.preferences.saveLayout({ floorId: floor, order: ['x'], revision: 0 })).rejects.toMatchObject({ code: 'STALE_LAYOUT' });
    const second = await client('teacher').identity.preferences.saveLayout({ floorId: floor, order: ['notes', 'roll'], hidden: ['marks'], revision: 1 });
    expect(second.revision).toBe(2);
    await expect(client('teacher').identity.preferences.saveLayout({ floorId: floor, order: ['roll'], revision: 1 })).rejects.toMatchObject({ code: 'STALE_LAYOUT' });
    expect((await client('teacher').identity.preferences.layout({ floorId: floor })).layout).toMatchObject({ order: ['notes', 'roll'], hidden: ['marks'], revision: 2 });
    expect((await client('teacher').identity.preferences.layout({ floorId: floor, target: 'mobile' })).layout).toBeNull();
    expect((await client('student').identity.preferences.layout({ floorId: floor })).layout).toBeNull();
    expect((await client('teacher').identity.preferences.resetLayout({ floorId: floor })).layout).toBeNull();
    expect((await client('teacher').identity.preferences.layout({ floorId: floor })).layout).toBeNull();
  });

  it('lets nobody set a layout’s revision or owner straight on the data', async () => {
    await pool.query(`insert into public.user_workspace_layouts (user_id, workspace_id) values ($1, 'f')`, [teacher]);
    const db = await pool.connect();
    const asTeacher = async (sql: string, values: unknown[]) => {
      await db.query('begin');
      try {
        await db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: teacherSubject, role: 'authenticated' })]);
        await db.query('set local role authenticated');
        return await db.query(sql, values);
      } finally {
        await db.query('rollback');
      }
    };
    try {
      await expect(asTeacher(`update public.user_workspace_layouts set revision = 99 where user_id = $1`, [teacher])).rejects.toThrow(/permission denied/);
      await expect(asTeacher(`update public.user_workspace_layouts set user_id = $2 where user_id = $1`, [teacher, student])).rejects.toThrow(/permission denied/);
      const mine = await asTeacher(`update public.user_workspace_layouts set order_json = '["a"]' where user_id = $1 returning revision`, [teacher]);
      expect(mine.rows[0].revision).toBe('2');
    } finally {
      db.release();
    }
  });
});

describe('growth_events kept private (migration 20270102130000)', () => {
  beforeAll(async () => {
    // The live partitioned table (14 Dec schema dump), with one month and one dimension.
    await pool.query(`
      create table public.growth_events (id uuid not null default gen_random_uuid(), user_id uuid not null,
        dimension text not null, event_type text not null, event_metadata jsonb default '{}'::jsonb,
        created_at timestamptz not null default now(), primary key (id, created_at, dimension))
        partition by range (created_at);
      create table public.growth_events_now partition of public.growth_events
        for values from ('2000-01-01') to ('2100-01-01') partition by list (dimension);
      create table public.growth_events_now_fire partition of public.growth_events_now for values in ('fire');
      grant select, insert, update, delete on public.growth_events, public.growth_events_now_fire to authenticated;
    `);
    const sql = await readFile(new URL('20270102130000_growth_events_private.sql', migrations), 'utf8');
    await pool.query(sql);
    await pool.query(sql);
    await pool.query(`insert into public.growth_events (user_id, dimension, event_type) values ($1, 'fire', 'burn'), ($2, 'fire', 'burn')`, [teacher, student]);
  });
  afterAll(async () => {
    await pool.query('drop table if exists public.growth_events cascade');
  });

  it('shows and takes only the person’s own events, never through a partition', async () => {
    const db = await pool.connect();
    const asTeacher = async (sql: string, values: unknown[] = []) => {
      await db.query('begin');
      try {
        await db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: teacherSubject, role: 'authenticated' })]);
        await db.query('set local role authenticated');
        return await db.query(sql, values);
      } finally {
        await db.query('rollback');
      }
    };
    try {
      expect((await asTeacher('select user_id::text from public.growth_events')).rows).toEqual([{ user_id: teacher }]);
      await expect(asTeacher(`insert into public.growth_events (user_id, dimension, event_type) values ($1, 'fire', 'x')`, [student])).rejects.toThrow(/row-level security/);
      await expect(asTeacher(`insert into public.growth_events (user_id, dimension, event_type) values ($1, 'fire', 'x')`, [teacher])).resolves.toBeTruthy();
      await expect(asTeacher('update public.growth_events set event_type = $1', ['y'])).rejects.toThrow(/permission denied/);
      await expect(asTeacher('select * from public.growth_events_now_fire')).rejects.toThrow(/permission denied/);
    } finally {
      db.release();
    }
  });
});

describe(`ops.institutions.everySchool and totals on PostgreSQL ${capabilityTag('ops.institutions.everySchool')} ${capabilityTag('ops.institutions.totals')}`, () => {
  const staffBond = randomUUID();
  const other = randomUUID();
  const gone = randomUUID();
  beforeAll(async () => {
    await pool.query('delete from public.api_request_budgets where account_id = any($1::uuid[])', [
      [teacher, stranger, student, principal],
    ]);
    await pool.query(`
      alter table public.users add column if not exists deleted_at timestamptz;
      create table public.schools (id uuid primary key, name text not null, handle text,
        created_at timestamptz not null default now(), deleted_at timestamptz,
        tenant_kind text not null default 'customer');
      alter table public.schools enable row level security;
    `);
    await pool.query(
      `insert into public.schools (id, name, handle) values ($1, 'Fixture school', 'fixture'), ($2, 'Another school', null), ($3, 'Closed school', null)`,
      [school, other, gone],
    );
    await pool.query(`update public.schools set deleted_at = now() where id = $1`, [gone]);
    // The principal is platform staff for this block.
    await pool.query(
      `insert into public.bonds (id, user_id, entity_id, entity_type, capacity, status, valid_from) values ($1, $2, 'GLOBAL', 'PLATFORM', 'admin', 'active', now())`,
      [staffBond, principal],
    );
    const sql = await readFile(new URL('20270102140000_platform_staff_views.sql', migrations), 'utf8');
    await pool.query(sql);
    await pool.query(sql);
  });
  afterAll(async () => {
    await pool.query('delete from public.bonds where id = $1', [staffBond]);
    await pool.query('drop table if exists public.schools');
    await pool.query(
      'drop function if exists public.platform_schools(boolean, text, uuid, integer), public.platform_totals(), public.is_platform_admin()',
    );
  });

  it('shows platform staff every school and the counts, and nobody else anything', async () => {
    const open = await client('principal').ops.institutions.everySchool({});
    expect(open.items.map((s) => s.name)).toEqual(['Another school', 'Fixture school']);
    const all = await client('principal').ops.institutions.everySchool({ includeClosed: true, limit: 2 });
    expect(all.items.map((s) => s.name)).toEqual(['Another school', 'Closed school']);
    expect(all.items[1]).toMatchObject({ state: 'ended' });
    const rest = await client('principal').ops.institutions.everySchool({ includeClosed: true, limit: 2, cursor: all.nextCursor ?? undefined });
    expect(rest).toMatchObject({ items: [{ name: 'Fixture school', handle: 'fixture', tenantKind: 'customer' }], nextCursor: null });
    const counts = await client('principal').ops.institutions.totals({});
    expect(counts).toMatchObject({ schools: 2 });
    expect(counts.teachers).toBeGreaterThanOrEqual(2);
    expect(counts.students).toBeGreaterThanOrEqual(1);
    for (const who of ['teacher', 'student', 'stranger'] as const) {
      await expect(client(who).ops.institutions.everySchool({}), who).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(client(who).ops.institutions.totals({}), who).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
    await pool.query(`update public.bonds set status = 'ended' where id = $1`, [staffBond]);
    await expect(client('principal').ops.institutions.totals({})).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
