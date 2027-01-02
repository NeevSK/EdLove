---
title: "Wellbeing · Journal"
status: "admitted"
owner: "Naveen"
created: 2027-01-02
updated: 2027-01-02
author: "Naveen"
scribe: "Claude"
tags: [architecture, domains, wellbeing, journal, card]
---

# Wellbeing · Journal

`wellbeing.journal` owns what a person writes for themselves: journal entries
(`public.journal_entries`, ontology `JournalEntry`), decisions they note to look back on
(`public.decision_journals`, `DecisionEntry`), and what they burn to let go
(`public.fire_journal`, `LetGo`).

Spec: `ontology/api/wellbeing/journal.tsp`. Before 6 Nov the Self room called
`journalEntries.create/list`, `decisionJournal.create/list`, `self.burnJournal`,
`self.getJournalHistory` and `self.getBurnedHistory`.

## Facts it owns

- **Journal entry**: who wrote it, the words, when.
- **Decision**: who noted it, the decision and why, whether they have looked back on it, when.
- **Let go**: that someone burned something, and when. Never the words.

## Invariants

1. **Only the writer reads it.** No school, platform or admin reader, and it never enters any
   record or count (Neev's rule on personal notes, 31 Dec 2026). The live policies already keep
   each row to its owner; the handlers also name the caller.
2. **A burn keeps no words.** Working default (2 Jan 2027): before 6 Nov the first 50 characters
   were kept as a preview. Rows burned before keep theirs in the database, but no reply returns
   them.
3. **A decision's words stay as written.** Looking back only marks it reviewed.
4. Noting a decision is idempotent: the same key with the same words replays it; with other words,
   or someone else's key, it is `CONFLICT`.

No migration: the live own-row policies suffice.

## Commands

- `wellbeing.journal.write`
- `wellbeing.journal.noteDecision`
- `wellbeing.journal.review`
- `wellbeing.journal.burn`

## Queries

- `wellbeing.journal.entries`
- `wellbeing.journal.decisions`
- `wellbeing.journal.burned`

## Not built

- **Thought records and learning reflections** (`self.saveThoughtRecord`,
  `learningReflections.*`): kept on the phone (PowerSync local tables `thought_records`,
  `learning_reflections`); the server copy was never served and the tables exist in no live
  database.
- **Teachers' own notebook** (`teacher_notes`): belongs here as a writer-only journal; designed
  next with the consolidation work.
- Forgetting an entry: designed next.
