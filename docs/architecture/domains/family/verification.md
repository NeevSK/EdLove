---
title: "Family · Verification"
status: "admitted"
owner: "Naveen"
created: 2027-01-02
updated: 2027-01-02
author: "Naveen"
scribe: "Claude"
tags: [architecture, domains, family, verification, card]
---

# Family · Verification

`family.verification` owns whether a person is confirmed as a student's guardian
(`public.student_guardian_relationships`, ontology `GuardianLink`). A guardian claims; the school
confirms. Until it is confirmed, the guardian sees nothing about the student (`family.access`
reads only confirmed links, and notices reach only verified guardians).

Spec: `ontology/api/family/verification.tsp`. Before 6 Nov the screens called
`guardian.linkGuardianToStudent` and `guardian.terminateRelationship`, and principals
`planBridge.listGuardianLinks` and `planBridge.verifyGuardianLink`.

## Facts it owns

- **Guardian link**: guardian, student, how they are related (parent, legal guardian, other),
  its state (pending, verified, ended; live keeps ended as `revoked`), who confirmed it and when,
  who ended it and when.

## Invariants

1. **The school confirms.** Only the principal of a school where the student holds an active
   student bond confirms a guardian, and never their own claim (working default, as the old Plan &
   Bridge server did for the principal; before 6 Nov admins could too).
2. **Ended is kept.** The guardian may take back their claim or link; the principal may turn a
   claim down or end a link. The row stays, with who ended it and when; nothing changes in it
   after. A new claim may follow (one open claim or link per guardian and student).
   When a link ends, the reading permissions it carried (`guardian_assessment_permissions`) end
   with it (`revoked_at`, kept).
3. **No probing.** A guardian reads only their own links; a student reads the links naming them.
   The school sees claims for its students through `school_guardian_links`, with names.

Migration `20270102070000_family_verification.sql` (not applied yet): live had no update path
for an account (the old server confirmed as the service role), deleted a link when withdrawn,
and kept one row per pair for ever, so an ended link blocked any new claim.

## Commands

- `family.verification.claim`
- `family.verification.verify`
- `family.verification.end`

## Queries

- `family.verification.schoolLinks`

## Not built

- **Guardian profiles** (`guardian.createProfile`, `getProfile`, `updateProfile`,
  `verifyGuardian`): they wrote `guardian_identities` and `verification_documents`, tables no
  migration or live database has; they never worked.
- **Per-link permissions and notification settings** (`guardian.updatePermissions`,
  `updateNotificationSettings`): designed next in `family.access`.
