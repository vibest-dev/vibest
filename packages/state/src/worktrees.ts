import { githubRepositories } from "./github-pull.ts"
import { activeProjectMember, type ProjectGroup, type ProjectMember } from "./project-groups.ts"
import type { StartPlace } from "./project-page.ts"
import type { VibestSession } from "./vibest-model.ts"

export interface Worktree {
  readonly path: string
  readonly branch: string | null
  readonly head: string
}

export interface OwnerSession {
  readonly sessionId: string
  readonly directory: string
  readonly title: string
}

export const trimmed = (path: string): string => (path.length > 1 ? path.replace(/\/+$/, "") : path)

export const holding = (folders: readonly string[], folder: string): string | undefined =>
  folders.filter((each) => `${trimmed(folder)}/`.startsWith(`${trimmed(each)}/`)).sort((a, b) => b.length - a.length)[0]

const samePath = (a: string, b: string): boolean => trimmed(a) === trimmed(b)

const parentOf = (path: string): string => trimmed(path).replace(/\/[^/]*$/, "") || "/"

export const ownsWorktree = (directory: string, worktree: string): boolean =>
  samePath(directory, worktree) || samePath(directory, parentOf(worktree))

export const soleTitle = (owners: readonly OwnerSession[], worktree: string): string | null => {
  const [first, ...rest] = owners.filter((s) => ownsWorktree(s.directory, worktree))

  return rest.every((s) => s.sessionId === first?.sessionId) ? first?.title || null : null
}

export const parseWorktrees = (porcelain: string): Worktree[] =>
  porcelain.split("\n\n").flatMap((block) => {
    const lines = block.split("\n").filter(Boolean)

    const field = (name: string): string | null =>
      lines.find((line) => line.startsWith(`${name} `))?.slice(name.length + 1) ?? null

    const path = field("worktree")

    if (path === null || lines.some((line) => line === "bare" || line.startsWith("prunable"))) return []

    return [{ path, branch: field("branch")?.replace(/^refs\/heads\//, "") ?? null, head: field("HEAD") ?? "" }]
  })

export interface Repository {
  readonly path: string
  readonly label: string | null
}

export const repositoriesOf = (paths: readonly string[]): Repository[] =>
  paths.map((path) => ({ path, label: paths.length > 1 ? (trimmed(path).split("/").at(-1) ?? path) : null }))

export interface Place {
  readonly projectId: string
  readonly environmentId: string
  readonly project: string
  readonly key: string
  readonly repositories: readonly Repository[]
  readonly on: string | null
  readonly wanted: string
  readonly owners: readonly OwnerSession[]
}

export const placeForMember = (
  group: ProjectGroup,
  member: ProjectMember,
  wanted?: string | undefined,
  session?: VibestSession | undefined,
) => {
  if (member.machine === undefined) return null

  const { directory: root, repositories } = member.project.project
  const target = wanted ?? session?.session.directory ?? root

  const owners = group.sessions
    .filter(
      (s) =>
        s.session.environmentId === member.environmentId && s.session.projectId === member.project.project.projectId,
    )
    .map((s) => ({ sessionId: s.session.sessionId, directory: s.session.directory, title: s.session.title }))

  const project = JSON.stringify([member.environmentId, root, member.machine])

  return {
    session: session?.session,
    projectId: member.project.project.projectId,
    environmentId: member.environmentId,
    project,
    key: JSON.stringify([project, target]),
    root,
    repositories: repositoriesOf(repositories.map((r) => r.path)),
    github: githubRepositories(repositories),
    on: member.machine,
    wanted: target,
    owners,
  }
}

export const placeIn = (
  chosen: { readonly group: ProjectGroup; readonly top: VibestSession | null; readonly member?: ProjectMember },
  focus: { readonly group: ProjectGroup; readonly session: VibestSession } | null,
  page: StartPlace | undefined,
) => {
  const session = focus?.group.key === chosen.group.key ? focus.session : chosen.top

  const member = page
    ? chosen.group.members.find(
        (m) => m.environmentId === page.environmentId && m.project.project.projectId === page.projectId,
      )
    : (chosen.member ?? activeProjectMember(chosen.group, session))

  if (!member) return null

  return placeForMember(chosen.group, member, undefined, session ?? undefined)
}
