import type { Request } from "@vibest/schema/request"

import { fenced } from "./automations.ts"
import { artifactHeading } from "./issues.ts"
import { failureLine, isAsking, type VibestAttention, waitingAgents } from "./project-focus.ts"
import { sessionKey, type VibestSession, type VibestState } from "./vibest-model.ts"

export interface Asked {
  readonly line: string
  readonly facts?: readonly string[]
  readonly more: string | null
}

export interface AgentQuestion {
  readonly agent: VibestSession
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
  request: (key: string, agent: VibestSession) => Request.Asked | undefined,
): Waiting[] => {
  const agents = waitingAgents(state, attention).map((agent): AgentQuestion => {
    const { environmentId, projectId, activeAt } = agent.session

    const {
      line,
      more,
      facts = [],
    } = asked(agent, isAsking(agent) ? request(sessionKey(agent.session), agent) : undefined)

    return { agent, environmentId, projectId, updatedAt: activeAt, summary: line, more, facts }
  })

  return [...attention, ...agents].sort((a, b) => b.updatedAt - a.updatedAt)
}

export const asked = (agent: VibestSession, request?: Request.Asked): Asked => {
  if (!isAsking(agent)) return { line: failureLine(agent) ?? "Stopped with an error", more: null }

  if (!request) return { line: "Waits for your answer", more: null }

  switch (request.type) {
    case "plan": {
      const heading = artifactHeading(request.plan)

      return { line: heading ? `Plan: ${heading}` : "Plan", facts: request.facts, more: request.plan || null }
    }

    case "question": {
      const more = request.questions
        .flatMap(({ question, options }, i) => [i ? question : "", options.map(({ label }) => `- ${label}`).join("\n")])
        .filter(Boolean)
        .join("\n\n")

      return { line: request.questions[0]?.question ?? "Question", more: more || null }
    }

    case "permission": {
      const folder = agent.session.directory + "/"
      const title = request.title.startsWith(folder) ? request.title.slice(folder.length) : request.title

      const tool = request.toolName.replace(/^mcp__(.+?)__(.+)$/, (_, server: string, name: string) =>
        `${server}: ${name}`.replaceAll("_", " "),
      )

      const line = !title ? tool : request.kind === "other" ? `${tool} · ${title}` : title
      const detail = request.detail.trimEnd()

      return { line, facts: request.facts, more: detail ? fenced(detail, request.kind === "edit" ? "diff" : "") : null }
    }
  }
}
