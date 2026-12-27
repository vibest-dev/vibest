import { changeTotals } from "@vibest/state/branch"
import type { ChangedFile } from "@vibest/state/changed-files"
import { type FileGroup, type GroupKind, keptSelection } from "@vibest/state/changes"

import { controlName } from "../../shared/control-name.ts"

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

export const statusName = { A: "Added", M: "Modified", D: "Deleted", U: "Unmerged" } as const

const stageName = { staged: "staged", unstaged: "unstaged", commits: "committed" } as const

export const changeRowName = (row: ChangeRow, folded: ReadonlySet<GroupKind>): string =>
  "group" in row
    ? controlName(folded.has(row.group.kind) ? "Expand" : "Collapse", row.group.title)
    : `${row.file.path}, ${statusName[row.file.status]}, ${stageName[row.kind]}`

export const changeRowKey = (row: ChangeRow): string =>
  "group" in row ? row.group.kind : `${row.kind}:${row.file.path}`

export const keptFile = (groups: readonly FileGroup[], open: FileRow | null): FileRow | null => {
  const kept = keptSelection(groups, open && { group: open.kind, path: open.file.path })
  const file = groups.find((g) => g.kind === kept?.group)?.files.find((f) => f.path === kept?.path)

  return kept && file ? { kind: kept.group, file } : null
}

export const changeRows = (groups: readonly FileGroup[], folded: ReadonlySet<GroupKind>): readonly ChangeRow[] =>
  groups.flatMap((group): ChangeRow[] => {
    const { add, del } = changeTotals(group.files)

    return [
      { group, add, del },
      ...(folded.has(group.kind) ? [] : group.files.map((file) => ({ kind: group.kind, file }))),
    ]
  })
