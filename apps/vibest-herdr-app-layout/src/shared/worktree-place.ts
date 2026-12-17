import { panes } from "herdr"

import { projectGroups } from "./project-groups.ts"
import { selected } from "./project-selection.ts"
import { focusedVibestSession } from "./project-tabs-store.ts"
import type { VibestState } from "./vibest-model.ts"
import { repositoriesOf } from "./worktrees.ts"

export const worktreePlace = (state: VibestState) => {
  const groups = projectGroups(state)
  const chosen = selected(groups)

  if (chosen === null) return null

  const focus = focusedVibestSession(groups, state.sessions, panes())
  const session = focus?.group.key === chosen.group.key ? focus.session : chosen.top

  const member =
    chosen.group.members.find(
      (m) =>
        session !== null &&
        m.environmentId === session.session.environmentId &&
        m.project.project.projectId === session.session.projectId,
    ) ?? chosen.group.members[0]

  if (member === undefined || member.machine === undefined) return null

  const { directory: root, repositories } = member.project.project
  const wanted = session?.session.directory ?? root

  const owners = chosen.group.sessions
    .filter(
      (s) =>
        s.session.environmentId === member.environmentId && s.session.projectId === member.project.project.projectId,
    )
    .map((s) => ({ directory: s.session.directory, title: s.session.title }))

  const project = JSON.stringify([member.environmentId, root, member.machine])

  return {
    session: session?.session,
    projectId: member.project.project.projectId,
    environmentId: member.environmentId,
    project,
    key: JSON.stringify([project, wanted]),
    repositories: repositoriesOf(repositories.map((r) => r.path)),
    on: member.machine,
    wanted,
    owners,
  }
}
