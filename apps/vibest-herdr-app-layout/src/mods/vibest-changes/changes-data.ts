import { Text } from "@vibest/schema/text"

export interface Worktree {
  readonly path: string
  readonly branch: string | null
  readonly head: string
}

export interface BranchOption {
  readonly path: string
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
  readonly number?: number
  readonly text: string
}

const trimmed = (path: string): string => (path.length > 1 ? path.replace(/\/+$/, "") : path)

export const samePath = (a: string, b: string): boolean => trimmed(a) === trimmed(b)

export const parseWorktrees = (porcelain: string): Worktree[] =>
  porcelain.split("\n\n").flatMap((block) => {
    const lines = block.split("\n").filter(Boolean)

    const field = (name: string): string | null =>
      lines.find((line) => line.startsWith(`${name} `))?.slice(name.length + 1) ?? null

    const path = field("worktree")

    if (path === null || lines.some((line) => line === "bare" || line.startsWith("prunable"))) return []

    return [{ path, branch: field("branch")?.replace(/^refs\/heads\//, "") ?? null, head: field("HEAD") ?? "" }]
  })

export const branchOptions = (worktrees: readonly Worktree[], owners: readonly OwnerSession[]): BranchOption[] =>
  worktrees.map((w) => ({
    path: w.path,
    name: w.branch ?? `detached ${w.head.slice(0, 7)}`,
    title: owners.find((s) => samePath(s.directory, w.path))?.title ?? null,
  }))

export const shownBranch = (
  options: readonly BranchOption[],
  wanted: string | null,
  picked: string | null,
): BranchOption | null =>
  options.find((o) => o.path === picked) ??
  options.find((o) => wanted !== null && samePath(o.path, wanted)) ??
  options[0] ??
  null

const statusOf = (letter: string): FileStatus => (letter === "A" || letter === "D" || letter === "U" ? letter : "M")

export const lineCounts = (wc: string): Map<string, number> =>
  new Map(
    wc.split("\n").flatMap((line) => {
      const match = /^\s*(\d+) (.+)$/.exec(line)

      return match ? [[match[2]!, Number(match[1])] as const] : []
    }),
  )

export const changedFiles = (
  nameStatus: string,
  numstat: string,
  untracked: readonly string[],
  counts: ReadonlyMap<string, number>,
): ChangedFile[] => {
  const stats = new Map<string, { add: number; del: number; binary: boolean }>()

  for (const entry of numstat.split("\0")) {
    const [a = "", d = "", ...parts] = entry.split("\t")

    if (parts.length > 0) stats.set(parts.join("\t"), { add: Number(a) || 0, del: Number(d) || 0, binary: a === "-" })
  }

  const fields = nameStatus.split("\0")
  const files: ChangedFile[] = []

  for (let i = 0; i + 1 < fields.length; i += 2) {
    const path = fields[i + 1]!
    const stat = stats.get(path) ?? { add: 0, del: 0, binary: false }

    files.push({ path, status: statusOf(fields[i]!.charAt(0)), ...stat, fresh: false })
  }

  for (const path of untracked) {
    files.push({ path, status: "A", add: counts.get(path) ?? 0, del: 0, binary: false, fresh: true })
  }

  return files.sort((a, b) => a.path.localeCompare(b.path))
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

    if (line.startsWith("-")) return { kind: "-", number: old++, text }

    if (line.startsWith("+")) return { kind: "+", number: next++, text }

    if (line.startsWith(" ")) {
      old++

      return { kind: " ", number: next++, text }
    }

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
