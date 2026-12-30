---
title: "Ops · Events"
status: "admitted"
owner: "Naveen"
created: 2026-12-30
updated: 2026-12-30
author: "Naveen"
scribe: "Antigravity"
tags: [architecture, domains, ops, events, card]
---

# Ops · Events

`ops.events` owns school and platform calendar events (`public.school_events`).

## Facts it owns

- Event schedule, location, type, and RSVP flag (`public.school_events`).

## Invariants

- Queries are scoped by `school_id` when supplied, or public events where `school_id IS NULL`.

## Commands

- _(none admitted in v1 yet)_

## Queries

- `ops.events.list`
