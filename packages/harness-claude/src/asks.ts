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

export const subagentCallOf = (
  asked: ReadonlyMap<string, Asked>,
  subagentCalls: ReadonlyMap<string, SubagentCall>,
  request: Asked & { readonly agent_id?: string },
) => {
  const input = JSON.stringify(request.tool_input)

  return [...subagentCalls].find(([id, { agentId }]) => {
    const call = asked.get(id)

    return (
      agentId === request.agent_id && call?.tool_name === request.tool_name && JSON.stringify(call.tool_input) === input
    )
  })?.[1]
}

export const answerable = async <T>(
  subagentCalls: Map<string, SubagentCall>,
  agentId: string,
  toolUseId: string,
  run: () => Promise<T>,
) => {
  let answer = (_decision: PermissionRequestDecision) => {}
  const answered = new Promise<PermissionRequestDecision>((resolve) => (answer = resolve))
  const call: SubagentCall = { agentId, answer }
  subagentCalls.set(toolUseId, call)
  const inTerminal = run()
  const decision = await Promise.race([answered, inTerminal.then(() => undefined)])

  if (decision === undefined) return inTerminal
  call.decision = decision

  return run()
}

type Verdict = EventResult<"tool.judge">

const DANGEROUS_REMOVAL = /dangerous r(m|emoval)/i

const PARTS = /parts require approval: (.+)$/s

export const judged = async (
  reason: string | undefined,
  reasonFor: (command: string) => Promise<string | undefined>,
  classify: () => Promise<Verdict>,
): Promise<Verdict> => {
  const verdict = await classify()

  if (verdict.decision === "deny" && verdict.plugin !== undefined) return verdict

  const parts = PARTS.exec(reason ?? "")?.[1]?.split(", ") ?? []
  const reasons = [reason, ...(await Promise.all(parts.map(reasonFor)))]
  const removal = reasons.find((each) => each !== undefined && DANGEROUS_REMOVAL.test(each))

  if (removal !== undefined) return { decision: "ask", reason: removal }

  return verdict.decision === "deny" ? { ...verdict, decision: "ask" } : verdict
}
