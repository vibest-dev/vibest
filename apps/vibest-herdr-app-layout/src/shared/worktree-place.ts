import type { VibestState } from "@vibest/state/vibest-model"
import { placeIn } from "@vibest/state/worktrees"
import { panes } from "herdr"

import { pagePlace, panelProject } from "./project-selection.ts"
import { focusedVibestSession } from "./project-tabs-store.ts"

export { memberWorktreePlace } from "./evidence-resolve.ts"

export const worktreePlace = (state: VibestState) => {
  const { chosen, groups } = panelProject(state)

  if (chosen === null) return null

  const page = pagePlace(() => groups)
  const focus = page ? null : focusedVibestSession(groups, state.sessions, panes())

  return placeIn(chosen, focus, page)
}
