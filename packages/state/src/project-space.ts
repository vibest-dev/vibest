import type { ProjectGroup } from "./project-groups.ts"

export const TAB_PREFIX = "vibest-"

export const local = (id: string): string => id.slice(id.indexOf("/") + 1)

export const projectSpace = (projectId: string): string => `${TAB_PREFIX}${projectId}`

export const isProjectSpace = (id: string): boolean => local(id).startsWith(TAB_PREFIX)

export const isProjectTab = (tab: string | null | undefined): boolean => local(tab ?? "").startsWith(TAB_PREFIX)

export const groupOfSpace = (
  groups: readonly ProjectGroup[],
  space: { readonly id: string; readonly machine: string | null } | undefined,
): ProjectGroup | null =>
  groups.find((group) =>
    group.members.some(
      (member) =>
        space !== undefined &&
        member.machine === space.machine &&
        projectSpace(member.project.project.projectId) === local(space.id),
    ),
  ) ?? null
