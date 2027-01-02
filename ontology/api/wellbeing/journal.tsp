// wellbeing.journal, written top down from its card (docs/architecture/domains/wellbeing/journal.md):
// what a person writes for themselves (journal entries, decisions to look back on) and what they
// burn to let go. Each operation acts as the caller's own account, so none needs a bond; only the
// writer ever reads it (Neev's rule on personal notes).
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** A person's own journal. */
namespace Wellbeing.Journal;

/** A journal entry as its writer sees it. */
model JournalEntryView {
  ...JournalEntry;
}

/** The caller's journal, newest first. */
model JournalEntries {
  items: JournalEntryView[];
  nextCursor: string | null;
}

/** A decision as its writer sees it. */
model DecisionView {
  ...DecisionEntry;

  /** Why, in their words. */
  context: string | null;

  /** They have looked back on it. */
  reviewed: boolean;
}

/** The caller's decisions, newest first. */
model Decisions {
  items: DecisionView[];
  nextCursor: string | null;
}

/** That something was burned; never what. */
model LetGoView {
  ...LetGo;
}

/** What the caller has burned, newest first: when, never what. */
model LetGoes {
  items: LetGoView[];
  nextCursor: string | null;
}

/** The caller writes in their journal. Nobody else ever reads it. */
@capability("wellbeing.journal.write")
@step("journal.write")
@command
@offline
@rate("write")
op write(@minLength(1) @maxLength(20000) content: string): JournalEntryView;

/** The caller's journal entries. */
@capability("wellbeing.journal.entries")
@query
@offline
@rate("read")
op entries(cursor?: string, @minValue(1) @maxValue(50) limit?: int32): JournalEntries | BadCursor;

/** The caller notes a decision, and why, to look back on later. */
@capability("wellbeing.journal.noteDecision")
@step("decision.note")
@command
@idempotent
@offline
@rate("write")
op noteDecision(@minLength(1) @maxLength(2000) decision: string, @maxLength(5000) context?: string): DecisionView;

/** The caller's decisions. */
@capability("wellbeing.journal.decisions")
@query
@offline
@rate("read")
op decisions(reviewed?: boolean, cursor?: string, @minValue(1) @maxValue(50) limit?: int32): Decisions | BadCursor;

/** The caller has looked back on a decision. The words stay as written. */
@capability("wellbeing.journal.review")
@edits("DecisionEntry")
@command
@rate("write")
op review(decisionId: Id): DecisionView | NotFound;

/**
 * The caller burns something they wrote, to let it go. The words never leave the phone; only that
 * it was burned, and when, is kept.
 */
@capability("wellbeing.journal.burn")
@step("journal.burn")
@command
@offline
@rate("write")
op burn(): LetGoView;

/** When the caller burned things. */
@capability("wellbeing.journal.burned")
@query
@rate("read")
op burned(cursor?: string, @minValue(1) @maxValue(50) limit?: int32): LetGoes | BadCursor;
