import { changeTotals } from "@vibest/state/branch"
import type { ChangedFile } from "@vibest/state/changed-files"
import type { FileGroup, GroupKind } from "@vibest/state/changes"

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

export const changeRows = (groups: readonly FileGroup[], folded: ReadonlySet<GroupKind>): readonly ChangeRow[] =>
  groups.flatMap((group): ChangeRow[] => {
    const { add, del } = changeTotals(group.files)

    return [
      { group, add, del },
      ...(folded.has(group.kind) ? [] : group.files.map((file) => ({ kind: group.kind, file }))),
    ]
  })
