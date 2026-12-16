import type { ProjectGroup } from "./project-groups.ts"
import type { EnvironmentPlace } from "./vibest-model.ts"

export const controlName = (action: string, target?: string, environment?: string | null): string => {
  const name = target ? `${action.replace(/…$/u, "")} ${target}` : action

  return environment ? `${name} on ${environment}` : name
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
