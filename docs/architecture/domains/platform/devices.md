---
title: "Platform · Devices and sign-in sessions"
status: admitted
owner: Naveen
created: 2027-01-01
scribe: "Claude"
tags: [architecture, domains, platform, devices, card]
---

# Devices and sign-in sessions

`devices` lets a person see and end what is signed in as them: the devices linked to their
account, the sign-in sessions that are still open, and the sign-in events the server saw. It brings
back the security screens that worked before the 6 November move to the v1 API, which have refused
every call since (`logic/ports/deviceSecurity.port.ts` is bound to an adapter that refuses).

Spec: `ontology/api/platform/devices.tsp`. Handler: `apps/sanctuary-api/src/devices/devices.ts`.
Migration: `apps/gurudevi-mobile/supabase/migrations/20270101230000_devices_and_sessions.sql`
(written, not applied anywhere).

## Facts it owns

- A device (`device_registry`): platform, model, OS version, last seen. Ontology class `Device`.
- The link between a device and an account (`device_accounts`), with `unlinked_at` once it ends.
  Ontology class `DeviceLink` (a Coupling: unlinking ends it and keeps its history).

## What it does not own

- The sign-in session is Supabase Auth's row in `auth.sessions`. This module reads and ends the
  caller's own sessions only through `list_my_sessions()` and `sign_out_my_sessions()`.
- Sign-in events are `security_audit_logs`, read through the live `list_my_auth_events()`.
- A push address (`user_push_tokens`, one per device and account) is the delivery service's:
  this module keeps and forgets the caller's own; the `send-push` function reads it.

## Invariants (what must always be true)

- Every operation acts on the caller's own account only; none takes another account's id.
- A signed-out session stops working at once: the API checks the session row on every call.
- The current session is never ended by `devices.signOutOthers`.
- Each sign-out is written to the caller's sign-in events as `server_observed`.

## Lifecycle of each fact (states and who may move between them)

- DeviceLink: made by `device.link` when the app registers the device at sign-in; `active → ended` by
  `device.unlink` (the person). Signing in again on an unlinked device opens the same link again.

## Authority (which capacities, through which bonds, may do what)

- No bond: a person acts on their own devices and sessions. Runs as the account under RLS.

## Privacy and visibility class (see data governance)

- Private to the account. No school, parent or staff reader.

## Mutation kind per fact: editable | versioned | corrected | append-only

- DeviceLink: ended, never deleted. The live table keeps one row per device and account, so a
  link opened again keeps only its latest period; sign-in events keep the rest. Sign-in events:
  append-only.

## Retention class and horizon

- Not decided (open question).

## Commands

- `devices.register`: the app links the device it runs on at sign-in (internal; no screen offers it)
- `devices.unlink`
- `devices.signOut`
- `devices.signOutOthers`
- `devices.setPushAddress`: the app gives where push messages reach it, for a linked device (internal; before 6 Nov `notifications.registerToken`, which no server served)
- `devices.stopPush`: the device's push address is forgotten; unlinking the device does the same

## Queries

- `devices.list`
- `devices.sessions`
- `devices.events`

## Events it publishes

- None yet.

## Standards it maps to (OneRoster, QTI, CLR …), if any

- None.

## Working defaults (not yet Neev's decision)

1. Signing out another session deletes that session's row in Supabase's own `auth.sessions`, as
   Supabase's sign-out does. It relies on that table staying Supabase's session record; if Supabase
   changes it, `sign_out_my_sessions()` is the one place to change.
   Supabase's own sign-out is the same delete, but Supabase has no supported revoke-by-session-id
   call and calls the auth schema unsupported for writes, so check on a branch database that the
   function may delete there before this reaches production.

## Open questions

1. Device trust (`is_trusted`, the old `trust_my_device`) is not rebuilt: nothing live used it.
2. Retention horizon for sign-in events.
