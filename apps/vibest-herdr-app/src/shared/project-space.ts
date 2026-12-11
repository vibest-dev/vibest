import { LOCAL } from "./vibest-model.ts"

export const PROJECT_SPACE = "vibest-projects"
export const TAB_PREFIX = "vibest-"

export const local = (id: string): string => id.slice(id.indexOf("/") + 1)

export const isProjectSpace = (id: string): boolean => local(id) === PROJECT_SPACE

export const isProjectTab = (tab: string | null | undefined): boolean => local(tab ?? "").startsWith(TAB_PREFIX)

export const tabSessionKey = (tab: string): string | null => {
  const name = local(tab)
  const machine = name === tab ? LOCAL : tab.slice(0, tab.length - name.length - 1)

  return name.startsWith(TAB_PREFIX) ? `${machine}:${name.slice(TAB_PREFIX.length)}` : null
}
