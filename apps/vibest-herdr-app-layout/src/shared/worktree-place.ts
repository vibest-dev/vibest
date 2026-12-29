import type { ProjectGroup } from "@vibest/state/project-groups"
import type { VibestState } from "@vibest/state/vibest-model"
import { placeForMember, placeIn } from "@vibest/state/worktrees"
import { panes } from "herdr"

import { pagePlace, panelProject } from "./project-selection.ts"
import { focusedVibestSession } from "./project-tabs-store.ts"

export const worktreePlace = (state: VibestState) => {
  const { chosen, groups } = panelProject(state)

  if (chosen === null) return null

  const page = pagePlace(() => groups)
  const focus = page ? null : focusedVibestSession(groups, state.sessions, panes())

  return placeIn(chosen, focus, page)
}

export const memberWorktreePlace = (group: ProjectGroup, environmentId: string, projectId: string) => {
  const member = group.members.find(
    (each) => each.environmentId === environmentId && each.project.project.projectId === projectId,
  )

  return member ? placeForMember(group, member) : null
}
