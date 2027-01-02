// community.conversations, people writing to each other, written top down from its card
// (docs/architecture/domains/community/conversations.md): direct conversations between two
// people who share a school, and a group's chat for its active members. A message taken back is
// kept, ended, and its words are shown to no one.
// Models come from the ontology through ontology/generated/models.tsp.
import "../lib/gurudevi.tsp";
import "../../generated/models.tsp";

using Gurudevi;
using Gurudevi.Ontology;

/** Direct conversations and group chats in a school. */
namespace Community.Conversations;

/** A conversation needs someone other than the caller. */
alias Self = Problem<"SELF">;
/** One of the two has blocked the other. */
alias Blocked = Problem<"BLOCKED">;
/** The message was already taken back. */
alias Removed = Problem<"REMOVED">;

/**
 * A direct conversation as one of its two people sees it: the ontology's Conversation, named by
 * the other person.
 */
model ConversationView {
  id: Id;

  /** The other person. */
  personId: Id;

  displayName: string;

  /** The newest words in it, or null (none yet, or taken back). */
  lastMessage: string | null;

  /** When the newest message was sent, or null. */
  lastAt: offsetDateTime | null;

  /** When it was opened. */
  validFrom: offsetDateTime;
}

/** The caller's conversations, most recently used first. */
model Conversations {
  items: ConversationView[];
  nextCursor: string | null;
}

/**
 * A message as its readers see it: the ontology's DirectMessage or GroupMessage, with exactly
 * one of conversationId and groupId.
 */
model MessageView {
  id: Id;
  conversationId: Id | null;
  groupId: Id | null;
  authorId: Id;
  authorName: string;

  /** The words, or null once taken back. */
  content: string | null;

  /** When it was sent. */
  validFrom: offsetDateTime;
}

/** Messages, newest first. */
model Messages {
  items: MessageView[];
  nextCursor: string | null;
}

/** The caller's direct conversations. */
@capability("community.conversations.list")
@query
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@delegable("run")
@offline
@rate("read")
op list(cursor?: string, @minValue(1) @maxValue(50) limit?: int32): Conversations | BadCursor;

/**
 * Starts writing to someone at the caller's school, or finds the conversation already open.
 * Someone who holds no active bond with that school is refused as FORBIDDEN, like any other
 * person the caller may not reach.
 */
@capability("community.conversations.open")
@step("conversation.open")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op open(personId: Id): ConversationView | Self | Blocked;

/** A conversation's messages, for its two people. */
@capability("community.conversations.messages")
@query
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@delegable("run")
@offline
@rate("read")
op messages(conversationId: Id, cursor?: string, @minValue(1) @maxValue(100) limit?: int32): Messages | BadCursor;

/** One of the two writes to the other. */
@capability("community.conversations.send")
@step("message.send")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op send(conversationId: Id, @minLength(1) @maxLength(4000) content: string): MessageView | Blocked;

/** Its author takes a direct message back; it is kept, ended. */
@capability("community.conversations.unsend")
@edits("DirectMessage")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op unsend(messageId: Id): MessageView | Removed;

/** A group's chat, for its active members. */
@capability("community.conversations.groupMessages")
@query
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@delegable("run")
@offline
@rate("read")
op groupMessages(groupId: Id, cursor?: string, @minValue(1) @maxValue(100) limit?: int32): Messages | BadCursor;

/** A member says something in the group's chat. */
@capability("community.conversations.sendToGroup")
@step("group_message.send")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op sendToGroup(groupId: Id, @minLength(1) @maxLength(4000) content: string): MessageView;

/** Its author, or an admin of the group, takes a group message back; it is kept, ended. */
@capability("community.conversations.unsendInGroup")
@edits("GroupMessage")
@command
@idempotent
@requiresBond("SCHOOL", #["student", "teacher", "principal"])
@rate("write")
op unsendInGroup(messageId: Id): MessageView | Removed;
