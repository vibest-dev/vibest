import { Effect } from "effect"
import type { SqlClient } from "effect/sql"

import type { Migration } from "../migration.ts"
import { ONE_MACHINE_MIGRATION_ID, SESSION_WAITING_INDEX } from "../schema.sql.ts"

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

const dropCopies = (tx: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const copies = yield* tx<Copy>`SELECT s.id, s.machine, m.remote_id AS remote FROM session s
      LEFT JOIN machine m ON m.name = s.machine WHERE s.machine <> ''`

    const ids = new Set(copies.map((copy) => copy.id))

    for (const copy of copies) {
      if (copy.remote !== null)
        yield* tx`INSERT OR IGNORE INTO session_edge (from_session_id, to_remote_id, to_session_id)
          SELECT from_session_id, ${copy.remote}, to_session_id FROM session_edge
          WHERE to_remote_id = '' AND to_session_id = ${copy.id} AND from_session_id <> ${copy.id}`
      yield* tx`DELETE FROM session_edge WHERE (to_remote_id = '' AND to_session_id = ${copy.id})
        OR (from_session_id = ${copy.id} AND to_remote_id <> '')`
      yield* tx`DELETE FROM inbox WHERE recipient_session_id = ${copy.id}`
      yield* tx`DELETE FROM execution WHERE session_id = ${copy.id}`
      yield* tx`DELETE FROM process WHERE session_id = ${copy.id}`
      yield* tx`DELETE FROM session WHERE id = ${copy.id}`
      const events = yield* tx<EventRow>`SELECT position, type, data FROM event WHERE aggregate_id = ${copy.id}`
      const kept = events.filter((event) => linksHere(event, ids))

      for (const event of events)
        if (!kept.includes(event)) yield* tx`DELETE FROM event WHERE position = ${event.position}`

      if (kept.length === 0) yield* tx`DELETE FROM event_sequence WHERE aggregate_id = ${copy.id}`
    }

    return copies
  })

const dropHeld = (tx: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const held = yield* tx<{ id: string }>`SELECT id FROM outbox WHERE session_id = recipient OR recipient LIKE '%:%'`

    yield* tx`DELETE FROM outbox WHERE session_id = recipient OR recipient LIKE '%:%'`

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

const addressIssues = (tx: SqlClient.SqlClient, copies: ReadonlyMap<string, Copy>) =>
  Effect.gen(function* () {
    const issues = yield* tx<{ id: string; sessions: string }>`SELECT id, sessions FROM issue`

    for (const issue of issues) {
      const sessions: ReadonlyArray<string> = JSON.parse(issue.sessions)

      if (sessions.some((id) => copies.has(id)))
        yield* tx`UPDATE issue SET sessions = ${JSON.stringify(addressed(copies)(sessions))} WHERE id = ${issue.id}`
    }
  })

export const oneMachineMigration: Migration = {
  id: ONE_MACHINE_MIGRATION_ID,
  up: (tx) =>
    Effect.gen(function* () {
      const held = yield* dropHeld(tx)
      const copies = new Map((yield* dropCopies(tx)).map((copy) => [copy.id, copy]))
      yield* addressIssues(tx, copies)
      yield* rewriteEvents(tx, copies, held)
      yield* tx`ALTER TABLE remote ADD COLUMN calls_me TEXT NOT NULL DEFAULT ''`
      yield* tx`DROP INDEX session_waiting`
      yield* tx`ALTER TABLE session DROP COLUMN machine`
      yield* tx`ALTER TABLE session DROP COLUMN start`
      yield* tx.unsafe(SESSION_WAITING_INDEX)
    }),
}
