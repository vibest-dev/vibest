import { Schema, Struct } from "effect"

import {
  AgentChoice,
  IssueRef,
  SessionCarrier,
  SessionStart as SessionStartFull,
  StopInput,
  ToolExecution,
} from "./plugin-context.ts"
import { SessionEvent } from "./session-event.ts"
import { Session } from "./session.ts"

export * as PluginPublic from "./plugin-public.ts"

export const SendInput = Session.SendInput.mapFields((fields) => ({
  ...Struct.pick(fields, ["text"]),
  ...Struct.pick(SessionEvent.InboxEnqueued.data.fields, ["requestId"]),
}))

export type SendInput = typeof SendInput.Type

export { AgentChoice, IssueRef, SessionCarrier, StopInput, ToolExecution }

export const SessionStart = SessionStartFull.mapFields((fields) => ({
  ...Struct.pick(fields, ["prompt", "agent", "directory", "parentSessionId", "harness", "provider", "model"]),
  harnesses: Schema.Array(Session.HarnessInfo.mapFields(Struct.pick(["harnessId", "status"]))),
}))

export const StartWrites = SessionStart.mapFields(Struct.pick(["prompt", "harness", "provider", "model"]))

export const Choose = AgentChoice.mapFields(Struct.pick(["directory", "parentSessionId", "prompt", "agent"]))

export const ChooseWrites = Choose.mapFields(Struct.pick(["agent"]))

export const Execute = ToolExecution.mapFields((fields) => ({
  ...Struct.pick(fields, ["tool", "input", "cwd"]),
  session: fields.session.mapFields(Struct.pick(["sessionId", "agent", "directory"])),
}))

export const SessionInfo = Session.Info.mapFields(
  Struct.pick([
    "sessionId",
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
