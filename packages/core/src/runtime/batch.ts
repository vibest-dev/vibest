import type { InboxRow } from "@vibest/schema/session"

const fromUser = (row: InboxRow) => row.sender.type === "user"

export const nextBatch = (pending: ReadonlyArray<InboxRow & { readonly handoff?: boolean }>) => {
  const first = pending[0]

  if (first === undefined) return pending

  if (first.delivery === "steer" || first.handoff) return [first]

  const other = pending.findIndex((row) => row.delivery === "steer" || row.handoff || fromUser(row) !== fromUser(first))

  return other === -1 ? pending : pending.slice(0, other)
}
