import type { Attention } from "@vibest/schema/attention"
import type { Automation } from "@vibest/schema/automation"
import { type OpenRequest, type Request, waiting } from "@vibest/state/asked"
import type { HubAutomation } from "@vibest/state/automations"
import { isAsking, type VibestAttention, waitingAgents } from "@vibest/state/project-focus"
import { sameSession, sessionKey, type SessionRef, type VibestState } from "@vibest/state/vibest-model"
import { applyLists, emptyState, type Item, type Lists } from "@vibest/state/watch-state"

type ListRequests = (session: SessionRef) => Promise<readonly Request[]>

export const readRequests = async (
  session: SessionRef & { readonly activeAt: number },
  read: ListRequests,
  known: readonly OpenRequest[],
) => {
  const requests = await read(session).catch((): null => null)

  if (!requests) return { status: "failed" as const, refs: known.filter((ref) => sameSession(ref, session)), requests }
  const { environmentId, sessionId, activeAt } = session
  const refs = requests.map(({ id }) => ({ environmentId, sessionId, requestId: id, createdAt: activeAt }))

  return { status: "ready" as const, refs, requests }
}

export const openRequests = async (
  environmentId: string,
  sessions: Lists["sessions"],
  statuses: Lists["statuses"],
  read: ListRequests,
  known: readonly OpenRequest[] = [],
): Promise<OpenRequest[]> => {
  const state = applyLists(
    emptyState(""),
    environmentId,
    { sessions, statuses, projects: [], harnesses: [] },
    Date.now(),
  )

  const pending = new Set(known.map(sessionKey))

  const agents = waitingAgents(state, [], pending).filter(
    (agent) => isAsking(agent) || pending.has(sessionKey(agent.session)),
  )

  const lists = await Promise.all(agents.map(({ session }) => readRequests(session, read, known)))

  return lists.flatMap((list) => list.refs)
}

export const HUB_PAGES = ["attention", "automation"] as const

export type HubPage = (typeof HUB_PAGES)[number]

export interface HubData {
  readonly requests: readonly OpenRequest[]
  readonly attention: readonly VibestAttention[]
  readonly automations: readonly HubAutomation[]
}

export interface HubView extends Omit<HubData, "requests"> {
  readonly revision: number
}

export interface HubLists {
  readonly requests?: readonly OpenRequest[]
  readonly attention: readonly (typeof Attention.Info.Encoded)[]
  readonly automations: readonly (typeof Automation.Info.Encoded)[]
}

export const NO_HUB: HubData = { attention: [], automations: [], requests: [] }

export interface HubCounts {
  readonly attention: number
  readonly automation: number
  readonly projects: Readonly<Record<string, number>>
}

const newestFirst = (attention: readonly VibestAttention[]): VibestAttention[] =>
  [...attention].sort((a, b) => b.updatedAt - a.updatedAt)

const without = (hub: HubData, environmentId: string): HubData => ({
  requests: hub.requests.filter((item) => item.environmentId !== environmentId),
  attention: hub.attention.filter((item) => item.environmentId !== environmentId),
  automations: hub.automations.filter((item) => item.environmentId !== environmentId),
})

export const hubInventory = (
  hub: HubData,
  inventory: {
    readonly environmentId: string
    readonly data: readonly { readonly environmentId: string }[]
  },
): HubData => {
  const known = new Set([inventory.environmentId, ...inventory.data.map((e) => e.environmentId)])

  return {
    requests: hub.requests.filter((item) => known.has(item.environmentId)),
    attention: hub.attention.filter((item) => known.has(item.environmentId)),
    automations: hub.automations.filter((item) => known.has(item.environmentId)),
  }
}

export const hubListed = (hub: HubData, environmentId: string, lists: HubLists): HubData => {
  const kept = without(hub, environmentId)

  return {
    requests: [...kept.requests, ...(lists.requests ?? [])],
    attention: newestFirst([...kept.attention, ...lists.attention.map((item) => ({ ...item, environmentId }))]),
    automations: [...kept.automations, ...lists.automations.map((item) => ({ ...item, environmentId }))],
  }
}

export const hubEvent = (hub: HubData, event: Item): HubData => {
  switch (event.type) {
    case "permission.asked":
    case "form.created":
    case "permission.replied":
    case "form.replied":
    case "form.cancelled": {
      const { environmentId, createdAt, data } = event

      const requestId =
        "permission" in data
          ? data.permission.id
          : "form" in data
            ? data.form.id
            : "requestId" in data
              ? data.requestId
              : data.formId

      const request = { environmentId, sessionId: data.sessionId, requestId, createdAt }
      const requests = hub.requests.filter((each) => each.requestId !== requestId || !sameSession(each, request))

      if (event.type === "permission.asked" || event.type === "form.created") requests.push(request)

      return { ...hub, requests }
    }

    case "attention.updated": {
      const item = { ...event.data.attention, environmentId: event.environmentId }

      const others = hub.attention.filter(
        (each) => each.environmentId !== item.environmentId || each.attentionId !== item.attentionId,
      )

      return { ...hub, attention: item.resolvedAt === null ? newestFirst([...others, item]) : others }
    }

    case "automation.updated": {
      const item = { ...event.data.automation, environmentId: event.environmentId }

      const same = (each: HubAutomation) =>
        each.environmentId === item.environmentId && each.automationId === item.automationId

      return {
        ...hub,
        automations: hub.automations.some(same)
          ? hub.automations.map((each) => (same(each) ? item : each))
          : [...hub.automations, item],
      }
    }

    case "automation.removed":
      return {
        ...hub,
        automations: hub.automations.filter(
          (each) => each.environmentId !== event.environmentId || each.automationId !== event.data.automationId,
        ),
      }
    case "environment.removed":
      return without(hub, event.data.environmentId)
    default:
      return hub
  }
}

export const hubCounts = (hub: HubData, state: VibestState): HubCounts => {
  const items = waiting(state, hub.attention, hub.requests)
  const projects: Record<string, number> = {}

  for (const { environmentId, projectId } of items) {
    const key = `${environmentId}:${projectId}`

    projects[key] = (projects[key] ?? 0) + 1
  }

  return {
    attention: items.length,
    automation: hub.automations.filter((a) => a.status === "active").length,
    projects,
  }
}
