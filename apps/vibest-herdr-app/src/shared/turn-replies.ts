import type { Event } from "@vibest/schema/event"
import type { SessionEvent } from "@vibest/schema/session-event"

import type { TurnReply } from "./vibest-model.ts"

type TurnEndedEvent =
  | SessionEvent.ExecutionSucceeded
  | SessionEvent.ExecutionFailed
  | SessionEvent.ExecutionInterrupted
  | SessionEvent.ExecutionUnresolved

type TurnEnded = Event.Stored & { readonly data: TurnEndedEvent["data"] }

const TURN_ENDED: ReadonlySet<string> = new Set<TurnEndedEvent["type"]>([
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.execution.unresolved",
])

const isTurnEnded = (event: Event.Stored): event is TurnEnded => TURN_ENDED.has(event.type)

export const turnReplyOf = (event: Event.Stored): TurnReply | null => {
  const reply = isTurnEnded(event) ? (event.data.reply ?? "") : ""

  return reply.trim() === "" ? null : { id: event.eventId, created: event.createdAt, reply }
}
