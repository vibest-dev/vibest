import type { ProjectGroup } from "./project-groups.ts"

export type ProjectArchivePlan =
  | { readonly kind: "direct"; readonly force: true }
  | { readonly kind: "confirm"; readonly liveCount: number }

export const liveSessionCount = (group: ProjectGroup): number =>
  group.sessions.filter((session) => session.terminal !== null).length

export const projectArchivePlan = (group: ProjectGroup): ProjectArchivePlan => {
  const liveCount = liveSessionCount(group)

  return liveCount === 0 ? { kind: "direct", force: true } : { kind: "confirm", liveCount }
}
