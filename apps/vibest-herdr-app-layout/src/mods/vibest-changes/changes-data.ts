import { Text } from "@vibest/schema/text"

export interface Worktree {
  readonly path: string
  readonly branch: string | null
  readonly head: string
}

export interface BranchOption {
  readonly key: string
  readonly path: string
  readonly ref: string | null
  readonly name: string
  readonly title: string | null
}

export interface OwnerSession {
  readonly directory: string
  readonly title: string
}

export type FileStatus = "A" | "M" | "D" | "U"

export interface ChangedFile {
  readonly path: string
  readonly status: FileStatus
  readonly add: number
  readonly del: number
  readonly binary: boolean
  readonly fresh: boolean
}

export interface DiffRow {
  readonly kind: "@" | "+" | "-" | " " | ""
  readonly before?: number
  readonly after?: number
  readonly text: string
}

const trimmed = (path: string): string => (path.length > 1 ? path.replace(/\/+$/, "") : path)

export const samePath = (a: string, b: string): boolean => trimmed(a) === trimmed(b)

const parentOf = (path: string): string => trimmed(path).replace(/\/[^/]*$/, "") || "/"

const owns = (directory: string, worktree: string): boolean =>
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

export const branchOptions = (
  worktrees: readonly Worktree[],
  owners: readonly OwnerSession[],
  repository: string | null,
): BranchOption[] =>
  worktrees.map((w): BranchOption => {
    const branch = w.branch ?? `detached ${w.head.slice(0, 7)}`
    const folder = trimmed(w.path).split("/")
    const leaf = folder.at(-1)
    const detachedTitle = leaf === repository ? folder.slice(-2).join("/") : leaf

    return {
      key: w.path,
      path: w.path,
      ref: null,
      name: repository === null ? branch : `${repository} · ${branch}`,
      title:
        owners.find((s) => owns(s.directory, w.path))?.title || (w.branch === null ? detachedTitle || w.path : null),
    }
  })

export interface RepositoryBranches {
  readonly path: string
  readonly label: string | null
  readonly worktrees: readonly Worktree[]
  readonly branches: readonly string[]
}

export const repositoryOptions = (list: RepositoryBranches, owners: readonly OwnerSession[]): BranchOption[] => {
  const checkedOut = new Set(list.worktrees.map((w) => w.branch))

  return [
    ...branchOptions(list.worktrees, owners, list.label),
    ...list.branches
      .filter((branch) => !checkedOut.has(branch))
      .map((branch): BranchOption => ({
        key: `${list.path}#${branch}`,
        path: list.path,
        ref: branch,
        name: list.label === null ? branch : `${list.label} · ${branch}`,
        title: null,
      })),
  ]
}

export const shownBranch = <T extends { readonly key: string; readonly path: string }>(
  options: readonly T[],
  wanted: string | null,
  picked: string | null,
): T | null =>
  options.find((o) => o.key === picked) ??
  options.find((o) => wanted !== null && owns(wanted, o.path)) ??
  options[0] ??
  null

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

export interface Target {
  readonly key: string
  place: Place
  readonly picked: string | null
}

export const nextTarget = (
  previous: Target | null,
  place: Place | null,
  picks: ReadonlyMap<string, string>,
): Target | null => {
  if (place === null) return null

  const picked = picks.get(place.project) ?? null
  const key = picked === null ? place.key : JSON.stringify(["picked", place.project, picked])

  if (previous?.key !== key) return { key, place, picked }

  previous.place = place

  return previous
}

const statusOf = (letter: string): FileStatus => (letter === "A" || letter === "D" || letter === "U" ? letter : "M")

export interface LineStat {
  readonly add: number
  readonly del: number
  readonly binary: boolean
}

const statOf = (a: string, d: string): LineStat => ({ add: Number(a) || 0, del: Number(d) || 0, binary: a === "-" })

export const newFileStat = (numstat: string): LineStat => {
  const [a = "", d = ""] = numstat.split("\t")

  return statOf(a, d)
}

export interface Untracked {
  readonly path: string
  readonly stat: LineStat
}

export const changedFiles = (nameStatus: string, numstat: string, untracked: readonly Untracked[]): ChangedFile[] => {
  const stats = new Map<string, LineStat>()

  for (const entry of numstat.split("\0")) {
    const [a = "", d = "", ...parts] = entry.split("\t")

    if (parts.length > 0) stats.set(parts.join("\t"), statOf(a, d))
  }

  const fields = nameStatus.split("\0")
  const files: ChangedFile[] = []

  for (let i = 0; i + 1 < fields.length; i += 2) {
    const path = fields[i + 1]!
    const stat = stats.get(path) ?? { add: 0, del: 0, binary: false }

    files.push({ path, status: statusOf(fields[i]!.charAt(0)), ...stat, fresh: false })
  }

  for (const { path, stat } of untracked) {
    files.push({ path, status: "A", ...stat, fresh: true })
  }

  return files.sort((a, b) => a.path.localeCompare(b.path))
}

export type GroupKind = "staged" | "unstaged" | "commits"

export interface FileGroup {
  readonly kind: GroupKind
  readonly title: string
  readonly files: readonly ChangedFile[]
}

export interface Commits {
  readonly count: number
  readonly base: string
  readonly files: readonly ChangedFile[]
}

export interface Selection {
  readonly group: GroupKind
  readonly path: string
}

export const fileGroups = (
  staged: readonly ChangedFile[],
  unstaged: readonly ChangedFile[],
  commits: Commits | null,
): FileGroup[] =>
  [
    { kind: "staged" as const, title: "Staged", files: staged },
    { kind: "unstaged" as const, title: "Unstaged", files: unstaged },
    ...(commits === null
      ? []
      : [
          {
            kind: "commits" as const,
            title: `${commits.count} commit${commits.count === 1 ? "" : "s"} ahead of ${commits.base}`,
            files: commits.files,
          },
        ]),
  ].filter((group) => group.files.length > 0)

export const keptSelection = (groups: readonly FileGroup[], previous: Selection | null): Selection | null => {
  const holds = (group: FileGroup): boolean => group.files.some((f) => f.path === previous?.path)
  const home = groups.find((g) => g.kind === previous?.group && holds(g)) ?? groups.find(holds)
  const first = groups[0]

  if (previous !== null && home !== undefined) return { group: home.kind, path: previous.path }

  return first === undefined ? null : { group: first.kind, path: first.files[0]!.path }
}

export const BASE_REFS = ["refs/heads/main", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]

const shortRef = (ref: string): string => ref.replace(/^refs\/(heads|remotes)\//, "")

export const compareBase = (forEachRef: string): string | null => {
  const refs = new Map(
    forEachRef
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [name = "", target = ""] = line.split("\t")

        return [name, target] as const
      }),
  )

  if (refs.has(BASE_REFS[0]!)) return shortRef(BASE_REFS[0]!)

  const remoteDefault = refs.get(BASE_REFS[1]!)

  if (remoteDefault) return shortRef(remoteDefault)

  return refs.has(BASE_REFS[2]!) ? shortRef(BASE_REFS[2]!) : null
}

export const countLines = (text: string): number => (text ? text.split("\n").length - Number(text.endsWith("\n")) : 0)

const WIDE =
  /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}\u{1100}-\u{115f}\u{2e80}-\u{a4cf}\u{ac00}-\u{d7a3}\u{fe10}-\u{fe19}\u{fe30}-\u{fe6f}\u{ff01}-\u{ff60}\u{ffe0}-\u{ffe6}]/gu

export const displayColumns = (text: string): number =>
  text.length + (text.match(WIDE) ?? []).filter((glyph) => glyph.length === 1).length

const untab = (text: string): string =>
  text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd(s.length - 1 - ((s.length - 1) % 4) + 4))

export const diffRows = (lines: readonly string[]): DiffRow[] => {
  let old = 0
  let next = 0

  return lines.map((line): DiffRow => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line)

    if (hunk) {
      old = Number(hunk[1])
      next = Number(hunk[2])

      return { kind: "@", text: line }
    }

    const text = untab(line.slice(1)) || " "

    if (line.startsWith("-")) return { kind: "-", before: old++, text }

    if (line.startsWith("+")) return { kind: "+", after: next++, text }

    if (line.startsWith(" ")) return { kind: " ", before: old++, after: next++, text }

    return { kind: "", text: line }
  })
}

const MAX_LINES = 1500
const MAX_LINE = 4000

export const hunkLines = (diff: string, binary: boolean): string[] => {
  const all = diff.replace(/\n$/, "").split("\n")
  const first = all.findIndex((line) => line.startsWith("@@"))

  return first < 0 ? [binary ? "Binary file changed" : "No text diff available"] : all.slice(first)
}

export const newFileLines = (text: string | null): string[] => {
  if (text === null) return ["Cannot preview this file (binary, too large, or unreadable)"]

  if (text.includes("\0")) return ["Binary file · no text diff"]

  const body = text.replace(/\n$/, "").split("\n")

  return [`@@ -0,0 +1,${countLines(text)} @@`, ...body.map((line) => `+${line}`)]
}

export const shownLines = (lines: readonly string[]): string[] => {
  const { shown, more } = Text.cap(lines, MAX_LINES)

  return [...shown.map((line) => Text.cut(line, MAX_LINE)), ...(more > 0 ? [`… ${more} more lines`] : [])]
}
