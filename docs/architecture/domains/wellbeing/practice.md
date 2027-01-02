---
title: "Wellbeing · Practice"
status: "admitted"
owner: "Naveen"
created: 2027-01-02
updated: 2027-01-02
author: "Naveen"
scribe: "Claude"
tags: [architecture, domains, wellbeing, practice, card]
---

# Wellbeing · Practice

`wellbeing.practice` owns small daily practices. For now: the day's thought the platform chose
for everyone (`public.daily_content`, ontology `DailyThought`), a motivation and a did-you-know.

Spec: `ontology/api/wellbeing/practice.tsp`. Before 6 Nov the Self room and the classroom
overview called `dailyContent.getTodaysContent`.

## Invariants

1. Everyone signed in reads the same thoughts for a date; the platform writes them (no API).
2. The day is Sri Lanka's (Asia/Colombo) unless the phone gives its own date.

## Queries

- `wellbeing.practice.today`
