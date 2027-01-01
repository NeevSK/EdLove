-- learning.notes, its official records (docs/architecture/domains/learning/notes.md): what the
-- school officially records about a student, written openly and for a reason it needs. Written
-- 2027-01-01 with the API operations that need it; not yet applied anywhere. Apply it, after
-- 20270101210000, before deploying an API that serves the record operations of learning.notes.
-- Safe to apply repeatedly.
--
-- Neev's rule (31 Dec 2026): anything the school officially needs has to be asked for, never
-- read from notes. A record is the open way: the student can always read it, is told when one
-- is written, and can answer it. Nothing here reads a personal note; making a note official
-- copies it, by its writer's act. Working default from decision record
-- docs/decisions/2026-12-31-personal-notes-stay-personal.md, not a decision of Neev's.

-- A record is never edited. A correction is a new record naming the one it corrects, which
-- stays readable and reads as corrected; a record is corrected at most once.
CREATE TABLE IF NOT EXISTS public.official_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  classroom_id UUID NOT NULL REFERENCES public.classrooms(id) ON DELETE CASCADE,
  about_person_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  recorded_by UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  content TEXT NOT NULL CHECK (length(btrim(content)) > 0),
  reason TEXT NOT NULL CHECK (length(btrim(reason)) > 0),
  made_from_note_id UUID REFERENCES public.classroom_notes(id) ON DELETE SET NULL,
  corrects_record_id UUID UNIQUE REFERENCES public.official_records(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS official_records_about
  ON public.official_records (about_person_id, created_at DESC);
CREATE INDEX IF NOT EXISTS official_records_classroom
  ON public.official_records (classroom_id, created_at DESC);

-- What the student says back. It stays beside the record; the school can't edit or remove it.
CREATE TABLE IF NOT EXISTS public.official_record_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  record_id UUID NOT NULL REFERENCES public.official_records(id) ON DELETE CASCADE,
  person_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  content TEXT NOT NULL CHECK (length(btrim(content)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS official_record_responses_record
  ON public.official_record_responses (record_id, created_at);

ALTER TABLE public.official_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.official_record_responses ENABLE ROW LEVEL SECURITY;
-- Append-only: nobody updates or deletes through the account.
GRANT SELECT, INSERT ON public.official_records, public.official_record_responses TO authenticated;

-- The writer, the student it is about, and the school's principal read a record.
DROP POLICY IF EXISTS "Records are read by their writer, their subject and the principal" ON public.official_records;
CREATE POLICY "Records are read by their writer, their subject and the principal"
  ON public.official_records FOR SELECT TO authenticated
  USING (
    recorded_by = public.get_my_id()
    OR about_person_id = public.get_my_id()
    OR EXISTS (
      SELECT 1 FROM public.classrooms c
       WHERE c.id = official_records.classroom_id AND c.school_id IS NOT NULL
         AND public.has_capacity_in_school('principal', c.school_id)
    )
  );

DROP POLICY IF EXISTS "Records are written as their writer" ON public.official_records;
CREATE POLICY "Records are written as their writer"
  ON public.official_records FOR INSERT TO authenticated
  WITH CHECK (recorded_by = public.get_my_id());

-- A response is read by whoever reads its record, and written only by the record's subject.
DROP POLICY IF EXISTS "Responses are read with their record" ON public.official_record_responses;
CREATE POLICY "Responses are read with their record"
  ON public.official_record_responses FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.official_records r WHERE r.id = official_record_responses.record_id
  ));

DROP POLICY IF EXISTS "The subject answers their record" ON public.official_record_responses;
CREATE POLICY "The subject answers their record"
  ON public.official_record_responses FOR INSERT TO authenticated
  WITH CHECK (
    person_id = public.get_my_id()
    AND EXISTS (
      SELECT 1 FROM public.official_records r
       WHERE r.id = official_record_responses.record_id AND r.about_person_id = public.get_my_id()
    )
  );
