import type { ProjectGroup } from "@vibest/state/project-groups"
import type { VibestState } from "@vibest/state/vibest-model"
import { machines, shared, spaces } from "herdr"

import { type FirstPage, type FirstStart, firstStart, type InTheMiddle } from "./first-start.ts"
import { feed, hubPage, projectPageKey } from "./project-selection.ts"
import { SIGNAL } from "./view-state-slots.ts"
import { viewState } from "./view-state.ts"

export const inTheMiddle = (): InTheMiddle => {
  if (projectPageKey() !== null) return "page"

  if (spaces().some((space) => space.active)) return "terminal"

  return machines().some((machine) => machine.name === null && machine.layout === "loading") ? "loading" : "nothing"
}

export const firstStartNow = (
  { note, projects }: VibestState,
  middle: InTheMiddle,
  known: { readonly installed?: boolean | null; readonly talked?: boolean | null } = {},
): FirstStart =>
  firstStart({
    note,
    installed: known.installed ?? null,
    talked: known.talked ?? null,
    usedBefore: viewState.recentProjects.get().length > 0,
    projects: projects.length,
    middle,
    hub: hubPage() !== null,
    asked: Boolean(shared(SIGNAL.startAsked)),
  })

export const firstPageNow = (): FirstPage | null => firstStartNow(feed.listed, inTheMiddle()).page

export const lastUsedProject = (groups: readonly ProjectGroup[]): ProjectGroup | undefined => {
  const recent = viewState.recentProjects.get()

  return (
    recent.map((key) => groups.find((group) => group.key === key)).find((group) => group !== undefined) ?? groups[0]
  )
}
