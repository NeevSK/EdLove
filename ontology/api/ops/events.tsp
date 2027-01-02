// ops.events, written top down from its card (docs/architecture/domains/ops/events.md): what a
// school plans for a day, for the whole school or one grade class. Before 6 Nov teachers and
// principals planned these through the Plan & Bridge server (planBridge.createEvent/listEvents);
// notices about an event go out through community.notices. Models come from the ontology.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** A school's calendar. */
namespace Ops.Events;

/** The event ends before it starts. */
alias EventDates = Problem<"EVENT_DATES">;
/** A teacher plans only for a grade class they are assigned to; only the principal plans for the whole school. */
alias NotYourClass = Problem<"NOT_YOUR_CLASS">;
/** The event was cancelled; nothing more changes in it. */
alias EventCancelled = Problem<"EVENT_CANCELLED">;

/** An event on the school's calendar. */
model CalendarEventView {
  ...SchoolEvent;

  /** What kind of event it is (sports, exam, meeting, holiday...). */
  type: string;

  description: string | null;

  /** The grade class it is for, or null for the whole school. */
  gradeClassId: Id | null;

  startsAt: offsetDateTime;
  endsAt: offsetDateTime | null;

  /** How many days before it its notice should go out, if one should. */
  noticeLeadDays: int32 | null;

  /** Who planned it. */
  plannedById: Id | null;

  cancelledAt: offsetDateTime | null;
}

/** Events in time order. */
model Calendar {
  items: CalendarEventView[];
  nextCursor: string | null;
}

/** What is coming at the bond's school, for the caller: the school's events and their classes'. */
@capability("ops.events.calendar")
@query
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@delegable("run")
@offline
@rate("read")
op calendar(
  gradeClassId?: Id,

  /** From when (default: a day ago). */
  from?: offsetDateTime,

  includeCancelled?: boolean,
  cursor?: string,
  @minValue(1) @maxValue(100) limit?: int32,
): Calendar | BadCursor;

/** A teacher plans an event for a class they teach; the principal for any class or the whole school. */
@capability("ops.events.plan")
@step("event.plan")
@command
@idempotent
@requiresBond("SCHOOL", #["teacher", "principal"])
@delegable("propose")
@rate("write")
op plan(
  gradeClassId?: Id,
  @minLength(1) @maxLength(200) title: string,
  @minLength(1) @maxLength(40) type: string,
  @maxLength(5000) description?: string,
  startsAt: offsetDateTime,
  endsAt?: offsetDateTime,
  @minValue(0) @maxValue(60) noticeLeadDays?: int32,
): CalendarEventView | EventDates | NotYourClass | NotFound;

/** Whoever may plan for its class changes an event: its title, kind, words or times. */
@capability("ops.events.change")
@edits("SchoolEvent")
@command
@idempotent
@requiresBond("SCHOOL", #["teacher", "principal"])
@rate("write")
op change(
  eventId: Id,
  @minLength(1) @maxLength(200) title?: string,
  @minLength(1) @maxLength(40) type?: string,
  @maxLength(5000) description?: string | null,
  startsAt?: offsetDateTime,
  endsAt?: offsetDateTime | null,
  @minValue(0) @maxValue(60) noticeLeadDays?: int32 | null,
): CalendarEventView | EventDates | NotYourClass | NotFound | EventCancelled;

/** Whoever may plan for its class cancels an event. It is kept, marked cancelled. */
@capability("ops.events.cancel")
@edits("SchoolEvent")
@command
@idempotent
@requiresBond("SCHOOL", #["teacher", "principal"])
@rate("write")
op cancel(eventId: Id): CalendarEventView | NotYourClass | NotFound | EventCancelled;
