import type { InboxRow } from "@vibest/schema/session"

import { HANDOFF_REQUEST } from "../inbox/sql.ts"

const fromUser = (row: InboxRow) => row.sender.type === "user"

const handoff = (row: InboxRow & { readonly requestId?: string | undefined }) =>
  row.requestId?.startsWith(HANDOFF_REQUEST) === true

export const nextBatch = (pending: ReadonlyArray<InboxRow & { readonly requestId?: string | undefined }>) => {
  const first = pending[0]

  if (first === undefined) return pending

  if (first.delivery === "steer" || handoff(first)) return [first]

  const other = pending.findIndex(
    (row) => row.delivery === "steer" || handoff(row) || fromUser(row) !== fromUser(first),
  )

  return other === -1 ? pending : pending.slice(0, other)
}
