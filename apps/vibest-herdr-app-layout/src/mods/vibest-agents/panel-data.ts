import type { Project } from "@vibest/schema/project"
import { ProjectFolder } from "@vibest/schema/project-folder"
import {
  type AgentCard,
  agentCards,
  type FocusItem,
  type VibestAttention,
  type VibestIssue,
  type VibestIssueStatus,
  mergeIssues,
} from "@vibest/state/project-focus"
import type { AgentRow, ProjectMember, ProjectGroup } from "@vibest/state/project-groups"
import {
  type HarnessList,
  type IssueUpdate,
  loginCommand,
  type VibestEnvironment,
  type VibestSession,
  type VibestState,
} from "@vibest/state/vibest-model"
import { pendingEnvironments } from "@vibest/state/watch-state"

import type { PanelFile } from "../../shared/panel-file.ts"
import type { ProjectSnapshot } from "../../shared/vibest-source.ts"

export type { InspectorTab } from "../../shared/panel-tabs.ts"

export interface ProjectBundle {
  readonly memberKey: string
  readonly directory: string
  readonly environmentId: string
  readonly loading: boolean
  readonly issues: readonly VibestIssue[]
  readonly loadFailed: boolean
  readonly attention: readonly VibestAttention[]
  readonly info: Project.Folder | null
  readonly notes: string | null
  readonly loadedAt: number
}

export const loadedBundle = (bundle: ProjectBundle, snap: ProjectSnapshot, now: number): ProjectBundle => ({
  ...bundle,
  loading: false,
  issues: snap.issues,
  attention: snap.attention,
  info: snap.info,
  notes: snap.notes,
  loadFailed: false,
  loadedAt: now,
})

export const withIssueUpdates = (bundle: ProjectBundle, updates: readonly VibestIssue[]): ProjectBundle => {
  const issues = mergeIssues(bundle.issues, updates)

  return issues === bundle.issues ? bundle : { ...bundle, issues }
}

export const withFeedIssues = (
  bundle: ProjectBundle | null,
  projectId: string | undefined,
  updates: readonly IssueUpdate[],
): ProjectBundle | null =>
  bundle === null || projectId === undefined
    ? bundle
    : withIssueUpdates(
        bundle,
        updates.filter((issue) => issue.projectId === projectId && issue.environmentId === bundle.environmentId),
      )

export const steadyAgents = (rows: readonly AgentRow[], issues: readonly VibestIssue[]): AgentCard[] => {
  const { active, finished } = agentCards(rows, issues)

  return [...active, ...finished].sort(
    ({ session: { session: a } }, { session: { session: b } }) =>
      b.createdAt - a.createdAt || a.sessionId.localeCompare(b.sessionId),
  )
}

export const artifactFile = (
  folder: Project.Folder,
  rel: string,
  machine: string | null,
  label: string,
): PanelFile => ({
  project: { directory: folder.directory, label },
  path: `${folder.artifacts}/${rel}`,
  on: machine,
})

export const failedBundle = (bundle: ProjectBundle): ProjectBundle => ({
  ...bundle,
  loading: false,
  loadFailed: true,
})

export const mayRead = (state: VibestState, lists: readonly HarnessList[], member: ProjectMember): boolean => {
  const { environmentId } = member
  const pending = pendingEnvironments(state, lists)

  const unreachable = state.environments.some(
    (e) => e.environmentId === environmentId && e.status !== "connected" && e.status !== "connecting",
  )

  return (
    pending !== null &&
    (unreachable || !pending.has(environmentId)) &&
    state.projects.some(
      (p) => p.project.projectId === member.project.project.projectId && p.environmentId === environmentId,
    )
  )
}

export const NO_PROJECT = "No vibest project selected."

export const LOADING = "Loading…"

export const ISSUES_NOT_LOADED = "Couldn't load issues"

export const overviewUnknown = (member: ProjectMember | null, bundle: ProjectBundle | null): string => {
  if (member === null) return NO_PROJECT

  if (bundle?.loadFailed) return ISSUES_NOT_LOADED

  return bundle === null || bundle.loadedAt === 0 ? LOADING : ""
}

export const issueTone = (status: VibestIssueStatus): `issue_${VibestIssueStatus}` => `issue_${status}`

export type { IssuesView } from "../../shared/view-state-slots.ts"

export const isHttpUrl = (ref: string): boolean => /^https?:\/\//i.test(ref.trim())

export const artifactRelPath = (ref: string): string | null => {
  const trimmed = ref.trim()

  if (trimmed === "" || isHttpUrl(trimmed)) return null

  const normalized = trimmed.replace(/^\.\//, "")
  const artifacts = `${ProjectFolder.artifacts}/`

  if (!normalized.startsWith(artifacts)) return null

  const rel = normalized.slice(artifacts.length)

  return rel === "" ? null : rel
}

export const focusCardTarget = (item: FocusItem): VibestSession | "issues" | null =>
  item.session?.address ? item.session : item.kind === "issue" ? "issues" : null

export const environmentNote = (m: VibestEnvironment): string =>
  m.status === "needs_login"
    ? `${m.name} needs a login: run ${loginCommand(m.environmentId)}`
    : [m.name, m.status.replaceAll("_", " "), m.why ?? ""].filter((part) => part !== "").join(" · ")

export const projectOfflineEnvironments = (
  group: ProjectGroup | null | undefined,
  environments: readonly VibestEnvironment[],
): VibestEnvironment[] => {
  if (!group) return []

  return environments.filter(
    (m) => m.status !== "connected" && group.members.some((member) => member.environmentId === m.environmentId),
  )
}
