import type { Project } from "@vibest/schema/project"
import type { Evidence } from "@vibest/state/evidence"
import { artifactFile } from "@vibest/state/panel-data"
import type { PanelFile } from "@vibest/state/panel-file"
import type { ProjectGroup, ProjectMember } from "@vibest/state/project-groups"
import { environmentDown, type VibestState } from "@vibest/state/vibest-model"
import { placeForMember } from "@vibest/state/worktrees"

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

export const unavailableFolderReason = (state: VibestState, environmentId: string | undefined): string => {
  const down = environmentId !== undefined ? environmentDown(state, environmentId) : null

  if (down !== null) return down

  const invited = state.environments.find((each) => each.environmentId === environmentId && each.target.type === "iroh")

  return invited ? `Files are read over SSH; ${invited.name} has none` : "Folder unavailable"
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

  const down = environmentDown(state, member.environmentId)

  if (down !== null) return { kind: "unavailable", why: down }

  if (member.machine === undefined) {
    return { kind: "unavailable", why: unavailableFolderReason(state, member.environmentId) }
  }

  const on = member.machine ?? null

  if (artifact) {
    const folder = readFolder()

    if (folder.loading) return { kind: "loading" }

    if (folder.value === null) return { kind: "unavailable", why: "Unable to read this project's artifacts folder." }

    return { kind: "ready", file: artifactFile(folder.value, path, on, group.label) }
  }

  const root = member.project.project.directory.replace(/\/+$/, "")

  return { kind: "ready", file: { path: path.startsWith("/") ? path : `${root}/${path}`, on } }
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
