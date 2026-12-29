import {
  type ChooserAction,
  type ChooserList,
  type ChooserRow,
  findListRow,
  isLeafAction,
  listRows,
  parentDir,
  rowPath,
  rowRoot,
} from "@vibest/state/folder-chooser"

export const PAGE_STEP = 10

export const stepDownKey = (
  listed: ChooserList,
  currentMark: string | null,
  opensAtKey: string | null,
): string | null => {
  const rows = listRows(listed)

  if (rows.length === 0) return null

  const at = currentMark === null ? -1 : rows.findIndex((r) => r.key === currentMark)

  if (at < 0) return rows[0]!.key

  const cur = rows[at]!
  const next = rows[at + 1]

  if (cur.kind === "likely" && next && next.kind !== "likely" && opensAtKey !== null) {
    const hit = rows.find((r) => r.key === opensAtKey)

    if (hit) return hit.key
  }

  return next?.key ?? null
}

export const stepUpKey = (listed: ChooserList, currentMark: string | null): string | "field" => {
  const rows = listRows(listed)
  const at = currentMark === null ? -1 : rows.findIndex((r) => r.key === currentMark)

  if (at <= 0) return "field"

  return rows[at - 1]!.key
}

export const edgeKey = (listed: ChooserList, first: boolean): string | null => {
  const rows = listRows(listed)

  if (rows.length === 0) return null

  return first ? rows[0]!.key : rows[rows.length - 1]!.key
}

export const pageKey = (listed: ChooserList, currentMark: string | null, down: boolean): string | null => {
  const rows = listRows(listed)

  if (rows.length === 0) return null

  const at = Math.max(0, currentMark === null ? -1 : rows.findIndex((r) => r.key === currentMark))
  const next = down ? Math.min(at + PAGE_STEP, rows.length - 1) : Math.max(0, at - PAGE_STEP)

  return rows[next]!.key
}

export type RightOutcome =
  | { readonly kind: "none" }
  | { readonly kind: "mark"; readonly key: string }
  | { readonly kind: "open"; readonly key: string }

export const rightOutcome = (listed: ChooserList, currentMark: string | null): RightOutcome => {
  if (currentMark === null) return { kind: "none" }

  const rows = listRows(listed)
  const at = rows.findIndex((r) => r.key === currentMark)

  if (at < 0) return { kind: "none" }

  const row = rows[at]!

  if (row.expanded === true) {
    const child = rows[at + 1]

    return child && child.depth > row.depth ? { kind: "mark", key: child.key } : { kind: "none" }
  }

  if (row.expanded === false) return { kind: "open", key: row.key }

  return { kind: "none" }
}

export type LeftOutcome =
  | { readonly kind: "none" }
  | { readonly kind: "close"; readonly key: string }
  | { readonly kind: "mark"; readonly key: string }

export const leftOutcome = (listed: ChooserList, currentMark: string | null): LeftOutcome => {
  if (currentMark === null) return { kind: "none" }

  const rows = listRows(listed)
  const at = rows.findIndex((r) => r.key === currentMark)

  if (at < 0) return { kind: "none" }

  const row = rows[at]!

  if (row.kind !== "tree") return { kind: "none" }

  if (row.expanded === true) return { kind: "close", key: row.key }

  for (let i = at - 1; i >= 0; i--) {
    const cand = rows[i]!

    if (cand.kind === "tree" && cand.depth < row.depth) return { kind: "mark", key: cand.key }
  }

  const parentKey = `${rowRoot(row.key)}${parentDir(rowPath(row.key))}`

  if (rows.some((cand) => cand.key === parentKey)) return { kind: "mark", key: parentKey }

  return { kind: "none" }
}

export type EnterOutcome =
  | { readonly kind: "none" }
  | { readonly kind: "submit"; readonly action: ChooserAction }
  | { readonly kind: "reveal"; readonly path: string }
  | { readonly kind: "open"; readonly key: string }

export const enterOutcome = (listed: ChooserList, currentMark: string | null): EnterOutcome => {
  const { action } = listed

  if (!action) return { kind: "none" }

  if (action.enterActs) return { kind: "submit", action }

  const row: ChooserRow | null = currentMark === null ? null : findListRow(listed, currentMark)

  if (!row || isLeafAction(row)) return { kind: "none" }

  if (listed.kind === "find") return { kind: "reveal", path: row.path }

  if (row.expanded === false) return { kind: "open", key: row.key }

  return { kind: "none" }
}

export const typeaheadKey = (listed: ChooserList, currentMark: string | null, query: string): string | null => {
  const rows = listRows(listed)

  if (rows.length === 0 || query === "") return null

  const at = currentMark === null ? -1 : rows.findIndex((r) => r.key === currentMark)
  const start = at < 0 ? 0 : [...query].length === 1 ? (at + 1) % rows.length : at

  for (let offset = 0; offset < rows.length; offset++) {
    const row = rows[(start + offset) % rows.length]!

    if (row.name.toLowerCase().startsWith(query)) return row.key
  }

  return null
}
