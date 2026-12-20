import type { Automation } from "@vibest/schema/automation"
import type { VibestAttention } from "@vibest/state/project-focus"
import type { VibestState } from "@vibest/state/vibest-model"

export const HUB_PAGES = ["attention", "automation"] as const

export type HubPage = (typeof HUB_PAGES)[number]

export type HubAutomation = typeof Automation.Info.Encoded & { readonly environmentId: string }

export interface HubData {
  readonly attention: readonly VibestAttention[]
  readonly automations: readonly HubAutomation[]
}

export const hubEnvironments = (state: VibestState): string[] => [
  ...new Set([
    ...(state.localEnvironmentId === null ? [] : [state.localEnvironmentId]),
    ...state.environments.filter((e) => e.status === "connected").map((e) => e.environmentId),
  ]),
]

export const hubCounts = (data: HubData | null) => ({
  attention: data?.attention.length ?? 0,
  automation: data?.automations.filter((a) => a.status === "active").length ?? 0,
})
