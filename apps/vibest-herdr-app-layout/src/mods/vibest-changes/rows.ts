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
}

export const rowLines = async (
  { file }: FileRow,
  readFile: () => Promise<string | null>,
  readDiff: () => Promise<string>,
): Promise<string[]> =>
  shownLines(file.fresh ? newFileLines(await readFile()) : hunkLines(await readDiff(), file.binary))

export const changeRows = (groups: readonly FileGroup[], folded: ReadonlySet<GroupKind>): readonly ChangeRow[] =>
  groups.flatMap((group): ChangeRow[] => {
    const { add, del } = changeTotals(group.files)

    return [
      { group, add, del },
      ...(folded.has(group.kind) ? [] : group.files.map((file) => ({ kind: group.kind, file }))),
    ]
  })
