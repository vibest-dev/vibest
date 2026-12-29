import { Text } from "@vibest/schema/text"
import { type Entry, TOTAL } from "@vibest/state/file-tree"

const DEEPEST = 40
const CHANGED_LIMIT = 60

export const TREE_ROW_H = 28

export interface TreeRow {
  readonly path: string
  readonly name: string
  readonly dir: boolean
  readonly depth: number
}

export const treeRows = (
  entries: ReadonlyMap<string, readonly Entry[]>,
  open: ReadonlySet<string>,
): readonly TreeRow[] => {
  const rows: TreeRow[] = []

  const add = (folder: string, depth: number): void => {
    if (depth > DEEPEST) return

    for (const { name, dir } of entries.get(folder) ?? []) {
      if (rows.length >= TOTAL) return
      const path = folder ? `${folder}/${name}` : name

      rows.push({ path, name, dir, depth })

      if (dir && open.has(path)) add(path, depth + 1)
    }
  }

  add("", 0)

  return rows
}

export interface ChangedMark {
  readonly full: string
  readonly rel: string
  readonly mark: string
}

export interface ChangedMarks {
  readonly shown: readonly ChangedMark[]
  readonly more: number
}

export const changedMarks = (marks: Readonly<Record<string, string>>, root: string | null): ChangedMarks => {
  if (!root) return { shown: [], more: 0 }

  const prefix = `${root.replace(/\/+$/, "")}/`

  return Text.cap(
    Object.entries(marks)
      .flatMap(([full, mark]) => (full.startsWith(prefix) ? [{ full, rel: full.slice(prefix.length), mark }] : []))
      .sort((a, b) => a.rel.localeCompare(b.rel)),
    CHANGED_LIMIT,
  )
}
