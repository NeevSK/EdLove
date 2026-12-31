-- Proves 20261231010000_personal_notes_stay_personal.sql on a database built from every
-- migration (scripts/build-migration-db.sh, or the isolated foundation database).
-- Fixture people are invented; addresses use example.invalid.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF current_database() NOT LIKE '%test%' AND current_database() <> 'mig' THEN
  RAISE EXCEPTION 'Personal notes test requires an isolated test database';
 END IF;
END $$;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path = public, extensions;
BEGIN;
SELECT plan(14);

INSERT INTO auth.users (id, email, raw_user_meta_data, raw_app_meta_data) VALUES
 ('f1310000-0000-4000-8000-000000000001', 'notes-student@example.invalid', '{}', '{}'),
 ('f1310000-0000-4000-8000-000000000002', 'notes-teacher@example.invalid', '{}', '{}'),
 ('f1310000-0000-4000-8000-000000000003', 'notes-guardian@example.invalid', '{}', '{}'),
 ('f1310000-0000-4000-8000-000000000004', 'notes-outsider@example.invalid', '{}', '{}');
SELECT user_id AS student FROM public.auth_identities WHERE provider_user_id = 'f1310000-0000-4000-8000-000000000001' \gset
SELECT user_id AS teacher FROM public.auth_identities WHERE provider_user_id = 'f1310000-0000-4000-8000-000000000002' \gset
SELECT user_id AS guardian FROM public.auth_identities WHERE provider_user_id = 'f1310000-0000-4000-8000-000000000003' \gset

INSERT INTO public.schools (id, name) VALUES ('f1320000-0000-4000-8000-000000000001', 'Notes fixture school');
INSERT INTO public.classrooms (id, name, teacher_id, school_id)
 VALUES ('f1330000-0000-4000-8000-000000000001', 'Notes fixture class', :'teacher', 'f1320000-0000-4000-8000-000000000001');
INSERT INTO public.bonds (user_id, entity_id, entity_type, capacity, citizenship)
 VALUES (:'teacher', 'f1320000-0000-4000-8000-000000000001', 'SCHOOL', 'teacher', 'FIRST_CLASS');
INSERT INTO public.student_guardian_relationships (student_id, guardian_id) VALUES (:'student', :'guardian');

-- An institutional event and a study note copied before this migration, side by side.
INSERT INTO public.student_longitudinal_events
 (student_id, school_id, classroom_id, entity_type, entity_id, operation, source_table, snapshot, occurred_at)
VALUES
 (:'student', 'f1320000-0000-4000-8000-000000000001', 'f1330000-0000-4000-8000-000000000001',
  'attendance', 'fixture-attendance', 'insert', 'attendance', '{}', now()),
 (:'student', 'f1320000-0000-4000-8000-000000000001', 'f1330000-0000-4000-8000-000000000001',
  'study_note', 'fixture-old-note', 'insert', 'classroom_notes', '{"content":"fixture"}', now());

SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.student_longitudinal_events'::regclass),
 'the school record has row level security again');
SELECT ok(NOT has_table_privilege('anon', 'public.student_longitudinal_events', 'SELECT'),
 'the anonymous key cannot read the school record');
SELECT ok(NOT has_table_privilege('authenticated',
 (SELECT relid::text FROM pg_partition_tree('public.student_longitudinal_events') WHERE level > 0 LIMIT 1), 'SELECT'),
 'a monthly partition cannot be read around the parent policy');

-- The student writes a personal note, edits it and deletes it.
SELECT FROM set_config('request.jwt.claim.sub', 'f1310000-0000-4000-8000-000000000001', true);
SET LOCAL ROLE authenticated;
INSERT INTO public.classroom_notes (id, classroom_id, author_id, content, note_type)
 VALUES ('f1340000-0000-4000-8000-000000000001', 'f1330000-0000-4000-8000-000000000001', :'student', 'fixture personal note', 'personal');
UPDATE public.classroom_notes SET content = 'fixture edit' WHERE id = 'f1340000-0000-4000-8000-000000000001';
SELECT count(*) AS own_note FROM public.classroom_notes WHERE id = 'f1340000-0000-4000-8000-000000000001' \gset
SELECT count(*) AS own_record FROM public.student_longitudinal_events \gset
DELETE FROM public.classroom_notes WHERE id = 'f1340000-0000-4000-8000-000000000001';
RESET ROLE;
SELECT is(:own_note, 1, 'the writer reads their own personal note');
SELECT is(:own_record, 2, 'the writer sees their own record, old copied note included');
SELECT is((SELECT count(*)::int FROM public.student_longitudinal_events
 WHERE entity_id = 'f1340000-0000-4000-8000-000000000001'), 0,
 'writing, editing and deleting a personal note leaves nothing in the school record');
SELECT is((SELECT count(*)::int FROM audit.logs WHERE record_id = 'f1340000-0000-4000-8000-000000000001'), 0,
 'the row audit keeps no copy of a personal note');

-- Shared (non-personal) notes keep their audit. Checked on the trigger rather than by an
-- insert: audit.logs takes its id from uuid_generate_v7(), which fails on a database built
-- from the migrations (a bit-varying cast), so any audited insert errors there today.
SELECT ok(NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_classroom_notes')
 AND (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.classroom_notes'::regclass
      AND tgname LIKE 'audit_classroom_notes_%'
      AND pg_get_triggerdef(oid) LIKE '%note_type <> ''personal''%') = 3,
 'shared notes keep their audit trail; personal ones are left out of it');

SELECT FROM set_config('request.jwt.claim.sub', 'f1310000-0000-4000-8000-000000000002', true);
SET LOCAL ROLE authenticated;
SELECT array_agg(entity_type ORDER BY entity_type)::text AS seen FROM public.student_longitudinal_events \gset
RESET ROLE;
SELECT is(:'seen'::text, '{attendance}'::text, 'a teacher of the school sees institutional events, not the student''s note');

SELECT FROM set_config('request.jwt.claim.sub', 'f1310000-0000-4000-8000-000000000003', true);
SET LOCAL ROLE authenticated;
SELECT array_agg(entity_type ORDER BY entity_type)::text AS seen FROM public.student_longitudinal_events \gset
RESET ROLE;
SELECT is(:'seen'::text, '{attendance}'::text, 'a guardian sees institutional events, not the child''s note');

SELECT FROM set_config('request.jwt.claim.sub', 'f1310000-0000-4000-8000-000000000004', true);
SET LOCAL ROLE authenticated;
SELECT count(*) AS seen FROM public.student_longitudinal_events \gset
RESET ROLE;
SELECT is(:seen, 0, 'a signed-in stranger sees nothing');

-- get_student_longitudinal_history errors for every caller today (it reads users.role,
-- which no longer exists), so its filter is checked in its body.
SELECT ok((SELECT prosrc FROM pg_proc WHERE oid = 'public.get_student_longitudinal_history'::regproc)
 LIKE '%entity_type <> ''study_note'' or sle.student_id = current_accessor_id%',
 'the audited history reader returns study notes to their writer only');

-- An observation a principal writes about a teacher is an official record that teacher reads.
INSERT INTO public.principal_observations (id, school_id, principal_id, teacher_id, content, type)
 VALUES ('f1350000-0000-4000-8000-000000000001', 'f1320000-0000-4000-8000-000000000001', :'guardian', :'teacher', 'fixture walkthrough', 'walkthrough');
SELECT FROM set_config('request.jwt.claim.sub', 'f1310000-0000-4000-8000-000000000002', true);
SET LOCAL ROLE authenticated;
SELECT count(*) AS seen FROM public.principal_observations \gset
RESET ROLE;
SELECT is(:seen, 1, 'a teacher reads what was written about them');
SELECT FROM set_config('request.jwt.claim.sub', 'f1310000-0000-4000-8000-000000000004', true);
SET LOCAL ROLE authenticated;
SELECT count(*) AS seen FROM public.principal_observations \gset
RESET ROLE;
SELECT is(:seen, 0, 'nobody else reads it');

SELECT * FROM finish();
ROLLBACK;
