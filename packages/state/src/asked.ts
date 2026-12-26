import type { Form } from "@vibest/schema/form"
import type { Permission } from "@vibest/schema/permission"

import { fenced } from "./automations.ts"
import { artifactHeading } from "./issues.ts"
import { failureLine, isAsking, type VibestAttention, waitingAgents } from "./project-focus.ts"
import { sessionKey, type VibestSession, type VibestState } from "./vibest-model.ts"

export type Request = Permission.Info | Form.Info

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
  request: (key: string, agent: VibestSession) => Request | undefined,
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

const KINDS = ["command", "edit", "read", "search", "web", "agent"]

const askedInForm = ({ title, description, metadata, facts, fields }: Form.Info): Asked => {
  if (metadata.kind === "plan") {
    const heading = artifactHeading(description ?? "")

    return { line: heading ? `${title}: ${heading}` : title, facts, more: description || null }
  }

  const more = fields
    .flatMap((field, i) => [
      i ? (field.description ?? "") : "",
      (field.options ?? []).map(({ label }) => `- ${label}`).join("\n"),
    ])
    .filter(Boolean)
    .join("\n\n")

  return { line: fields[0]?.description ?? title, facts, more: more || null }
}

export const asked = (agent: VibestSession, request?: Request): Asked => {
  if (!isAsking(agent)) return { line: failureLine(agent) ?? "Stopped with an error", more: null }

  if (!request) return { line: "Waits for your answer", more: null }

  if ("fields" in request) return askedInForm(request)

  const { action, facts } = request
  const folder = agent.session.directory + "/"
  const title = request.title.startsWith(folder) ? request.title.slice(folder.length) : request.title

  const tool = action.replace(/^mcp__(.+?)__(.+)$/, (_, server: string, name: string) =>
    `${server}: ${name}`.replaceAll("_", " "),
  )

  const line = !title ? tool : KINDS.includes(action) ? title : `${tool} · ${title}`
  const detail = request.detail.trimEnd()

  return { line, facts, more: detail ? fenced(detail, action === "edit" ? "diff" : "") : null }
}
