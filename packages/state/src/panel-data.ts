import type { Project } from "@vibest/schema/project"
import { ProjectFolder } from "@vibest/schema/project-folder"

import type { PanelFile } from "./panel-file.ts"
import {
  type AgentCard,
  agentCards,
  type FocusItem,
  mergeIssues,
  type VibestIssue,
  type VibestIssueStatus,
} from "./project-focus.ts"
import type { AgentRow, ProjectGroup, ProjectMember } from "./project-groups.ts"
import { agentInbox } from "./project-status.ts"
import {
  type HarnessList,
  type IssueUpdate,
  loginCommand,
  sessionKey,
  starterOf,
  type VibestEnvironment,
  type VibestSession,
  type VibestState,
} from "./vibest-model.ts"
import { pendingEnvironments } from "./watch-state.ts"

export interface ProjectBundle {
  readonly memberKey: string
  readonly directory: string
  readonly environmentId: string
  readonly loading: boolean
  readonly issues: readonly VibestIssue[]
  readonly loadFailed: boolean
  readonly info: Project.Folder | null
  readonly notes: string | null | undefined
  readonly loadedAt: number
}

export const loadedBundle = (
  bundle: ProjectBundle,
  snap: Pick<ProjectBundle, "issues" | "info" | "notes">,
  now: number,
): ProjectBundle => ({
  ...bundle,
  loading: false,
  issues: snap.issues,
  info: snap.info,
  notes: snap.notes === undefined ? bundle.notes : snap.notes,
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

const BRANCH_MIN = 80

export interface AgentLine {
  readonly issues: number
  readonly branch: boolean
}

export const agentLine = (
  room: number,
  gap: number,
  issues: readonly number[],
  more: number,
  branch: number,
): AgentLine => {
  const taken = (shown: number): number =>
    issues.slice(0, shown).reduce((sum, width) => sum + width + gap, shown < issues.length ? more + gap : 0)

  let shown = issues.length

  while (shown > 0 && taken(shown) - gap > room) shown--

  return { issues: shown, branch: branch > 0 && taken(shown) + Math.min(branch, BRANCH_MIN) <= room }
}

export interface PanelAgent extends AgentCard {
  readonly depth: number
  readonly under: number
  readonly waiting: number
  readonly folded: boolean
  readonly pinned: boolean
}

export const agentRows = (
  top: VibestSession | null,
  cards: readonly AgentCard[],
  pinned: ReadonlySet<string>,
  folded: ReadonlySet<string>,
): PanelAgent[] => {
  if (!top) return []

  const children = new Map<string, AgentCard[]>()

  for (const card of cards) {
    const starter = starterOf(card.session)

    if (!starter) continue
    const above = sessionKey(starter)
    const siblings = children.get(above)

    if (siblings) siblings.push(card)
    else children.set(above, [card])
  }

  const waits = (row: PanelAgent) => agentInbox(row.session) === "needs-you"
  const priority = (row: PanelAgent) => 2 * Number(waits(row) || row.waiting > 0) + Number(row.pinned)

  const level = (parent: string, depth: number): PanelAgent[] => {
    const branches = (children.get(parent) ?? []).map((card) => {
      const key = sessionKey(card.session.session)
      const below = level(key, depth + 1)
      const direct = below.filter((row) => row.depth === depth + 1)

      const row: PanelAgent = {
        ...card,
        depth,
        under: direct.reduce((n, child) => n + 1 + child.under, 0),
        waiting: direct.reduce((n, child) => n + Number(waits(child)) + child.waiting, 0),
        pinned: card.session.address !== null && pinned.has(card.session.address),
        folded: direct.length > 0 && folded.has(key),
      }

      return { row, below }
    })

    return branches
      .sort((a, b) => priority(b.row) - priority(a.row))
      .flatMap(({ row, below }) => (row.folded ? [row] : [row, ...below]))
  }

  return level(sessionKey(top.session), 0)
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

  return bundle === null || (bundle.loadedAt === 0 && !bundle.loadFailed) ? LOADING : ""
}

export const issueTone = (status: VibestIssueStatus): `issue_${VibestIssueStatus}` => `issue_${status}`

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

export const environmentNote = (environments: readonly VibestEnvironment[], m: VibestEnvironment): string =>
  m.status === "needs_login"
    ? `${m.name} needs a login: run ${loginCommand(environments, m)}`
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
