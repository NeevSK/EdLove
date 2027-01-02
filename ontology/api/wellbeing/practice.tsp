// wellbeing.practice, written top down from its card (docs/architecture/domains/wellbeing/practice.md):
// small daily practices. For now, the day's thought the platform chose for everyone.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** Daily practice. */
namespace Wellbeing.Practice;

/** What kind of thought it is. */
enum ThoughtKind {
  motivation,
  did_you_know,
}

/** One of the day's thoughts. */
model DailyThoughtView {
  ...DailyThought;
  kind: ThoughtKind;

  /** Who said it, when it is a quote. */
  author: string | null;

  /** The day it is for (yyyy-mm-dd). */
  date: plainDate;
}

/** The day's thoughts: at most one of each kind. */
model Today {
  motivation: DailyThoughtView | null;
  didYouKnow: DailyThoughtView | null;
}

/** The day's thoughts for everyone, for the caller's date (Sri Lanka time unless given). */
@capability("wellbeing.practice.today")
@query
@offline
@rate("read")
op today(date?: plainDate): Today;
