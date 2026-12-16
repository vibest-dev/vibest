import { Schema, Struct } from "effect"

import {
  AgentChoice as AgentChoiceFull,
  SessionStart as SessionStartFull,
  ToolExecution as ToolExecutionFull,
} from "./plugin-context.ts"
import { HarnessInfo } from "./session-public.ts"

export const SessionStart = SessionStartFull.mapFields((fields) => ({
  ...Struct.pick(fields, ["prompt", "files", "agent", "directory", "parentSessionId", "harness", "provider", "model"]),
  harnesses: Schema.Array(HarnessInfo),
}))

export interface SessionStart extends Schema.Schema.Type<typeof SessionStart> {}

export const AgentChoice = AgentChoiceFull.mapFields(Struct.pick(["directory", "parentSessionId", "prompt", "agent"]))

export interface AgentChoice extends Schema.Schema.Type<typeof AgentChoice> {}

export const ToolExecution = ToolExecutionFull.mapFields((fields) => ({
  ...Struct.pick(fields, ["tool", "input", "cwd"]),
  session: fields.session.mapFields(Struct.pick(["sessionId", "agent", "directory"])),
}))

export interface ToolExecution extends Schema.Schema.Type<typeof ToolExecution> {}
