export const TAB_PREFIX = "vibest-"

export const local = (id: string): string => id.slice(id.indexOf("/") + 1)

export const projectSpace = (projectId: string): string => `${TAB_PREFIX}${projectId}`

export const isProjectSpace = (id: string): boolean => local(id).startsWith(TAB_PREFIX)

export const isProjectTab = (tab: string | null | undefined): boolean => local(tab ?? "").startsWith(TAB_PREFIX)
