import type { InboxRow, Taken } from "@vibest/schema/session"

export type Pending = InboxRow & {
  readonly handoff?: boolean
  readonly command?: Taken["command"]
  readonly held?: boolean
  readonly requestId?: string | null
}

export interface Batch {
  readonly rows: ReadonlyArray<Pending>
  readonly remaining: number
}

export const fromUser = (row: InboxRow) => row.sender.type === "user"

export const fromPerson = (row: Pending) => fromUser(row) && row.requestId?.startsWith("aut:") !== true

const rank = (row: Pending) => (row.held === true ? 2 : Number(counted(row)))

const alone = (row: Pending) => row.handoff === true || row.command !== undefined

export const counted = (row: Pending) => !row.handoff && !fromUser(row) && row.delivery !== "steer"

export const nextBatch = (pending: ReadonlyArray<Pending>, limit: number): Batch => {
  const ordered = pending.toSorted((a, b) => rank(a) - rank(b))
  const first = ordered[0]

  if (first === undefined) return { rows: pending, remaining: 0 }
  const user = fromUser(first)
  const person = fromPerson(first)
  let size = 0
  let taken = 0

  for (const row of ordered) {
    if (row.held === true) break

    if (size > 0 && (alone(first) || alone(row) || fromUser(row) !== user || fromPerson(row) !== person)) break

    if (counted(row)) {
      if (taken === limit) break
      taken++
    }

    size++
  }

  if (size === ordered.length) return { rows: ordered, remaining: 0 }
  const remaining = ordered.reduce((n, row, i) => (i >= size && counted(row) ? n + 1 : n), 0)

  return { rows: ordered.slice(0, size), remaining }
}
