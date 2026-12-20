export interface Worktree {
  readonly path: string
  readonly branch: string | null
  readonly head: string
}

export interface OwnerSession {
  readonly directory: string
  readonly title: string
}

export const trimmed = (path: string): string => (path.length > 1 ? path.replace(/\/+$/, "") : path)

const samePath = (a: string, b: string): boolean => trimmed(a) === trimmed(b)

const parentOf = (path: string): string => trimmed(path).replace(/\/[^/]*$/, "") || "/"

export const ownsWorktree = (directory: string, worktree: string): boolean =>
  samePath(directory, worktree) || samePath(directory, parentOf(worktree))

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
