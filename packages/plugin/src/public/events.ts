import { PluginContext, Session } from "@vibest/schema"
import { Struct } from "effect"

export const StartBefore = PluginContext.SessionStart

export const StartWrites = StartBefore.mapFields(Struct.pick(["prompt", "harness", "provider", "model"]))

export const ChooseBefore = PluginContext.AgentChoice

export const ChooseWrites = ChooseBefore.mapFields(Struct.pick(["agent"]))

export const ExecuteBefore = PluginContext.ToolExecution

export const SessionInfo = Session.Info

export const SendInput = Session.SendInput
