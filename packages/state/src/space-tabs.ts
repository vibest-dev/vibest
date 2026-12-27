import type { ProjectGroup, ProjectMember } from "./project-groups.ts"
import { isProjectSpace, isProjectTab, placeOfSpace } from "./project-space.ts"
import { threadTitle, type TitledPane, type TitledTab } from "./thread-title.ts"
import { type Activity, isAgentStatus, loudest } from "./vibest-model.ts"

export interface SpaceTab {
  readonly key: string
  readonly tabId: string
  readonly title: string
  readonly status: string | null
  readonly active: boolean
}

export interface OpenSpace {
  readonly id: string
  readonly active: boolean
  readonly tabs: readonly (TitledTab & Pick<SpaceTab, "status" | "active"> & { readonly id: string })[]
}

export interface SpaceTabsState {
  readonly spaceId: string | null
  readonly tabs: readonly SpaceTab[]
}

export const spaceTabsState = (
  spaces: readonly OpenSpace[],
  panes: readonly (TitledPane & { readonly tab: string })[],
): SpaceTabsState => {
  const space = spaces.find((s) => s.active && !isProjectSpace(s.id))

  if (!space) return { spaceId: null, tabs: [] }

  return {
    spaceId: space.id,
    tabs: space.tabs.map((tab) => ({
      key: `space-tab:${tab.id}`,
      tabId: tab.id,
      title: threadTitle(
        tab,
        panes.filter((p) => p.tab === tab.id),
      ),
      status: tab.status,
      active: tab.active,
    })),
  }
}

export interface ProjectTerminal {
  readonly tabId: string
  readonly spaceId: string
  readonly projectKey: string
  readonly member: ProjectMember
  readonly terminal: string
  readonly title: string
  readonly program: string
  readonly status: Activity
  readonly active: boolean
}

const sessionTerminals = ({ members, sessions }: ProjectGroup): string[] =>
  sessions.flatMap(({ address, session }) => {
    const { terminal } = session
    const labeled = address === null ? [] : [address]

    if (terminal?.runtime !== "hc" || !terminal.target.address) return labeled

    const environmentId = terminal.environmentId ?? session.environmentId
    const machine = members.find((m) => m.environmentId === environmentId)?.machine

    return [...labeled, `${machine ? `${machine}/` : ""}${terminal.target.address}`]
  })

export const projectTerminals = (
  groups: readonly ProjectGroup[],
  spaces: readonly (OpenSpace & { readonly machine: string | null })[],
  panes: readonly (TitledPane & { readonly tab: string })[],
): ProjectTerminal[] => {
  const held = new Set(groups.flatMap(sessionTerminals))
  const counts = new Map<string, number>()

  return spaces.flatMap((space) => {
    const place = placeOfSpace(groups, space)

    if (place === null) return []

    const projectKey = place.group.key

    return space.tabs.flatMap((tab): ProjectTerminal[] => {
      const tabPanes = panes.filter((pane) => pane.tab === tab.id)
      const terminals = tabPanes.flatMap((pane) => (pane.terminal === null ? [] : [pane.terminal]))
      const [terminal] = terminals

      if (isProjectTab(tab.id) || terminal === undefined || terminals.some((t) => held.has(t))) return []

      const index = (counts.get(projectKey) ?? 0) + 1
      const program = tabPanes.find((pane) => pane.terminal === terminal)?.program

      counts.set(projectKey, index)

      return [
        {
          tabId: tab.id,
          spaceId: space.id,
          projectKey,
          member: place.member,
          terminal,
          title: threadTitle({ ...tab, index }, tabPanes),
          program: program && program.key !== "shell" ? program.name : "Terminal",
          status: loudest(tab.status !== null && isAgentStatus(tab.status) ? [tab.status] : []),
          active: space.active && tab.active,
        },
      ]
    })
  })
}
