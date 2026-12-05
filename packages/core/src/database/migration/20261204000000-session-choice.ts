import { Identifier } from "@vibest/schema/identifier"
import { Clock, Effect } from "effect"
import type { SqlClient } from "effect/sql"

import type { Migration } from "../migration.ts"
import { PROCESS_LIVE_INDEX, SESSION_CHOICE_MIGRATION_ID, SESSION_WAITING_INDEX } from "../schema.sql.ts"

type EventRow = {
  readonly position: number
  readonly aggregate: string
  readonly type: string
  readonly data: string
}

type Choice = {
  readonly harness: string
  readonly provider?: string
  readonly model?: string
  readonly runtime: string
}

const choiceOf = (started: Choice): Choice => ({
  harness: started.harness,
  ...(started.provider !== undefined && { provider: started.provider }),
  ...(started.model !== undefined && { model: started.model }),
  runtime: started.runtime,
})

const rewritten = (event: EventRow, latest: ReadonlyMap<string, Choice>) => {
  const data = JSON.parse(event.data)

  if (event.type === "session.created.1")
    return { harness: "", runtime: "", ...data, ...latest.get(event.aggregate), machine: "" }

  return event.type === "process.ended.1" && data.reason === "move" ? { ...data, reason: "handoff" } : undefined
}

const rewriteLedger = (tx: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const events = yield* tx<EventRow>`SELECT position, aggregate_id AS aggregate, type, data FROM event
      WHERE type IN ('session.created.1', 'process.started.1', 'process.ended.1') ORDER BY position`

    const latest = new Map<string, Choice>()

    for (const event of events)
      if (event.type === "process.started.1") latest.set(event.aggregate, choiceOf(JSON.parse(event.data)))

    for (const event of events) {
      const next = rewritten(event, latest)

      if (next !== undefined)
        yield* tx`UPDATE event SET data = ${JSON.stringify(next)} WHERE position = ${event.position}`
    }
  })

const recordEnqueuedAt = (tx: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const enqueued = yield* tx<{ aggregate: string; created: number; data: string }>`SELECT aggregate_id AS aggregate,
        created, data FROM event WHERE type = 'session.inbox.enqueued.1'`

    for (const event of enqueued)
      yield* tx`UPDATE inbox SET enqueued_at = ${event.created}
        WHERE recipient_session_id = ${event.aggregate} AND id = ${JSON.parse(event.data).messageId}`
  })

type Waiting = {
  readonly id: string
  readonly name: string
  readonly task: number | null
  readonly heir: string | null
}

type Fact = Readonly<Record<string, string | number | Readonly<Record<string, string>>>>

const NOT_STARTED = "the session did not start"

const noticeEnvelope = (message: string) =>
  ["<vibest-message>", "<message>", message, "</message>", "</vibest-message>"].join("\n")

const notStartedNotice = (session: Waiting) =>
  `${session.id} (${session.name}) did not start: vibest was upgraded while it was waiting for a free slot; run it again`

const recordNotStarted = (tx: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const at = yield* Clock.currentTimeMillis
    const ids = Identifier.make()

    const append = (aggregate: string, type: string, data: Fact) =>
      Effect.gen(function* () {
        yield* tx`INSERT INTO event_sequence (aggregate_id, seq) VALUES (${aggregate}, 1)
          ON CONFLICT(aggregate_id) DO UPDATE SET seq = seq + 1`
        yield* tx`INSERT INTO event (id, aggregate_id, seq, created, type, data)
          VALUES (${`evt_${ids.ascending(at)}`}, ${aggregate},
            (SELECT seq FROM event_sequence WHERE aggregate_id = ${aggregate}), ${at}, ${type}, ${JSON.stringify(data)})`
        yield* tx`UPDATE session SET active_at = max(coalesce(active_at, 0), ${at}) WHERE id = ${aggregate}`
      })

    const waiting = yield* tx<Waiting>`SELECT s.id, s.name,
        (SELECT i.id FROM inbox i WHERE i.recipient_session_id = s.id AND i.id = s.message_id
          AND i.status IN ('pending', 'delivering')) AS task,
        (SELECT p.id FROM session p WHERE p.id = s.parent_session_id AND p.ended_at IS NULL) AS heir
      FROM session s
      WHERE s.ended_at IS NULL AND (s.parent_session_id IS NOT NULL OR s.origin_remote IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM process p WHERE p.session_id = s.id)
        AND NOT EXISTS (SELECT 1 FROM execution e WHERE e.session_id = s.id AND e.outcome IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM inbox i WHERE i.recipient_session_id = s.id AND i.id = s.message_id
          AND i.status IN ('failed', 'dropped'))
      ORDER BY s.created_at, s.id`

    for (const session of waiting) {
      const [next] = yield* tx<{ id: number }>`SELECT coalesce(max(id), 0) + 1 AS id FROM execution
        WHERE session_id = ${session.id}`

      const execution = next!.id
      yield* append(session.id, "session.execution.allocated.1", { sessionId: session.id, executionId: execution })
      yield* tx`INSERT INTO execution (session_id, id, process_id, typed, booked_at, owner)
        VALUES (${session.id}, ${execution}, NULL, NULL, ${at},
          CASE WHEN EXISTS (SELECT 1 FROM execution WHERE session_id = ${session.id} AND owner = 1) THEN 0 ELSE 1 END)`
      yield* append(session.id, "session.execution.unresolved.1", {
        sessionId: session.id,
        executionId: execution,
        observation: "not_started",
      })
      yield* tx`UPDATE execution SET outcome = 'not_started', owner = 0, ended_at = ${at}, reply = NULL, failure = NULL,
          failure_kind = NULL
        WHERE session_id = ${session.id} AND id = ${execution}`

      if (session.task !== null) {
        yield* append(session.id, "session.inbox.dropped.1", {
          sessionId: session.id,
          messageId: session.task,
          reason: NOT_STARTED,
        })
        yield* tx`UPDATE inbox SET status = 'dropped' WHERE recipient_session_id = ${session.id} AND id = ${session.task}`
      }

      if (session.heir === null) continue

      const [message] = yield* tx<{ id: number }>`SELECT coalesce(max(id), 0) + 1 AS id FROM inbox
        WHERE recipient_session_id = ${session.heir}`

      const content = noticeEnvelope(notStartedNotice(session))

      yield* append(session.heir, "session.inbox.enqueued.1", {
        sessionId: session.heir,
        messageId: message!.id,
        sender: { type: "vibest" },
        content,
        aboutSessionId: session.id,
      })
      yield* tx`INSERT INTO inbox (recipient_session_id, id, sender_type, sender_key, about_session_id, content, status,
          enqueued_at)
        VALUES (${session.heir}, ${message!.id}, 'vibest', 'vibest', ${session.id}, ${content}, 'pending', ${at})`
    }
  })

type Away = {
  readonly from: string
  readonly to: string
  readonly machine: string
  readonly project: string
}

const recordAway = (tx: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const at = yield* Clock.currentTimeMillis
    const ids = Identifier.make()

    const edges = yield* tx<Away>`SELECT e.from_session_id AS "from", e.to_session_id AS "to", m.name AS machine,
        s.project_id AS project
      FROM session_edge e JOIN machine m ON m.remote_id = e.to_remote_id JOIN session s ON s.id = e.from_session_id
      WHERE NOT EXISTS (SELECT 1 FROM session x WHERE x.id = e.to_session_id)
        AND NOT EXISTS (SELECT 1 FROM session o WHERE o.origin_remote = e.to_remote_id
          AND o.origin_session = e.to_session_id)
      ORDER BY e.rowid`

    const seen = new Set<string>()

    for (const edge of edges) {
      if (seen.has(edge.to)) continue
      seen.add(edge.to)
      const name = `session on ${edge.machine}`

      const created = {
        sessionId: edge.to,
        project: edge.project,
        agent: "remote",
        name,
        directory: "",
        parent: edge.from,
        harness: "",
        runtime: "",
        machine: edge.machine,
      }

      yield* tx`INSERT INTO event_sequence (aggregate_id, seq) VALUES (${edge.to}, 1)
        ON CONFLICT(aggregate_id) DO UPDATE SET seq = seq + 1`
      yield* tx`INSERT INTO event (id, aggregate_id, seq, created, type, data)
        VALUES (${`evt_${ids.ascending(at)}`}, ${edge.to},
          (SELECT seq FROM event_sequence WHERE aggregate_id = ${edge.to}), ${at}, 'session.created.1',
          ${JSON.stringify(created)})`
      yield* tx`INSERT INTO session (id, project_id, parent_session_id, agent, name, directory, created_at, harness,
          runtime, machine)
        VALUES (${edge.to}, ${edge.project}, ${edge.from}, 'remote', ${name}, '', ${at}, '', '', ${edge.machine})`
    }
  })

export const sessionChoiceMigration: Migration = {
  id: SESSION_CHOICE_MIGRATION_ID,
  up: (tx) =>
    Effect.gen(function* () {
      yield* tx`ALTER TABLE session ADD COLUMN harness TEXT NOT NULL DEFAULT ''`
      yield* tx`ALTER TABLE session ADD COLUMN provider TEXT`
      yield* tx`ALTER TABLE session ADD COLUMN model TEXT`
      yield* tx`ALTER TABLE session ADD COLUMN runtime TEXT NOT NULL DEFAULT ''`
      yield* tx`ALTER TABLE session ADD COLUMN machine TEXT NOT NULL DEFAULT ''`
      yield* tx`ALTER TABLE session ADD COLUMN start TEXT`
      yield* tx`ALTER TABLE inbox ADD COLUMN enqueued_at INTEGER NOT NULL DEFAULT 0`
      yield* tx.unsafe(SESSION_WAITING_INDEX)
      yield* tx`DROP INDEX process_live`
      yield* tx.unsafe(PROCESS_LIVE_INDEX)
      yield* tx`UPDATE session SET (harness, provider, model, runtime) = (SELECT p.harness, p.provider, p.model, p.runtime
        FROM process p WHERE p.session_id = session.id ORDER BY p.id DESC LIMIT 1)
        WHERE EXISTS (SELECT 1 FROM process p WHERE p.session_id = session.id)`
      yield* tx`UPDATE process SET end_reason = 'handoff' WHERE end_reason = 'move'`
      yield* rewriteLedger(tx)
      yield* recordEnqueuedAt(tx)
      yield* recordNotStarted(tx)
      yield* recordAway(tx)
    }),
}
