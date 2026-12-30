import { askedLine, type Request, WAITS_FOR_ANSWER } from "@vibest/schema/asked"
import type { Form } from "@vibest/schema/form"

import { fenced } from "./automations.ts"
import { failureLine, isAsking, type VibestAttention, waitingAgents } from "./project-focus.ts"
import { sessionKey, type SessionRef, type VibestSession, type VibestState } from "./vibest-model.ts"

export type { Request }

export interface Asked {
  readonly line: string
  readonly facts?: readonly string[]
  readonly more: string | null
}

export interface OpenRequest extends SessionRef {
  readonly requestId: string
  readonly createdAt: number
}

export interface AgentQuestion {
  readonly agent: VibestSession
  readonly requestId?: string
  readonly environmentId: string
  readonly projectId: string
  readonly updatedAt: number
  readonly summary: string
  readonly facts: readonly string[]
  readonly more: string | null
}

export type Waiting = VibestAttention | AgentQuestion

export const waiting = (
  state: VibestState,
  attention: readonly VibestAttention[],
  requests: readonly OpenRequest[],
  read?: (request: OpenRequest) => Request | undefined,
): Waiting[] => {
  const byAgent = new Map<string, OpenRequest[]>()

  for (const request of requests) {
    const key = sessionKey(request)
    const known = byAgent.get(key)

    if (known) known.push(request)
    else byAgent.set(key, [request])
  }

  const agents = waitingAgents(state, attention, new Set(byAgent.keys())).flatMap((agent) => {
    const { environmentId, projectId, activeAt } = agent.session
    const open = byAgent.get(sessionKey(agent.session)) ?? [undefined]

    return open.map((request): AgentQuestion => {
      const { line, more, facts = [] } = asked(agent, request && read?.(request))

      return {
        agent,
        environmentId,
        projectId,
        updatedAt: request?.createdAt ?? activeAt,
        summary: line,
        more,
        facts,
        ...(request && { requestId: request.requestId }),
      }
    })
  })

  return [...attention, ...agents].sort((a, b) => b.updatedAt - a.updatedAt)
}

const PATCH = /^--- .*\n\+\+\+ /

const askedInForm = (form: Form.Info): Asked => {
  const { description, metadata, facts, fields } = form
  const line = askedLine(form)

  if (metadata.kind === "plan") return { line, facts, more: description || null }

  const more = fields
    .flatMap((field, i) => [
      i ? (field.description ?? "") : "",
      (field.options ?? []).map(({ label }) => `- ${label}`).join("\n"),
    ])
    .filter(Boolean)
    .join("\n\n")

  return { line, facts, more: more || null }
}

export const asked = (agent: VibestSession, request?: Request): Asked => {
  if (!request)
    return {
      line: isAsking(agent) ? WAITS_FOR_ANSWER : (failureLine(agent) ?? "Stopped with an error"),
      more: null,
    }

  if ("fields" in request) return askedInForm(request)

  const { action, facts } = request
  const detail = request.detail.trimEnd()

  return {
    line: askedLine(request, agent.session.directory),
    facts,
    more: detail ? fenced(detail, action === "edit" && PATCH.test(detail) ? "diff" : "") : null,
  }
}
