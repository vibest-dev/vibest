import type { Project } from "@vibest/schema/project"
import type { Evidence } from "@vibest/state/evidence"
import { artifactFile } from "@vibest/state/panel-data"
import type { PanelFile } from "@vibest/state/panel-file"
import type { ProjectGroup, ProjectMember } from "@vibest/state/project-groups"
import { cannotWatch, environmentPlace, isDisconnected, type VibestState } from "@vibest/state/vibest-model"
import { placeForMember } from "@vibest/state/worktrees"

import { environmentName } from "./control-name.ts"

export type ResolvedEvidenceFile =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly file: PanelFile }
  | { readonly kind: "unavailable"; readonly why: string }

export const exactMember = (group: ProjectGroup, environmentId: string, projectId: string): ProjectMember | undefined =>
  group.members.find(
    (member) => member.environmentId === environmentId && member.project.project.projectId === projectId,
  )

export const memberWorktreePlace = (group: ProjectGroup, environmentId: string, projectId: string) => {
  const member = exactMember(group, environmentId, projectId)

  return member ? placeForMember(group, member) : null
}

const outOfCoreReason = (state: VibestState, member: ProjectMember): string | null => {
  if (cannotWatch(state.note)) return state.note

  if (isDisconnected(state, member.environmentId)) {
    const place = environmentName(environmentPlace(state, member.environmentId))

    return `${place} is disconnected.`
  }

  if (member.machine === undefined) {
    const env = state.environments.find((each) => each.environmentId === member.environmentId)

    return env?.target.type === "iroh"
      ? `Files are read over SSH; ${env.name} has none.`
      : "This project folder is not available on this computer."
  }

  return null
}

export const resolveEvidenceFile = (
  state: VibestState,
  group: ProjectGroup,
  environmentId: string,
  projectId: string,
  path: string,
  artifact: boolean,
  readFolder: () => { readonly loading: boolean; readonly value: Project.Folder | null },
): ResolvedEvidenceFile => {
  const member = exactMember(group, environmentId, projectId)

  if (!member) return { kind: "unavailable", why: "This project folder is not available." }

  const away = outOfCoreReason(state, member)

  if (away !== null) return { kind: "unavailable", why: away }

  const on = member.machine ?? null

  if (artifact) {
    const folder = readFolder()

    if (folder.loading) return { kind: "loading" }

    if (folder.value === null) return { kind: "unavailable", why: "Unable to read this project's artifacts folder." }

    return { kind: "ready", file: artifactFile(folder.value, path, on, group.label) }
  }

  const root = member.project.project.directory.replace(/\/+$/, "")
  const full = path.startsWith("/") ? path : `${root}/${path}`

  return { kind: "ready", file: { path: full, on } }
}

export const evidencePullFile = (
  evidence: Extract<Evidence["kind"], { kind: "pull" }>,
  environmentId: string,
  projectId: string,
  on: string | null,
): PanelFile => ({
  path: evidence.url,
  on,
  pull: { number: evidence.number, state: "open", environmentId, projectId },
})
