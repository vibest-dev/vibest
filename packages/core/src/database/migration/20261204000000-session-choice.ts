import { Identifier } from "@vibest/schema/identifier"
import { Clock, Effect } from "effect"
import type { SqlClient } from "effect/sql"

import type { Migration } from "../migration.ts"
import { SESSION_CHOICE_MIGRATION_ID } from "../schema.sql.ts"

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

const rewriteEvents = (tx: SqlClient.SqlClient) =>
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

type Session = {
  readonly id: string
  created?: {
    readonly name: string
    readonly at: number
    readonly parent?: string
    readonly origin: boolean
    readonly message?: number
  }
  ended: boolean
  process: boolean
  outcome: boolean
  lastExecution: number
  lastMessage: number
  readonly executions: Set<number>
  readonly inbox: Map<number, string>
}

type Fact = Readonly<Record<string, string | number | Readonly<Record<string, string>>>>

const NOT_STARTED = "the session did not start"

const noticeEnvelope = (message: string) =>
  ["<vibest-message>", "<message>", message, "</message>", "</vibest-message>"].join("\n")

const notStartedNotice = (session: Session) =>
  `${session.id} (${session.created?.name}) did not start: vibest was upgraded while it was waiting for a free slot; run it again`

const INBOX_STATUS = new Map([
  ["session.inbox.delivering.1", "delivering"],
  ["session.inbox.delivered.1", "delivered"],
  ["session.inbox.failed.1", "failed"],
  ["session.inbox.dropped.1", "dropped"],
])

const EXECUTION_ENDS = new Set([
  "session.execution.succeeded.1",
  "session.execution.failed.1",
  "session.execution.interrupted.1",
  "session.execution.unresolved.1",
])

const sessionsOf = (events: ReadonlyArray<EventRow & { readonly created: number }>) => {
  const sessions = new Map<string, Session>()

  const sessionOf = (id: string) => {
    const known = sessions.get(id)

    if (known !== undefined) return known

    const session: Session = {
      id,
      ended: false,
      process: false,
      outcome: false,
      lastExecution: 0,
      lastMessage: 0,
      executions: new Set(),
      inbox: new Map(),
    }

    sessions.set(id, session)

    return session
  }

  for (const event of events) {
    const data = JSON.parse(event.data)
    const session = sessionOf(event.aggregate)

    if (event.type === "session.created.1")
      session.created = {
        name: data.name,
        at: event.created,
        parent: data.parent,
        origin: data.origin !== undefined,
        message: data.messageId,
      }
    else if (event.type === "session.archived.1") session.ended = true
    else if (event.type === "process.started.1") session.process = true
    else if (event.type === "session.execution.allocated.1") {
      session.executions.add(data.executionId)
      session.lastExecution = Math.max(session.lastExecution, data.executionId)
    } else if (EXECUTION_ENDS.has(event.type) && session.executions.has(data.executionId)) session.outcome = true
    else if (event.type === "session.inbox.enqueued.1") {
      session.inbox.set(data.messageId, "pending")
      session.lastMessage = Math.max(session.lastMessage, data.messageId)
    } else {
      const status = INBOX_STATUS.get(event.type)

      if (status !== undefined && session.inbox.has(data.messageId)) session.inbox.set(data.messageId, status)
    }
  }

  return sessions
}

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
      })

    const events = yield* tx<EventRow & { created: number }>`SELECT position, aggregate_id AS aggregate, created, type,
        data FROM event WHERE type LIKE 'session.%' OR type = 'process.started.1' ORDER BY position`

    const sessions = sessionsOf(events)

    const waiting = [...sessions.values()]
      .filter(
        (session) =>
          session.created !== undefined &&
          !session.ended &&
          (session.created.parent !== undefined || session.created.origin) &&
          !session.process &&
          !session.outcome &&
          !["failed", "dropped"].includes(session.inbox.get(session.created.message ?? 0) ?? ""),
      )
      .sort((a, b) => a.created!.at - b.created!.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

    for (const session of waiting) {
      const execution = session.lastExecution + 1
      const message = session.created?.message
      const status = message === undefined ? undefined : session.inbox.get(message)
      const task = status === "pending" || status === "delivering" ? message : undefined
      const parent = session.created?.parent === undefined ? undefined : sessions.get(session.created.parent)
      const heir = parent?.created === undefined || parent.ended ? undefined : parent

      yield* append(session.id, "session.execution.allocated.1", { sessionId: session.id, executionId: execution })
      yield* append(session.id, "session.execution.unresolved.1", {
        sessionId: session.id,
        executionId: execution,
        observation: "not_started",
      })

      if (task !== undefined)
        yield* append(session.id, "session.inbox.dropped.1", {
          sessionId: session.id,
          messageId: task,
          reason: NOT_STARTED,
        })

      if (heir === undefined) continue

      heir.lastMessage++
      yield* append(heir.id, "session.inbox.enqueued.1", {
        sessionId: heir.id,
        messageId: heir.lastMessage,
        sender: { type: "vibest" },
        content: noticeEnvelope(notStartedNotice(session)),
        aboutSessionId: session.id,
      })
    }
  })

export const sessionChoiceMigration: Migration = {
  id: SESSION_CHOICE_MIGRATION_ID,
  up: (tx) =>
    Effect.gen(function* () {
      yield* rewriteEvents(tx)
      yield* recordNotStarted(tx)
    }),
}
