import { Schema, Struct } from "effect"

import {
  AgentChoice as AgentChoiceFull,
  SessionStart as SessionStartFull,
  ToolExecution as ToolExecutionFull,
} from "./plugin-context.ts"
import { HarnessInfo } from "./session-public.ts"

export const SessionStart = SessionStartFull.mapFields((fields) => ({
  ...Struct.pick(fields, ["prompt", "agent", "directory", "parentSessionId", "harness", "provider", "model"]),
  harnesses: Schema.Array(HarnessInfo),
}))

export const AgentChoice = AgentChoiceFull.mapFields(Struct.pick(["directory", "parentSessionId", "prompt", "agent"]))

export const ToolExecution = ToolExecutionFull.mapFields((fields) => ({
  ...Struct.pick(fields, ["tool", "input", "cwd"]),
  session: fields.session.mapFields(Struct.pick(["sessionId", "agent", "directory"])),
}))
