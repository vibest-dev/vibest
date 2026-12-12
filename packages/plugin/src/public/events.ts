import { Session } from "@vibest/schema/session"
import { Schema, Struct } from "effect"

import { AgentChoice, SessionStart, ToolExecution } from "../domain.ts"

export const StartBefore = SessionStart.mapFields((fields) => ({
  ...Struct.pick(fields, ["prompt", "agent", "directory", "parentSessionId", "harness", "provider", "model"]),
  harnesses: Schema.Array(Session.HarnessInfo.mapFields(Struct.pick(["harnessId", "status"]))),
}))

export const StartWrites = StartBefore.mapFields(Struct.pick(["prompt", "harness", "provider", "model"]))

export const ChooseBefore = AgentChoice.mapFields(Struct.pick(["directory", "parentSessionId", "prompt", "agent"]))

export const ChooseWrites = ChooseBefore.mapFields(Struct.pick(["agent"]))

export const ExecuteBefore = ToolExecution.mapFields((fields) => ({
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
