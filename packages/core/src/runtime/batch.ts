import type { InboxRow } from "@vibest/schema/session"

const fromUser = (row: InboxRow) => row.sender.type === "user"

export const nextBatch = (pending: ReadonlyArray<InboxRow>) => {
  const first = pending[0]

  if (first === undefined) return pending

  if (first.delivery === "steer") return [first]
  const other = pending.findIndex((row) => row.delivery === "steer" || fromUser(row) !== fromUser(first))

  return other === -1 ? pending : pending.slice(0, other)
}
