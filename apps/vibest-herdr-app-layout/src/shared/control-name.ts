import type { ProjectGroup } from "./project-groups.ts"
import type { EnvironmentPlace } from "./vibest-model.ts"

export const controlName = (action: string, target?: string, environment?: string | null): string => {
  const name = target ? `${action.replace(/…$/u, "")} ${target}` : action

  return environment ? `${name} on ${environment}` : name
}

export const withControlNames = <T>(
  rows: readonly T[],
  key: (row: T) => string,
  title: (row: T) => string,
): (T & { readonly controlName: string })[] => {
  const groups = new Map<string, string[]>()

  for (const row of rows) {
    const name = title(row)
    const group = groups.get(name)

    if (group) group.push(key(row))
    else groups.set(name, [key(row)])
  }

  for (const keys of groups.values()) keys.sort()

  return rows.map((row) => {
    const name = title(row)
    const keys = groups.get(name)!
    const controlName = keys.length === 1 ? name : `${name} (${keys.indexOf(key(row)) + 1})`

    return { ...row, controlName }
  })
}

const placeLabel = (environmentId: string, label?: string | null): string | undefined =>
  label === environmentId ? undefined : label?.replace(` (${environmentId})`, "")

export const environmentName = (place: Pick<EnvironmentPlace, "environmentId" | "label">, local: string): string =>
  place.label === null ? local : (placeLabel(place.environmentId, place.label) ?? "Remote environment")

export const projectName = (group: ProjectGroup): string => {
  const member = group.members[0]

  return controlName(group.label, undefined, member && placeLabel(member.environmentId, member.label))
}

export const sessionName = (
  session: { readonly sessionId: string; readonly title: string; readonly environmentId: string },
  label?: string | null,
): string => {
  const title = session.title === session.sessionId ? "Untitled session" : session.title

  return controlName(title, undefined, placeLabel(session.environmentId, label))
}
