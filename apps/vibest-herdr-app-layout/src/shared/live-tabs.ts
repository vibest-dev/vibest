import { byCreation, type ProjectGroup } from "@vibest/state/project-groups"
import {
  type LiveProjectSession,
  projectTabsEqual,
  type ProjectTabsState,
  pruneProjectTabs,
  renameProjectTab,
} from "@vibest/state/project-tabs"
import { runningInHc } from "@vibest/state/vibest-model"

export interface LiveProjectTabsInput {
  readonly groups: readonly ProjectGroup[]
  readonly pendingEnvironments: ReadonlySet<string> | null
  readonly downEnvironments: ReadonlySet<string>
}

export const projectLiveTabs = (stored: ProjectTabsState, input: LiveProjectTabsInput): ProjectTabsState => {
  const liveSessions: LiveProjectSession[] = []

  for (const group of input.groups) {
    for (const session of [...group.sessions].sort(byCreation)) {
      liveSessions.push({
        projectKey: group.key,
        environmentId: session.session.environmentId,
        sessionId: session.session.sessionId,
        title: session.session.title,
        isTop: session.parent === null,
        running: runningInHc(session),
        parentId: session.parent,
        parentEnvironmentId: session.parentEnvironmentId,
      })
    }
  }

  const { pendingEnvironments, downEnvironments } = input

  return pruneProjectTabs(stored, { sessions: liveSessions, pendingEnvironments, downEnvironments })
}

export const renameLiveProjectTab = (
  stored: ProjectTabsState,
  input: LiveProjectTabsInput,
  projectKey: string,
  key: string,
  name: string | null,
): ProjectTabsState | null => {
  const projected = projectLiveTabs(stored, input)
  const renamed = renameProjectTab(projected, projectKey, key, name)

  return projectTabsEqual(projected, renamed) ? null : renamed
}
