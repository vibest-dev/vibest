import { activeProjectMember } from "@vibest/state/project-groups"
import type { VibestState } from "@vibest/state/vibest-model"
import { panes } from "herdr"

import { githubRepositories } from "./github-pull.ts"
import { projectGroups } from "./hc-tabs.ts"
import { pagePlace, selected } from "./project-selection.ts"
import { focusedVibestSession } from "./project-tabs-store.ts"
import { repositoriesOf } from "./worktrees.ts"

export const worktreePlace = (state: VibestState) => {
  const groups = projectGroups(state)
  const chosen = selected(groups)

  if (chosen === null) return null

  const page = pagePlace(() => groups)
  const focus = page ? null : focusedVibestSession(groups, state.sessions, panes())
  const session = focus?.group.key === chosen.group.key ? focus.session : chosen.top

  const member = page
    ? chosen.group.members.find(
        (m) => m.environmentId === page.environmentId && m.project.project.projectId === page.projectId,
      )
    : activeProjectMember(chosen.group, session)

  if (!member || member.machine === undefined) return null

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
    root,
    repositories: repositoriesOf(repositories.map((r) => r.path)),
    github: githubRepositories(repositories),
    on: member.machine,
    wanted,
    owners,
  }
}
