import type { ProjectGroup } from "@vibest/state/project-groups"
import { machines, spaces } from "herdr"

import { type FirstStart, firstStart, type InTheMiddle } from "./first-start.ts"
import { projectPageKey } from "./project-selection.ts"
import { SharedVibestState } from "./vibest-source.ts"
import { viewState } from "./view-state.ts"

const feed = new SharedVibestState()

const inTheMiddle = (): InTheMiddle => {
  if (projectPageKey() !== null) return "page"

  if (spaces().some((space) => space.active)) return "terminal"

  return machines().some((machine) => machine.name === null && machine.layout === "loading") ? "loading" : "nothing"
}

export const firstStartNow = (
  known: { readonly installed?: boolean | null; readonly talked?: boolean | null } = {},
): FirstStart => {
  const { note, projects } = feed.state

  return firstStart({
    note,
    installed: known.installed ?? null,
    talked: known.talked ?? null,
    usedBefore: viewState.recentProjects.get().length > 0,
    projects: projects.length,
    middle: inTheMiddle(),
  })
}

export const lastUsedProject = (groups: readonly ProjectGroup[]): ProjectGroup | undefined => {
  const recent = viewState.recentProjects.get()

  return (
    recent.map((key) => groups.find((group) => group.key === key)).find((group) => group !== undefined) ?? groups[0]
  )
}
