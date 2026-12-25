import type { InboxRow } from "@vibest/schema/session"

export interface Batch {
  readonly rows: ReadonlyArray<InboxRow>
  readonly remaining: number
}

const counted = (row: InboxRow) => row.sender.type !== "user" && row.delivery !== "steer"

export const nextBatch = (pending: ReadonlyArray<InboxRow & { readonly handoff?: boolean }>, limit: number): Batch => {
  const first = pending[0]
  if (first === undefined) return { rows: pending, remaining: 0 }
  const user = first.sender.type === "user"
  let size = 0
  let taken = 0

  for (const row of pending) {
    if (size > 0 && (first.handoff || row.handoff || (row.sender.type === "user") !== user)) break
    if (counted(row)) {
      if (taken === limit) break
      taken++
    }
    size++
  }

  if (size === pending.length) return { rows: pending, remaining: 0 }
  const remaining = pending.reduce((n, row, i) => (i >= size && counted(row) ? n + 1 : n), 0)

  return { rows: pending.slice(0, size), remaining }
}
