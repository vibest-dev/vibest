import { Effect } from "effect"
import type { SqlClient } from "effect/sql"

import type { Migration } from "../migration.ts"
import { ONE_MACHINE_MIGRATION_ID } from "../schema.sql.ts"

type Copy = {
  readonly id: string
  readonly machine: string
  readonly remote: string | null
}

type EventRow = {
  readonly position: number
  readonly type: string
  readonly data: string
}

const linksHere = (event: EventRow, copies: ReadonlySet<string>) => {
  if (event.type !== "session.linked.1" && event.type !== "session.unlinked.1") return false
  const data = JSON.parse(event.data)

  return data.remote === undefined && !copies.has(data.to)
}

const copiesOf = (tx: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const placed = yield* tx<{ aggregate: string; data: string }>`SELECT aggregate_id AS aggregate, data FROM event
      WHERE type IN ('session.created.1', 'session.handoff.1') ORDER BY position`

    const machines = new Map<string, string>()

    for (const event of placed) {
      const { machine }: { readonly machine?: string } = JSON.parse(event.data)

      if (machine !== undefined) machines.set(event.aggregate, machine)
    }

    const remotes = new Map(
      (yield* tx<{ name: string; remote: string }>`SELECT name, remote_id AS remote FROM machine`).map((row) => [
        row.name,
        row.remote,
      ]),
    )

    return [...machines].flatMap(([id, machine]): ReadonlyArray<Copy> =>
      machine === "" ? [] : [{ id, machine, remote: remotes.get(machine) ?? null }],
    )
  })

const dropCopies = (tx: SqlClient.SqlClient, copies: ReadonlyMap<string, Copy>) =>
  Effect.gen(function* () {
    const ids = new Set(copies.keys())

    for (const copy of copies.values()) {
      const events = yield* tx<EventRow>`SELECT position, type, data FROM event WHERE aggregate_id = ${copy.id}`
      const kept = events.filter((event) => linksHere(event, ids))

      for (const event of events)
        if (!kept.includes(event)) yield* tx`DELETE FROM event WHERE position = ${event.position}`

      if (kept.length === 0) yield* tx`DELETE FROM event_sequence WHERE aggregate_id = ${copy.id}`
    }
  })

const dropHeld = (tx: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const held = yield* tx<{ id: string }>`SELECT id FROM outbox WHERE session_id = recipient OR recipient LIKE '%:%'`

    return new Set(held.map((row) => row.id))
  })

const addressed = (copies: ReadonlyMap<string, Copy>) => (sessions: ReadonlyArray<string>) =>
  sessions.map((id) => {
    const copy = copies.get(id)

    return copy === undefined ? id : `${copy.machine}/${id}`
  })

const rewritten = (
  event: EventRow,
  copies: ReadonlyMap<string, Copy>,
  held: ReadonlySet<string>,
): object | "drop" | undefined => {
  const data = JSON.parse(event.data)

  switch (event.type) {
    case "session.created.1": {
      const { machine: _machine, start: _start, ...rest } = data

      return rest
    }

    case "session.handoff.1": {
      const { machine: _machine, ...rest } = data

      return rest
    }

    case "session.linked.1":
    case "session.unlinked.1": {
      const copy = data.remote === undefined ? copies.get(data.to) : undefined

      if (copy === undefined) return undefined

      return copy.remote === null ? "drop" : { ...data, remote: copy.remote }
    }

    case "project.issue.created.1":
    case "project.issue.updated.1":
      return Array.isArray(data.sessions) && data.sessions.some((id: string) => copies.has(id))
        ? { ...data, sessions: addressed(copies)(data.sessions) }
        : undefined
    case "remote.outbox.queued.1":
      return held.has(data.id) ? "drop" : undefined
    case "remote.outbox.acked.1": {
      const ids: ReadonlyArray<string> = data.ids.filter((id: string) => !held.has(id))

      return ids.length === data.ids.length ? undefined : ids.length === 0 ? "drop" : { ...data, ids }
    }

    default:
      return undefined
  }
}

const rewriteEvents = (tx: SqlClient.SqlClient, copies: ReadonlyMap<string, Copy>, held: ReadonlySet<string>) =>
  Effect.gen(function* () {
    const events = yield* tx<EventRow>`SELECT position, type, data FROM event WHERE type IN ('session.created.1',
      'session.handoff.1', 'session.linked.1', 'session.unlinked.1', 'project.issue.created.1',
      'project.issue.updated.1', 'remote.outbox.queued.1', 'remote.outbox.acked.1') ORDER BY position`

    for (const event of events) {
      const next = rewritten(event, copies, held)

      if (next === "drop") yield* tx`DELETE FROM event WHERE position = ${event.position}`
      else if (next !== undefined)
        yield* tx`UPDATE event SET data = ${JSON.stringify(next)} WHERE position = ${event.position}`
    }
  })

export const oneMachineMigration: Migration = {
  id: ONE_MACHINE_MIGRATION_ID,
  up: (tx) =>
    Effect.gen(function* () {
      const held = yield* dropHeld(tx)
      const copies = new Map((yield* copiesOf(tx)).map((copy) => [copy.id, copy]))
      yield* dropCopies(tx, copies)
      yield* rewriteEvents(tx, copies, held)
    }),
}
