import type { ProjectGroup } from "@vibest/state/project-groups"
import type { SessionRef, VibestSession } from "@vibest/state/vibest-model"

import { harnessTitle, harnessVisual } from "./harness-visual.ts"

export const TAB_PREFIX = "vibest-"
export const LEGACY_SPACE = "vibest-projects"

export const local = (id: string): string => id.slice(id.indexOf("/") + 1)

export const projectSpace = (projectId: string): string => `${TAB_PREFIX}${projectId}`

export const isProjectSpace = (id: string): boolean => local(id).startsWith(TAB_PREFIX)

export const viewBelowHub = (
  pageKey: string | null,
  spaces: readonly { readonly id: string; readonly active: boolean }[],
): "project" | "space" => {
  if (pageKey !== null) return "project"

  const active = spaces.find((s) => s.active)

  return active !== undefined && isProjectSpace(active.id) ? "project" : "space"
}

export const isProjectTab = (tab: string | null | undefined): boolean => local(tab ?? "").startsWith(TAB_PREFIX)

export const moveCommand = (
  space: { readonly id: string; readonly folder: string; readonly tabs: readonly { readonly panes: number }[] },
  terminal: string,
) =>
  !isProjectSpace(space.id) && space.tabs.length === 1 && space.tabs[0]?.panes === 1
    ? (["tab.new", { space: space.id, folder: space.folder, focus: false }] as const)
    : (["terminal.park", { terminal }] as const)

export interface PeekedSession {
  readonly sessionId: string
  readonly projectId: string
  readonly parent: string | null
}

export const opensByPeek = (pane: UpkeepPane | undefined, spaceId: string | undefined, s: PeekedSession): boolean =>
  pane === undefined ||
  (s.parent !== null &&
    local(spaceId ?? "") === projectSpace(s.projectId) &&
    local(pane.tab) === `${TAB_PREFIX}${s.sessionId}`)

export interface UpkeepSpace {
  readonly id: string
  readonly name: string
  readonly tabs: readonly { readonly id: string; readonly name: string }[]
}

export interface UpkeepPane {
  readonly tab: string
  readonly terminal: string | null
}

export const nativeTabTitle = (s: VibestSession, tops: readonly VibestSession[]): string => {
  const { title, harness } = s.session

  const shared =
    s.parent === null &&
    tops.some(
      (top) =>
        top.session.environmentId === s.session.environmentId &&
        top.session.title === title &&
        top.session.harness !== harness,
    )

  return shared ? harnessTitle(title, harnessVisual(harness, [])) : title
}

export interface PlacedSession {
  readonly terminal: string
  readonly projectId: string
  readonly title: string
  readonly projectLabel: string
}

export type Upkeep =
  | { readonly kind: "move"; readonly terminal: string }
  | { readonly kind: "rename-space"; readonly id: string; readonly name: string }
  | { readonly kind: "rename-tab"; readonly id: string; readonly name: string }
  | { readonly kind: "close-space"; readonly id: string }

export const spaceUpkeep = (
  spaces: readonly UpkeepSpace[],
  panes: readonly UpkeepPane[],
  sessions: readonly PlacedSession[],
): Upkeep[] => {
  const spaceOf = new Map(spaces.flatMap((space) => space.tabs.map((tab) => [tab.id, space] as const)))
  const tabOf = new Map(spaces.flatMap((space) => space.tabs.map((tab) => [tab.id, tab] as const)))
  const steps: Upkeep[] = []
  const renamed = new Set<string>()

  for (const s of sessions) {
    const pane = panes.find((p) => p.terminal === s.terminal)
    const space = pane === undefined ? undefined : spaceOf.get(pane.tab)
    const tab = pane === undefined ? undefined : tabOf.get(pane.tab)

    if (space === undefined || tab === undefined) continue

    if (local(space.id) === LEGACY_SPACE) {
      steps.push({ kind: "move", terminal: s.terminal })
      continue
    }

    if (local(space.id) !== projectSpace(s.projectId)) continue

    if (s.projectLabel !== "" && space.name !== s.projectLabel && !renamed.has(space.id)) {
      renamed.add(space.id)
      steps.push({ kind: "rename-space", id: space.id, name: s.projectLabel })
    }

    if (s.title !== "" && tab.name !== s.title) steps.push({ kind: "rename-tab", id: tab.id, name: s.title })
  }

  for (const space of spaces) {
    const tabs = new Set(space.tabs.map((tab) => tab.id))

    if (local(space.id) === LEGACY_SPACE && !panes.some((p) => tabs.has(p.tab)))
      steps.push({ kind: "close-space", id: space.id })
  }

  return steps
}

export const tabSessionRef = (tab: string, groups: readonly ProjectGroup[]): SessionRef | null => {
  if (!isProjectTab(tab)) return null
  const name = local(tab)
  const machine = name === tab ? null : tab.slice(0, tab.length - name.length - 1)

  const owners = new Set(
    groups.flatMap((g) => g.members.filter((m) => m.machine === machine).map((m) => m.environmentId)),
  )

  return owners.size === 1 ? { environmentId: [...owners][0]!, sessionId: name.slice(TAB_PREFIX.length) } : null
}
