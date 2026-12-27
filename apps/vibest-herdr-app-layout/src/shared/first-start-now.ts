import type { ProjectGroup } from "@vibest/state/project-groups"
import type { VibestState } from "@vibest/state/vibest-model"
import { machines, spaces } from "herdr"

import { type FirstPage, type FirstStart, firstStart, type InTheMiddle } from "./first-start.ts"
import { feed, hubPage, projectPageKey } from "./project-selection.ts"
import { viewState } from "./view-state.ts"

const inTheMiddle = (): InTheMiddle => {
  if (projectPageKey() !== null) return "page"

  if (spaces().some((space) => space.active)) return "terminal"

  return machines().some((machine) => machine.name === null && machine.layout === "loading") ? "loading" : "nothing"
}

export const terminalInTheMiddle = (): boolean => inTheMiddle() === "terminal"

export const firstStartNow = (
  { note, projects }: VibestState,
  known: { readonly installed?: boolean | null; readonly talked?: boolean | null } = {},
): FirstStart =>
  firstStart({
    note,
    installed: known.installed ?? null,
    talked: known.talked ?? null,
    usedBefore: viewState.recentProjects.get().length > 0,
    projects: projects.length,
    middle: inTheMiddle(),
    hub: hubPage() !== null,
  })

export const firstPageNow = (): FirstPage | null => (terminalInTheMiddle() ? null : firstStartNow(feed.listed).page)

export const lastUsedProject = (groups: readonly ProjectGroup[]): ProjectGroup | undefined => {
  const recent = viewState.recentProjects.get()

  return (
    recent.map((key) => groups.find((group) => group.key === key)).find((group) => group !== undefined) ?? groups[0]
  )
}
