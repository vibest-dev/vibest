import { run, setShared, shared } from "herdr"

import { RIGHT_STACK } from "./layout-tree.ts"

export type InspectorTab = "agents" | "tasks" | "notes"

export type PanelTab = InspectorTab | "files" | "changes"

export interface PanelBadges {
  readonly agents: number
  readonly tasks: number
  readonly attention: number
  readonly notes: number
}

const TAB = "vibest.inspector-tab"
const BADGES = "vibest.inspector-badges"
const REFRESH = "vibest.inspector-refresh"

export const inspectorTab = (): InspectorTab => {
  const tab = String(shared(TAB) ?? "")

  return tab === "tasks" || tab === "notes" ? tab : "agents"
}

export const shownPanelTab = (stackChild: string | undefined): PanelTab =>
  stackChild === "files" || stackChild === "changes" ? stackChild : inspectorTab()

export const showPanelTab = (tab: PanelTab): void => {
  if (tab === "files" || tab === "changes") return run("layout.select", { stack: RIGHT_STACK, child: tab })

  setShared(TAB, tab)
  run("layout.select", { stack: RIGHT_STACK, child: "agents" })
}

const noBadges: PanelBadges = { agents: 0, tasks: 0, attention: 0, notes: 0 }

export const panelBadges = (): PanelBadges => {
  const raw = String(shared(BADGES) ?? "")

  if (raw === "") return noBadges

  const badges: PanelBadges = JSON.parse(raw)

  return badges
}

export const publishBadges = (badges: PanelBadges): void => {
  const raw = JSON.stringify(badges)

  if (raw !== String(shared(BADGES) ?? "")) setShared(BADGES, raw)
}

export const askRefresh = (): void => {
  setShared(REFRESH, String(Date.now()))
}

export const refreshAsked = (): string => String(shared(REFRESH) ?? "")
