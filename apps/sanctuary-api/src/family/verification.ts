// family.verification: a guardian claims a student; the principal of the student's school confirms
// or turns it down. Spec: ontology/api/family/verification.tsp. Card:
// docs/architecture/domains/family/verification.md. Before 6 Nov the screens called
// guardian.linkGuardianToStudent and guardian.terminateRelationship, and principals
// planBridge.listGuardianLinks and planBridge.verifyGuardianLink. Everything runs as the account
// under RLS; the policies and guard trigger (migration 20270102070000) decide who may confirm.
// An ended link is kept ('revoked', with when and by whom).
import { ORPCError } from '@orpc/server';
import {
  GuardianLinkView,
  SchoolGuardianLinks,
  type VerificationClaimInput,
  type VerificationEndInput,
  type VerificationSchoolLinksInput,
  type VerificationVerifyInput,
} from '@repo/core/api/v1/generated/family.verification';
import type { DbClient } from '../core/dbPort';

interface LinkRow {
  id: string;
  student_id: string;
  guardian_id: string;
  relationship_type: string;
  verification_status: string;
  created_at: Date;
  verified_at: Date | null;
  ended_at: Date | null;
}

const COLUMNS = `id::text, student_id::text, guardian_id::text, relationship_type, verification_status, created_at,
    verified_at, ended_at`;

// Live keeps 'revoked' for an ended link; the ontology calls it ended.
const stateOf = (status: string) => (status === 'revoked' ? 'ended' : status);
const statusOf = (state: string) => (state === 'ended' ? 'revoked' : state);

const view = (r: LinkRow) => ({
  id: r.id,
  guardianId: r.guardian_id,
  studentId: r.student_id,
  state: stateOf(r.verification_status),
  validFrom: r.created_at.toISOString(),
  relationship: r.relationship_type,
  verifiedAt: r.verified_at ? r.verified_at.toISOString() : null,
  endedAt: r.ended_at ? r.ended_at.toISOString() : null,
});

/** family.verification.claim: the caller says they look after a student. */
export async function claimStudent(db: DbClient, accountId: string, input: VerificationClaimInput) {
  if (input.studentId === accountId) throw new ORPCError('SELF');
  // The guardian can't read other people's rows, so the database says whether the student exists
  // (foreign key) or the guardian already has an open claim (one open link per pair).
  await db.query('savepoint guardian_claim');
  let made: { rows: LinkRow[] };
  try {
    made = await db.query<LinkRow>(
      `insert into public.student_guardian_relationships (student_id, guardian_id, relationship_type, verification_status)
       values ($1, public.get_my_id(), $2, 'pending')
       returning ${COLUMNS}`,
      [input.studentId, input.relationship ?? 'parent'],
    );
    await db.query('release savepoint guardian_claim');
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === '23503' || code === '23505') {
      await db.query('rollback to savepoint guardian_claim');
      if (code === '23503') throw new ORPCError('NOT_FOUND', { message: 'Student not found.' });
      throw new ORPCError('ALREADY_LINKED');
    }
    throw error;
  }
  const row = made.rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return GuardianLinkView.parse(view(row));
}

/** A link the caller may decide (their own as guardian, or one their school must confirm). */
async function decidable(db: DbClient, linkId: string) {
  const row = await db.query<LinkRow>(
    `select ${COLUMNS} from public.student_guardian_relationships
      where id = $1 and (guardian_id = public.get_my_id() or public.principal_of_student(student_id))
      for update`,
    [linkId],
  );
  const found = row.rows[0];
  if (!found) throw new ORPCError('NOT_FOUND', { message: 'Guardian link not found.' });
  if (found.verification_status === 'revoked') throw new ORPCError('ENDED');
  return found;
}

/** family.verification.verify: the student's principal confirms the guardian. */
export async function verifyLink(db: DbClient, accountId: string, input: VerificationVerifyInput) {
  const link = await decidable(db, input.linkId);
  const principal = await db.query<{ ok: boolean }>('select public.principal_of_student($1) as ok', [link.student_id]);
  // A guardian who is not the student's principal sees their own link, but may not confirm it.
  if (!principal.rows[0]?.ok || link.guardian_id === accountId) throw new ORPCError('FORBIDDEN');
  if (link.verification_status === 'verified') return GuardianLinkView.parse(view(link));
  const done = await db.query<LinkRow>(
    `update public.student_guardian_relationships
        set verification_status = 'verified', verified_by = public.get_my_id(), verified_at = now()
      where id = $1
      returning ${COLUMNS}`,
    [link.id],
  );
  const row = done.rows[0];
  if (!row) throw new ORPCError('NOT_FOUND', { message: 'Guardian link not found.' });
  return GuardianLinkView.parse(view(row));
}

/** family.verification.end: the guardian takes it back, or the principal turns it down or ends it. */
export async function endLink(db: DbClient, input: VerificationEndInput) {
  const link = await decidable(db, input.linkId);
  const done = await db.query<LinkRow>(
    `update public.student_guardian_relationships
        set verification_status = 'revoked', ended_at = now(), ended_by = public.get_my_id()
      where id = $1
      returning ${COLUMNS}`,
    [link.id],
  );
  const row = done.rows[0];
  if (!row) throw new ORPCError('NOT_FOUND', { message: 'Guardian link not found.' });
  return GuardianLinkView.parse(view(row));
}

/** family.verification.schoolLinks: links for students at the schools the caller leads as principal. */
export async function schoolLinks(db: DbClient, input: VerificationSchoolLinksInput) {
  const rows = await db.query<LinkRow & { student_name: string; guardian_name: string }>(
    `select id::text, student_id::text, guardian_id::text, relationship_type, verification_status, created_at,
            verified_at, ended_at, student_name, guardian_name
       from public.school_guardian_links($1)`,
    [input.state ? statusOf(input.state) : null],
  );
  return SchoolGuardianLinks.parse({
    items: rows.rows.map((r) => ({ ...view(r), studentName: r.student_name, guardianName: r.guardian_name })),
  });
}
