import { hasRepositories, type ProjectGroup } from "@vibest/state/project-groups"
import { isDisconnected, type VibestState } from "@vibest/state/vibest-model"
import { placeForMember } from "@vibest/state/worktrees"

export interface ChangesTarget {
  readonly projectKey: string
  readonly environmentId: string
  readonly projectId: string
  readonly directory: string
}

export type ChangesSignal = ChangesTarget | "clear" | null

export const applyChangesSignal = (
  requested: Map<string, ChangesTarget>,
  projectKey: string | null,
  signal: ChangesSignal,
): void => {
  if (signal === "clear") {
    if (projectKey !== null) requested.delete(projectKey)
  } else if (signal !== null) {
    requested.set(signal.projectKey, signal)
  }
}

export const resolveChangesPlace = <Fallback>(
  state: VibestState,
  group: ProjectGroup | null,
  requested: ReadonlyMap<string, ChangesTarget>,
  fallback: () => Fallback,
): ReturnType<typeof placeForMember> | Fallback | null => {
  const wanted = group ? requested.get(group.key) : undefined

  if (wanted && group) {
    const member = group.members.find(
      (m) => m.environmentId === wanted.environmentId && m.project.project.projectId === wanted.projectId,
    )

    return member && hasRepositories(member) && !isDisconnected(state, member.environmentId)
      ? placeForMember(group, member, wanted.directory)
      : null
  }

  return fallback()
}
