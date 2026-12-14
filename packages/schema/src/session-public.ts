import { Struct } from "effect"

import { SessionEvent } from "./session-event.ts"
import { Session } from "./session.ts"

export { Id } from "./session-id.ts"

export const Info = Session.Info.mapFields(
  Struct.pick([
    "sessionId",
    "environmentId",
    "projectId",
    "parentSessionId",
    "title",
    "agent",
    "harness",
    "provider",
    "model",
    "directory",
    "state",
    "execution",
    "createdAt",
    "activeAt",
  ]),
)

export type Info = typeof Info.Type

export const HarnessInfo = Session.HarnessInfo.mapFields(Struct.pick(["harnessId", "status"]))

export type HarnessInfo = typeof HarnessInfo.Type

export const SendInput = Session.SendInput.mapFields((fields) => ({
  ...Struct.pick(fields, ["text"]),
  ...Struct.pick(SessionEvent.InboxEnqueued.data.fields, ["requestId"]),
}))

export type SendInput = typeof SendInput.Type

export const Status = Session.Status.mapFields(
  Struct.pick(["sessionId", "environmentId", "status", "finishedTurns", "git"]),
)

export type Status = typeof Status.Type
