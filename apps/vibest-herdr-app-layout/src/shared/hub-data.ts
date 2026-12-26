import type { Attention } from "@vibest/schema/attention"
import type { Automation } from "@vibest/schema/automation"
import type { HubAutomation } from "@vibest/state/automations"
import { type VibestAttention, waitingAgents } from "@vibest/state/project-focus"
import type { VibestState } from "@vibest/state/vibest-model"
import type { Item } from "@vibest/state/watch-state"

export const HUB_PAGES = ["attention", "automation"] as const

export type HubPage = (typeof HUB_PAGES)[number]

export interface HubData {
  readonly attention: readonly VibestAttention[]
  readonly automations: readonly HubAutomation[]
}

export interface HubLists {
  readonly attention: readonly (typeof Attention.Info.Encoded)[]
  readonly automations: readonly (typeof Automation.Info.Encoded)[]
}

export const NO_HUB: HubData = { attention: [], automations: [] }

export interface HubCounts {
  readonly attention: number
  readonly automation: number
}

const newestFirst = (attention: readonly VibestAttention[]): VibestAttention[] =>
  [...attention].sort((a, b) => b.updatedAt - a.updatedAt)

const without = (hub: HubData, environmentId: string): HubData => ({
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
    attention: hub.attention.filter((item) => known.has(item.environmentId)),
    automations: hub.automations.filter((item) => known.has(item.environmentId)),
  }
}

export const hubListed = (hub: HubData, environmentId: string, lists: HubLists): HubData => {
  const kept = without(hub, environmentId)

  return {
    attention: newestFirst([...kept.attention, ...lists.attention.map((item) => ({ ...item, environmentId }))]),
    automations: [...kept.automations, ...lists.automations.map((item) => ({ ...item, environmentId }))],
  }
}

export const hubEvent = (hub: HubData, event: Item): HubData => {
  switch (event.type) {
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

export const hubCounts = (hub: HubData, state: VibestState): HubCounts => ({
  attention: hub.attention.length + waitingAgents(state, hub.attention).length,
  automation: hub.automations.filter((a) => a.status === "active").length,
})
