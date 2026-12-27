import type { ProjectGroup } from "@vibest/state/project-groups"
import type { EnvironmentPlace } from "@vibest/state/vibest-model"

export const controlName = (action: string, target?: string, environment?: string | null): string => {
  const name = target ? `${action.replace(/…$/u, "")} ${target}` : action

  return environment ? `${name} on ${environment}` : name
}

export const withControlNames = <T>(
  rows: readonly T[],
  title: (row: T) => string,
): (T & { readonly controlName: string })[] => {
  const totals = new Map<string, number>()
  const seen = new Map<string, number>()
  const names = rows.map(title)

  for (const name of names) totals.set(name, (totals.get(name) ?? 0) + 1)

  return rows.map((row, index) => {
    const name = names[index]!
    const ordinal = (seen.get(name) ?? 0) + 1

    seen.set(name, ordinal)

    return { ...row, controlName: totals.get(name) === 1 ? name : `${name} (${ordinal})` }
  })
}

const placeLabel = (environmentId: string, label?: string | null): string | undefined =>
  label === environmentId ? undefined : label?.replace(` (${environmentId})`, "")

export const environmentName = (place: Pick<EnvironmentPlace, "environmentId" | "label">): string =>
  place.label === null ? "This computer" : (placeLabel(place.environmentId, place.label) ?? "Remote environment")

export const otherComputer = (place: Pick<EnvironmentPlace, "environmentId" | "label">): string | null =>
  place.label === null ? null : environmentName(place)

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
