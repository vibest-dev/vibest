import { Text } from "@vibest/schema/text"

import type { ChangedFile } from "./changed-files.ts"
import { type OwnerSession, ownsWorktree, type Place, trimmed, type Worktree } from "./worktrees.ts"

export interface BranchOption {
  readonly key: string
  readonly path: string
  readonly ref: string | null
  readonly name: string
  readonly title: string | null
}

export interface DiffRow {
  readonly kind: "file" | "@" | "+" | "-" | " " | ""
  readonly before?: number
  readonly after?: number
  readonly text: string
}

export interface Diff {
  readonly rows: readonly DiffRow[]
  readonly digits: number
}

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
    const titles = new Set(owners.flatMap((s) => (ownsWorktree(s.directory, w.path) ? [s.title] : [])))
    const [owner] = titles.size === 1 ? titles : []

    return {
      key: w.path,
      path: w.path,
      ref: null,
      name: repository === null ? branch : `${repository} · ${branch}`,
      title: owner || (w.branch === null ? detachedTitle || w.path : null),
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
  options.find((o) => wanted !== null && ownsWorktree(wanted, o.path)) ??
  options[0] ??
  null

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

export const filesToCommit = (
  groups: readonly FileGroup[],
): { readonly count: number; readonly staged: boolean } | null => {
  const count = (kind: GroupKind): number => groups.find((group) => group.kind === kind)?.files.length ?? 0
  const staged = count("staged")
  const total = staged || count("unstaged")

  return total === 0 ? null : { count: total, staged: staged > 0 }
}

export const keptSelection = (groups: readonly FileGroup[], previous: Selection | null): Selection | null => {
  const holds = (group: FileGroup): boolean => group.files.some((f) => f.path === previous?.path)
  const home = groups.find((g) => g.kind === previous?.group && holds(g)) ?? groups.find(holds)
  const first = groups[0]

  if (previous !== null && home !== undefined) return { group: home.kind, path: previous.path }

  return first === undefined ? null : { group: first.kind, path: first.files[0]!.path }
}

export const countLines = (text: string): number => (text ? text.split("\n").length - Number(text.endsWith("\n")) : 0)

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

const LEAST_DIGITS = 3

export const diffOf = (rows: readonly DiffRow[]): Diff => ({
  rows,
  digits: String(rows.reduce((most, row) => Math.max(most, row.before ?? 0, row.after ?? 0), 10 ** (LEAST_DIGITS - 1)))
    .length,
})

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

export const patchRows = (patch: string): DiffRow[] =>
  patch
    .split(/^(?=diff --git )/m)
    .filter((part) => part.startsWith("diff --git "))
    .flatMap((part) => [
      { kind: "file" as const, text: /^diff --git .* "?b\/(.*?)"?$/m.exec(part)?.[1] ?? "" },
      ...diffRows(shownLines(hunkLines(part, /^Binary files /m.test(part)))),
    ])
