import { changeTotals } from "@vibest/state/branch"
import type { ChangedFile } from "@vibest/state/changed-files"
import {
  type Diff,
  type FileGroup,
  type GroupKind,
  hunkLines,
  keptSelection,
  newFileLines,
  shownLines,
} from "@vibest/state/changes"
import { diffVersion, newFileVersion } from "@vibest/state/comments"

export interface GroupRow {
  readonly group: FileGroup
  readonly add: number
  readonly del: number
}

export interface FileRow {
  readonly kind: GroupKind
  readonly file: ChangedFile
}

export type ChangeRow = GroupRow | FileRow

export const changeRowKey = (row: ChangeRow): string =>
  "group" in row ? row.group.kind : `${row.kind}:${row.file.path}`

export const keptFile = (
  groups: readonly FileGroup[],
  open: { readonly kind: GroupKind; readonly file: Pick<ChangedFile, "path"> } | null,
): FileRow | null => {
  const kept = keptSelection(groups, open && { group: open.kind, path: open.file.path })
  const file = groups.find((g) => g.kind === kept?.group)?.files.find((f) => f.path === kept?.path)

  return kept && file ? { kind: kept.group, file } : null
}

export interface DiffPage {
  readonly row: FileRow
  readonly diff: Diff
  readonly version: string | null
}

export interface RowText {
  readonly lines: readonly string[]
  readonly version: string | null
}

export const rowText = async (
  { file }: FileRow,
  read: {
    file(): Promise<string | null>
    hash(): Promise<string>
    diff(): Promise<string>
  },
): Promise<RowText> => {
  if (file.fresh) {
    const [text, hash] = await Promise.all([read.file(), read.hash()])
    const trimmed = hash.trim()

    return { lines: shownLines(newFileLines(text)), version: trimmed === "" ? null : newFileVersion(trimmed) }
  }

  const diff = await read.diff()

  return { lines: shownLines(hunkLines(diff, file.binary)), version: diff === "" ? null : diffVersion(diff) }
}

export const changeRows = (groups: readonly FileGroup[], folded: ReadonlySet<GroupKind>): readonly ChangeRow[] =>
  groups.flatMap((group): ChangeRow[] => {
    const { add, del } = changeTotals(group.files)

    return [
      { group, add, del },
      ...(folded.has(group.kind) ? [] : group.files.map((file) => ({ kind: group.kind, file }))),
    ]
  })
