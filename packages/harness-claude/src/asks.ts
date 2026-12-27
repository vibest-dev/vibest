import type { EventResult, PermissionRequestDecision } from "claude-code"

import { type Json, member } from "./json.ts"

export type Asked = { readonly tool_name: string; readonly tool_input: unknown; readonly reason?: string | undefined }

export type SubagentCall = {
  readonly agentId: string
  readonly answer: (decision: PermissionRequestDecision) => void
  decision?: PermissionRequestDecision
  ran?: true
}

export const isDecision = (
  value: Json | undefined,
): value is PermissionRequestDecision & { readonly [key: string]: Json } =>
  member(value, "behavior") === "allow" || member(value, "behavior") === "deny"

type Verdict = EventResult<"tool.judge">

const DANGEROUS_REMOVAL = /dangerous r(m|emoval)/i

export const judged = async (reason: string | undefined, classify: () => Promise<Verdict>): Promise<Verdict> => {
  if (reason !== undefined && DANGEROUS_REMOVAL.test(reason)) return { decision: "ask", reason }
  const verdict = await classify()

  return verdict.decision === "deny" && verdict.plugin === undefined ? { ...verdict, decision: "ask" } : verdict
}
