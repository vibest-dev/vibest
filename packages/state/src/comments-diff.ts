import {
  type Diff,
  diffOf,
  type DiffRow,
  diffRows,
  type GroupKind,
  hunkLines,
  type Selection,
  shownLines,
} from "./changes.ts"

export const CHANGED = "these lines have changed since"

export interface Line {
  readonly side: "old" | "new"
  readonly number: number
}

export interface LineAnchor {
  readonly kind: "line"
  readonly group: GroupKind | null
  readonly path: string
  readonly line: Line
  readonly marked: string
  readonly above: readonly string[]
  readonly below: readonly string[]
  readonly others: number
}

export interface LinePlace {
  readonly kind: "line"
  readonly group: GroupKind | null
  readonly line: Line
  readonly row: number
}

export interface FileDiff {
  readonly group: GroupKind
  readonly lines: readonly string[]
}

export interface PullFilePatch {
  readonly path: string
  readonly lines: readonly string[]
  readonly startRow: number
}

export interface PullDiffLayout {
  readonly diff: Diff
  readonly files: readonly PullFilePatch[]
}

const lineOn = (row: DiffRow | undefined, side: Line["side"]): Line | null => {
  const number = side === "old" ? row?.before : row?.after

  return number === undefined ? null : { side, number }
}

const sideOf = (lines: readonly string[], side: Line["side"]) =>
  diffRows(lines).flatMap((each, row) => {
    const line = lineOn(each, side)

    return line === null ? [] : [{ line, row, text: lines[row]!.slice(1) }]
  })

const shared = (now: readonly string[], at: number, then: readonly string[], from: number, step: 1 | -1): number => {
  let count = 0

  while (then[from + step * count] !== undefined && then[from + step * count] === now[at + step * count]) count++

  return count
}

const foundIn = ({ line, marked, above, below }: LineAnchor, lines: readonly string[]) => {
  const all = sideOf(lines, line.side)
  const texts = all.map(({ text }) => text)

  return all.flatMap(({ text, ...place }, at) =>
    text === marked.slice(1)
      ? [{ place, near: shared(texts, at - 1, above, above.length - 1, -1) + shared(texts, at + 1, below, 0, 1) }]
      : [],
  )
}

export const lineAnchorOn = (
  group: GroupKind | null,
  path: string,
  lines: readonly string[],
  index: number,
): LineAnchor | null => {
  const row = diffRows(lines)[index]
  const line = lineOn(row, "new") ?? lineOn(row, "old")

  if (line === null) return null

  const all = sideOf(lines, line.side)

  const anchor: LineAnchor = {
    kind: "line",
    group,
    path,
    line,
    marked: lines[index]!,
    above: all.filter((each) => each.row < index).map(({ text }) => text),
    below: all.filter((each) => each.row > index).map(({ text }) => text),
    others: 0,
  }

  const others = foundIn(anchor, lines).filter(({ place }) => place.row !== index)

  return { ...anchor, others: Math.max(0, ...others.map(({ near }) => near)) }
}

export const uniqueLineIn = (
  anchor: LineAnchor,
  lines: readonly string[],
  group: GroupKind | null = anchor.group,
): LinePlace | null => {
  const alone = anchor.above.length + anchor.below.length === 0
  const found = foundIn(anchor, lines).filter(({ near }) => alone || near > anchor.others)

  if (found.length === 0) return null

  const most = Math.max(...found.map(({ near }) => near))
  const best = found.filter(({ near }) => near === most)

  return best.length === 1 ? { kind: "line", group, ...best[0]!.place } : null
}

export const linePlaceInDiffs = (anchor: LineAnchor, diffs: readonly FileDiff[]): LinePlace | null => {
  const isHome = ({ group }: FileDiff): boolean => group === anchor.group

  for (const { group, lines } of [...diffs.filter(isHome), ...diffs.filter((diff) => !isHome(diff))]) {
    const place = uniqueLineIn(anchor, lines, group)

    if (place !== null) return place
  }

  return null
}

export const lineLabel = (line: Line | null): string => {
  if (line === null) return CHANGED

  return `${line.side === "old" ? "old " : ""}line ${line.number}`
}

const unquoteGitPath = (raw: string): string =>
  raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1).replaceAll('\\"', '"').replaceAll("\\\\", "\\") : raw

const headerPath = (raw: string, prefix: string): string | null => {
  const trimmed = (raw.split("\t")[0] ?? raw).trim()

  if (trimmed === "/dev/null") return null

  const unquoted = unquoteGitPath(trimmed)

  return unquoted.startsWith(prefix) ? unquoted.slice(prefix.length) : unquoted
}

const patchPath = (section: string): string | null => {
  let oldPath: string | null = null
  let newPath: string | null = null
  let header: string | null = null

  for (const line of section.split("\n")) {
    if (line.startsWith("@@ ")) break

    if (line.startsWith("diff --git ")) header = line.slice("diff --git ".length)
    else if (line.startsWith("--- ")) oldPath = headerPath(line.slice(4), "a/")
    else if (line.startsWith("+++ ")) newPath = headerPath(line.slice(4), "b/")
  }

  const found = newPath ?? oldPath

  if (found !== null) return found

  if (header === null) return null

  const split = header.indexOf(" b/")

  if (split >= 0) return unquoteGitPath(header.slice(split + 3))

  const last = header.trim().split(/\s+/).at(-1)

  if (!last) return null

  const unquoted = unquoteGitPath(last)

  return unquoted.startsWith("b/") ? unquoted.slice(2) : unquoted
}

export const splitFilePatches = (patch: string): readonly { readonly path: string; readonly section: string }[] =>
  patch
    .split(/^(?=diff --git )/m)
    .filter((section) => section.startsWith("diff --git "))
    .flatMap((section) => {
      const path = patchPath(section)

      return path === null ? [] : [{ path, section }]
    })

export const pullDiffLayout = (patch: string): PullDiffLayout => {
  const rows: DiffRow[] = []
  const files: PullFilePatch[] = []

  for (const { path, section } of splitFilePatches(patch)) {
    const lines = shownLines(hunkLines(section, /^Binary files /m.test(section)))

    rows.push({ kind: "file", text: path })
    const startRow = rows.length

    rows.push(...diffRows(lines))
    files.push({ path, lines, startRow })
  }

  return { diff: diffOf(rows), files }
}

export const pullLineAt = (
  files: readonly PullFilePatch[],
  rowIndex: number,
): { readonly file: PullFilePatch; readonly lineIndex: number } | null => {
  for (const file of files) {
    if (rowIndex >= file.startRow && rowIndex < file.startRow + file.lines.length) {
      return { file, lineIndex: rowIndex - file.startRow }
    }
  }

  return null
}

export const selectionAnchor = (file: Selection, lines: readonly string[], index: number): LineAnchor | null =>
  lineAnchorOn(file.group, file.path, lines, index)
