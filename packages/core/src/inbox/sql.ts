import type { Attention } from "@vibest/schema/attention"
import type { Environment } from "@vibest/schema/environment"
import { type Actor, type ExecutionOutcome } from "@vibest/schema/event"
import { sessionLabel } from "@vibest/schema/id"
import { type Delivery, InboxRow, RequestConflict, type InboxStatus } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { Clock, Effect, Match, Predicate, Schema } from "effect"
import type { SecureRandom } from "effect/crypto"
import type { SqlClient, Statement } from "effect/sql"

import { openOrphanAttention, resolveOpenAttention } from "../attention/sql.ts"
import type { Bus } from "../bus.ts"
import {
  BOT_RUNTIME,
  goesOnAt,
  type InboxSql as InboxColumns,
  localSessionOf,
  type NewInboxRow,
  pinnedOwner,
  sendingSession,
  toInbox,
} from "../database/rows.ts"
import { queueForRemote, sessionActorOf } from "../remote/sql.ts"
import { envelopeOf, noticeEnvelope } from "../session/replies.ts"
import { isLiveSession, markSeen, nearestAlive, openExecution } from "../session/sql.ts"
import { ROOT_FIRST_INPUT } from "../session/system-prompt.ts"
import { newestStep, taskMessages } from "../workflow/sql.ts"
import { holds, SPILLED } from "./spill.ts"

type InboxKey = { readonly session: string; readonly id: number }

export const HANDOFF_REQUEST = "handoff:"

export const handoffNotice = (sql: SqlClient.SqlClient) => sql`coalesce(
  m.sender_type = 'vibest' AND m.request_id = ${HANDOFF_REQUEST} || m.enqueued_at
  AND m.source_environment_id = (SELECT value FROM kv WHERE key = 'environment_id'), 0)`

const decodeInbox = Schema.decodeUnknownEffect(Schema.Array(InboxRow))

export const inboxWhere = (
  sql: SqlClient.SqlClient,
  where: Statement.Fragment,
  order: Statement.Fragment = sql`m.id`,
) =>
  sql<
    InboxColumns & { readonly handoff: number; readonly enqueuedAt: number }
  >`SELECT m.id, m.recipient_session_id AS session_id,
      m.sender_type, m.sender_session_id, m.sender_agent, m.sender_title, m.source_environment_id,m.sender_environment_name, m.sender_plugin, m.text,
      m.status, m.delivery, m.enqueued_at, ${handoffNotice(sql)} AS handoff
    FROM inbox m WHERE ${where} ORDER BY ${order}`.pipe(
    Effect.flatMap((rows) =>
      decodeInbox(rows.map(toInbox)).pipe(
        Effect.map((decoded) =>
          decoded.map((row, index) => ({
            ...row,
            handoff: rows[index]?.handoff === 1,
            enqueuedAt: rows[index]!.enqueuedAt,
          })),
        ),
      ),
    ),
  )

export const inboxIn = (sql: SqlClient.SqlClient, recipient: string, ids: ReadonlyArray<number>) =>
  inboxWhere(sql, sql`m.recipient_session_id = ${recipient} AND ${sql.in("m.id", ids)}`)

export const sendWhere = (sql: SqlClient.SqlClient, sessionId: string, status: InboxStatus) =>
  sql`m.recipient_session_id = ${sessionId} AND m.status = ${status}
    AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = m.recipient_session_id AND s.message_id = m.id)`

export const sendOrder = (sql: SqlClient.SqlClient) => sql`handoff DESC, m.delivery = 'steer' DESC, m.id`

export const findSend = (sql: SqlClient.SqlClient, sessionId: string, status: InboxStatus) =>
  inboxWhere(sql, sendWhere(sql, sessionId, status), sendOrder(sql))

export const pendingBefore = (sql: SqlClient.SqlClient, sessionId: string, at: number) =>
  inboxWhere(
    sql,
    sql`m.recipient_session_id = ${sessionId} AND m.status = 'pending' AND m.enqueued_at < ${at}
      AND NOT ${handoffNotice(sql)}
      AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = m.recipient_session_id AND s.message_id = m.id)`,
  )

export const TAKEN_BACK = "taken back"

export const undelivered = (sql: SqlClient.SqlClient, sessionId: string) =>
  Effect.map(
    Effect.forEach(["pending", "failed"] as const, (status) => findSend(sql, sessionId, status)),
    (rows) => rows.flat(),
  )

export const undeliveredTo = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  bus: Bus.Interface,
  sessionId: string,
) {
  const lastDelivered = sql`coalesce((SELECT max(id) FROM inbox
    WHERE recipient_session_id = ${sessionId} AND status = 'delivered'), 0)`

  const own = (yield* undelivered(sql, sessionId)).filter(({ sender }) => sender.type === "user").map(({ id }) => id)

  const rows = yield* inboxWhere(
    sql,
    sql`m.recipient_session_id = ${sessionId} AND (m.status = 'pending' OR ${sql.in("m.id", own)}
      OR (m.status = 'delivering' AND (m.recipient_execution_id IS NULL OR m.sender_type = 'user'))
      OR (m.status IN ('delivering', 'failed', 'dropped') AND m.id > ${lastDelivered})
      OR m.recipient_execution_id = (SELECT id FROM execution WHERE session_id = ${sessionId} AND owner = 1))`,
  )

  const failures = yield* bus.storedOf(sessionId, [SessionEvent.InboxFailed, SessionEvent.InboxDropped])
  const failed = new Map(failures.map(({ data }) => [data.messageId, data.reason]))

  return rows.flatMap((row) => {
    const reason = failed.get(row.id) ?? null

    return reason === TAKEN_BACK ? [] : [{ ...row, failed: reason }]
  })
})

export const untakenTask = (sql: SqlClient.SqlClient, id: string) =>
  sql<{ id: number; text: string }>`SELECT i.id, i.text FROM inbox i
    JOIN session s ON s.id = i.recipient_session_id AND s.message_id = i.id
    WHERE i.recipient_session_id = ${id} AND i.status = 'pending' AND i.recipient_execution_id IS NULL
    LIMIT 1`.pipe(Effect.map((rows) => rows[0]))

const unhanded = (sql: SqlClient.SqlClient, sessionId: string) =>
  sql`recipient_session_id = ${sessionId}
    AND (status = 'pending' OR (status = 'delivering' AND recipient_execution_id IS NULL))`

export const unhandedTaskWhere = (sql: SqlClient.SqlClient, sessionId: string) =>
  sql`${unhanded(sql, sessionId)} AND id = (SELECT message_id FROM session WHERE id = ${sessionId})`

export const unhandedRequestWhere = (sql: SqlClient.SqlClient, sessionId: string, request: string) =>
  sql`${unhanded(sql, sessionId)} AND request_id = ${request}`

export const moveInbox = (
  sql: SqlClient.SqlClient,
  bus: Bus.Interface,
  where: Statement.Fragment,
  to: "delivering" | "delivered" | "failed" | "dropped",
  detail?: { readonly execution?: number; readonly reason?: string },
) =>
  bus.transaction(
    Effect.gen(function* () {
      const rows = yield* sql<{
        id: number
        status: string
        session: string
      }>`SELECT id, status, recipient_session_id AS session FROM inbox WHERE ${where} ORDER BY recipient_session_id, id`

      const moved = rows.filter((r) => r.status !== to)
      const at = yield* Clock.currentTimeMillis

      for (const r of moved) {
        if (to === "delivering") {
          yield* bus.publish(
            SessionEvent.InboxDeliveryStarted,
            {
              sessionId: r.session,
              messageId: r.id,
              ...(detail?.execution !== undefined && { executionId: detail.execution }),
            },
            { at },
          )
          continue
        }

        if (to === "delivered") {
          const execution = detail?.execution ?? (yield* openExecution(sql, r.session))

          if (execution === undefined)
            return yield* Effect.die(new Error(`inbox ${r.session} ${r.id} delivered without an execution`))
          yield* bus.publish(
            SessionEvent.InboxDelivered,
            { sessionId: r.session, messageId: r.id, recipientExecutionId: execution },
            { at },
          )
          continue
        }

        const reason = detail?.reason

        if (reason === undefined)
          return yield* Effect.die(new Error(`inbox ${r.session} ${r.id} ${to} without a reason`))
        yield* bus.publish(
          to === "failed" ? SessionEvent.InboxFailed : SessionEvent.InboxDropped,
          { sessionId: r.session, messageId: r.id, reason },
          { at },
        )
      }

      return moved.map((r): InboxKey => ({ session: r.session, id: r.id }))
    }),
  )

export const nextMessageId = (sql: SqlClient.SqlClient, sessionId: string) =>
  sql<{ id: number }>`SELECT coalesce(max(id), 0) + 1 AS id FROM inbox
    WHERE recipient_session_id = ${sessionId}`.pipe(Effect.map((rows) => rows[0]?.id ?? 1))

export type Said = string | ((messageId: number) => Effect.Effect<string>)

export const textOf = (sql: SqlClient.SqlClient, recipient: string, said: Said) =>
  Predicate.isString(said) ? Effect.succeed(said) : Effect.flatMap(nextMessageId(sql, recipient), said)

export const queueInbox = (
  sql: SqlClient.SqlClient,
  publish: Bus.Interface["publish"],
  row: {
    readonly recipient: string
    readonly sender: Actor
    readonly sourceEnvironmentId?: Environment.Id | undefined
    readonly runProjectId?: string | undefined
    readonly about?: string | undefined
    readonly text: string
    readonly request?: string | undefined
    readonly transfer?: string | undefined
    readonly senderExecution?: number | undefined
    readonly delivery?: Delivery | undefined
    readonly at?: number | undefined
  },
) =>
  Effect.gen(function* () {
    const messageId = yield* nextMessageId(sql, row.recipient)
    yield* publish(
      SessionEvent.InboxEnqueued,
      {
        sessionId: row.recipient,
        messageId,
        sender: row.sender,
        sourceEnvironmentId:
          row.sourceEnvironmentId ??
          (row.sender.type === "session" ? row.sender.environmentId : yield* pinnedOwner(sql)),
        ...(row.runProjectId !== undefined && { runProjectId: row.runProjectId }),
        text: row.text,
        ...(row.about !== undefined && { aboutSessionId: row.about }),
        ...(row.request !== undefined && { requestId: row.request }),
        ...(row.transfer !== undefined && { transferId: row.transfer }),
        ...(row.senderExecution !== undefined && { senderExecutionId: row.senderExecution }),
        delivery: row.delivery ?? "queue",
      },
      row.at === undefined ? undefined : { at: row.at },
    )

    return messageId
  })

export const linkTask = (
  sql: SqlClient.SqlClient,
  publish: Bus.Interface["publish"],
  sessionId: string,
  execution: number,
  at: number,
) =>
  Effect.gen(function* () {
    const [task] = yield* sql<{ id: number }>`SELECT i.id FROM inbox i
      JOIN session s ON s.id = i.recipient_session_id AND s.message_id = i.id
      WHERE i.recipient_session_id = ${sessionId} AND i.status = 'pending' AND i.recipient_execution_id IS NULL`

    if (task !== undefined)
      yield* publish(
        SessionEvent.InboxDeliveryStarted,
        { sessionId, messageId: task.id, executionId: execution },
        { at },
      )
  })

export const linkLate = (
  sql: SqlClient.SqlClient,
  publish: Bus.Interface["publish"],
  sessionId: string,
  execution: number,
  prompt: string,
  at: number,
) =>
  Effect.gen(function* () {
    const batch = yield* inboxWhere(
      sql,
      sql`m.recipient_session_id = ${sessionId} AND m.status = 'delivering' AND m.recipient_execution_id = (
        SELECT missed.id FROM execution missed JOIN execution e ON e.session_id = missed.session_id
          AND e.process_id = missed.process_id AND missed.id = e.id - 1
        WHERE e.session_id = ${sessionId} AND e.id = ${execution}
          AND (missed.outcome = 'not_started'
            OR (missed.outcome = 'failed' AND missed.started_at IS NULL AND missed.typed IS NULL)))`,
    )

    if (!holds(prompt, batch)) return

    for (const { id } of batch)
      yield* publish(SessionEvent.InboxDeliveryStarted, { sessionId, messageId: id, executionId: execution }, { at })
  })

export const queuedFrom = (sql: SqlClient.SqlClient, sender: Actor, request: string) =>
  Effect.gen(function* () {
    const actor = Match.value(sender).pipe(
      Match.when(
        { type: "session" },
        (session) =>
          sql`sender_type='session' AND sender_session_id=${session.sessionId} AND (source_environment_id=${session.environmentId} OR source_environment_id IS NULL)`,
      ),
      Match.when({ type: "plugin" }, (plugin) => sql`sender_type='plugin' AND sender_plugin=${plugin.plugin}`),
      Match.orElse(({ type }) => sql`sender_type IN ('user', 'vibest') AND sender_type=${type}`),
    )

    const [before] = yield* sql<{
      session: string
      id: number
      sourceEnvironmentId: string | null
    }>`SELECT recipient_session_id AS session,id,source_environment_id FROM inbox
      WHERE run_project_id IS NULL AND request_id=${request} AND ${actor}
      ORDER BY source_environment_id IS NULL DESC LIMIT 1`

    if (sender.type === "session" && before?.sourceEnvironmentId === null)
      return yield* new RequestConflict({ message: "The original send has an unresolved sender environment" })

    return before
  })

export type Answered = Pick<Attention.Info, "attentionId" | "summary">

const answer = (item: Answered, text: string) =>
  `Re: ${item.attentionId} "${item.summary.replace(/\s+/g, " ")}"\n${text}`

const ANSWER = 'Re: att_* "*'

const AUTOMATION_REQUEST = "aut:*"

const ANSWER_REQUEST = "att:*"

export const RESEND_REQUEST = "resend:"

export const withoutItemId = (text: string) => text.replace(/^Re: att_\w+ (?=")/, "Re: ")

export const typedByPerson = (sql: SqlClient.SqlClient) => sql`e.typed IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM inbox m WHERE m.recipient_session_id = e.session_id
    AND m.recipient_execution_id = e.id AND instr(e.typed, m.text) > 0)`

export type Talk = { readonly startedAt: number; readonly endedAt: number | null }

const limitGoesOnAt = (bus: Bus.Interface, sessionId: string, execution: number) =>
  Effect.map(bus.storedOf(sessionId, [SessionEvent.ExecutionFailed], { last: 1 }), ([failed]) =>
    failed !== undefined && failed.data.executionId === execution
      ? goesOnAt(failed.data.failure.resetAt, failed.created)
      : undefined,
  )

export const limitWait = (sql: SqlClient.SqlClient, bus: Bus.Interface, sessionId: string) =>
  Effect.gen(function* () {
    const [latest] = yield* sql<{
      id: number
      processId: number | null
      currentProcess: number
      outcome: string | null
      failureKind: string | null
    }>`SELECT e.id, e.process_id, p.id AS current_process, e.outcome, e.failure_kind
      FROM execution e
      JOIN session s ON s.id = e.session_id AND s.ended_at IS NULL
      JOIN process p ON p.session_id = s.id AND p.id = s.process_id
        AND p.placed_at IS NOT NULL AND p.ended_at IS NULL
      WHERE e.session_id = ${sessionId}
      ORDER BY e.id DESC LIMIT 1`

    if (
      latest === undefined ||
      latest.processId !== latest.currentProcess ||
      latest.outcome !== "failed" ||
      latest.failureKind !== "limit"
    )
      return undefined

    return yield* limitGoesOnAt(bus, sessionId, latest.id)
  })

export const writtenIds = (sql: SqlClient.SqlClient, recipient: string, ids: ReadonlyArray<number>) =>
  sql<{ id: number }>`SELECT m.id FROM inbox m WHERE m.recipient_session_id = ${recipient} AND ${sql.in("m.id", ids)}
    AND m.sender_type = 'user' AND m.request_id IS NOT NULL
    AND m.request_id NOT GLOB ${AUTOMATION_REQUEST} AND m.request_id NOT GLOB ${ANSWER_REQUEST}`.pipe(
    Effect.map((rows) => new Set(rows.map((row) => row.id))),
  )

export const lastTalk = (sql: SqlClient.SqlClient, sessionId: string, silentPrompts: ReadonlyArray<string>) =>
  sql<Talk>`SELECT e.allocated_at AS started_at, e.ended_at FROM execution e
    JOIN session s ON s.id = e.session_id AND s.parent_session_id IS NULL AND s.origin_environment_id IS NULL
      AND s.runtime != ${BOT_RUNTIME}
    JOIN process running ON running.session_id = s.id AND running.id = s.process_id
      AND running.placed_at IS NOT NULL AND running.ended_at IS NULL
    WHERE e.session_id = ${sessionId} AND (
      EXISTS (SELECT 1 FROM inbox m WHERE m.recipient_session_id = e.session_id AND m.recipient_execution_id = e.id
        AND m.sender_type = 'user' AND m.text NOT GLOB ${ANSWER} AND m.text != ${ROOT_FIRST_INPUT}
        AND (m.request_id IS NULL OR m.request_id NOT GLOB ${AUTOMATION_REQUEST}))
      OR (${typedByPerson(sql)} AND instr(e.typed, ${SPILLED}) = 0)
      OR (e.typed IS NULL AND e.started_at IS NOT NULL
        AND EXISTS (SELECT 1 FROM process p WHERE p.session_id = e.session_id AND p.id = e.process_id
          AND ${sql.in("p.harness", silentPrompts)})
        AND NOT EXISTS (SELECT 1 FROM inbox m WHERE m.recipient_session_id = e.session_id
          AND m.recipient_execution_id = e.id)))
    ORDER BY e.id DESC LIMIT 1`.pipe(Effect.map(([talk]) => talk))

export const repliesTo = (sql: SqlClient.SqlClient, sessionId: string, talk: Talk) => {
  const asked = (at: Statement.Fragment) =>
    sql`${at} BETWEEN ${talk.startedAt} AND min(m.enqueued_at, coalesce(${talk.endedAt}, m.enqueued_at))`

  return sql<{ id: number }>`SELECT m.id FROM inbox m
    WHERE m.recipient_session_id = ${sessionId} AND m.status = 'pending' AND m.sender_session_id != ${sessionId}
      AND (EXISTS (SELECT 1 FROM inbox a WHERE a.sender_session_id = ${sessionId}
          AND a.recipient_session_id = m.sender_session_id AND ${asked(sql`a.enqueued_at`)})
        OR EXISTS (SELECT 1 FROM outbox o WHERE o.session_id = ${sessionId}
          AND o.recipient_session_id = m.sender_session_id AND ${asked(sql`o.created_at`)}))`.pipe(
    Effect.map((rows) => new Set(rows.map(({ id }) => id))),
  )
}

export const linkedDuring = (bus: Bus.Interface, sessionId: string, talk: Talk) =>
  Effect.map(
    bus.storedOf(sessionId, [SessionEvent.Linked]),
    (links) =>
      new Set(
        links
          .filter(({ created }) => created >= talk.startedAt && created <= (talk.endedAt ?? created))
          .map(({ data }) => sendingSession({ type: "session", ...data.to })),
      ),
  )

export const queueSend = (
  sql: SqlClient.SqlClient,
  publish: Bus.Interface["publish"],
  recipient: string,
  sender: Actor,
  text: string,
  request?: string,
  delivery?: Delivery,
  answers?: Answered,
) =>
  Effect.gen(function* () {
    const local = yield* pinnedOwner(sql)
    const session = localSessionOf(sender, local)

    const id = yield* queueInbox(sql, publish, {
      senderExecution: session === undefined ? undefined : yield* openExecution(sql, session),
      recipient,
      sender: session === undefined ? sender : yield* sessionActorOf(sql, session, local),
      text: envelopeOf(sender, answers === undefined ? text : answer(answers, text), local),
      request: request ?? (answers && `att:${answers.attentionId}`),
      delivery,
    })

    if (answers !== undefined)
      yield* resolveOpenAttention(sql, publish, sql`id = ${answers.attentionId}`, "replied", sender)

    if (sender.type === "user") yield* markSeen(sql, publish, recipient)

    return (yield* inboxIn(sql, recipient, [id]))[0]!
  })

const noticeTo = (sql: SqlClient.SqlClient, publish: Bus.Interface["publish"], recipient: string, content: string) =>
  Effect.gen(function* () {
    if (!(yield* isLiveSession(sql, recipient))) return false
    yield* queueInbox(sql, publish, {
      recipient,
      sender: { type: "vibest" },
      text: noticeEnvelope(content),
    })

    return true
  })

export const dismissAttention = (
  sql: SqlClient.SqlClient,
  publish: Bus.Interface["publish"],
  where: Statement.Fragment,
  actor: Actor,
) =>
  Effect.gen(function* () {
    const ended = yield* resolveOpenAttention(sql, publish, where, "dismissed", actor)

    const own = localSessionOf(actor, yield* pinnedOwner(sql))
    const by = actor.type === "session" ? `Session ${actor.sessionId}` : "The user"

    for (const item of ended)
      if (item.sessionId !== null && item.sessionId !== own)
        yield* noticeTo(
          sql,
          publish,
          item.sessionId,
          `${by} dismissed your attention item ${item.id} ("${item.summary}") without an answer.`,
        )

    return ended
  })

export const insertInboxRow = (
  sql: SqlClient.SqlClient,
  publish: Bus.Interface["publish"],
  random: SecureRandom.SecureRandom["Service"],
  row: NewInboxRow,
  at?: number,
) =>
  Effect.gen(function* () {
    if ((yield* newestStep(sql, row.sessionId)) !== undefined) return undefined

    const heir = yield* nearestAlive(sql, row.sessionId)

    if (heir === undefined) {
      yield* openOrphanAttention(sql, publish, random, row.sessionId, row.text)

      return undefined
    }

    if ("remote" in heir) {
      yield* queueForRemote(sql, publish, random, heir.remote, heir.session, {
        sessionId: row.sessionId,
        text: row.text,
        type: "notice",
        ...(at !== undefined && { at }),
      })

      return undefined
    }

    const id = yield* queueInbox(sql, publish, {
      recipient: heir.local,
      sender: { type: "vibest" },
      about: row.sessionId,
      text: noticeEnvelope(row.text),
      at,
    })

    return (yield* inboxIn(sql, heir.local, [id]))[0]
  })

export type Sent = { readonly id: number; readonly text: string; readonly sender?: InboxRow["sender"] }

export const tellSenders = (
  sql: SqlClient.SqlClient,
  publish: Bus.Interface["publish"],
  random: SecureRandom.SecureRandom["Service"],
  recipient: string,
  sent: ReadonlyArray<Sent>,
  what: string,
) =>
  Effect.gen(function* () {
    const local = yield* pinnedOwner(sql)
    const tasks = yield* taskMessages(sql, recipient)
    const others = sent.filter((row) => !tasks.has(row.id))

    for (const group of Map.groupBy(others, (row) => sendingSession(row.sender)).values()) {
      const sender = group[0]?.sender
      const own = sender && localSessionOf(sender, local)
      const text = `${what}\n\n${group.map((row) => row.text).join("\n\n")}`

      const told =
        own !== undefined
          ? yield* noticeTo(sql, publish, own, text)
          : sender?.type === "session" &&
            (yield* queueForRemote(sql, publish, random, sender.environmentId, sender.sessionId, {
              sessionId: recipient,
              text,
              type: "notice",
            }))

      if (!told) yield* insertInboxRow(sql, publish, random, { sessionId: own ?? recipient, text })
    }
  })

export const claimedIds = (
  sql: SqlClient.SqlClient,
  sessionId: string,
  ids?: ReadonlyArray<number>,
  execution?: number,
) =>
  sql<{ id: number }>`SELECT id FROM inbox
    WHERE recipient_session_id = ${sessionId} AND status = 'delivering' AND recipient_execution_id IS ${execution ?? null}
      AND EXISTS (SELECT 1 FROM session s WHERE s.id = recipient_session_id AND s.ended_at IS NULL)${
        ids === undefined ? sql`` : sql` AND ${sql.in("id", ids)}`
      } ORDER BY id`.pipe(Effect.map((rows) => rows.map((r) => r.id)))

const acceptable = (sql: SqlClient.SqlClient, sessionId: string) =>
  sql`(status = 'pending' OR (status = 'delivering' AND recipient_execution_id IS NULL))
    AND id IS NOT (SELECT message_id FROM session WHERE id = ${sessionId})`

export const acceptableIds = (sql: SqlClient.SqlClient, sessionId: string, ids: ReadonlyArray<number>) =>
  ids.length === 0
    ? Effect.succeed<ReadonlyArray<number>>([])
    : sql<{ id: number }>`SELECT id FROM inbox
        WHERE recipient_session_id = ${sessionId} AND ${sql.in("id", ids)} AND ${acceptable(sql, sessionId)}
          AND EXISTS (SELECT 1 FROM session s WHERE s.id = recipient_session_id AND s.ended_at IS NULL)
        ORDER BY id`.pipe(Effect.map((rows) => rows.map((r) => r.id)))

export const confirmBatch = (
  sql: SqlClient.SqlClient,
  bus: Bus.Interface,
  sessionId: string,
  execution: number,
  ids: ReadonlyArray<number>,
) =>
  ids.length === 0
    ? Effect.void
    : moveInbox(
        sql,
        bus,
        sql`recipient_session_id = ${sessionId} AND ${sql.in("id", ids)} AND ${acceptable(sql, sessionId)}`,
        "delivered",
        { execution },
      )

const EXECUTION_ENDED = {
  failed: "failed",
  interrupted: "was interrupted",
  lost: "was lost",
} satisfies Record<Exclude<ExecutionOutcome, "completed" | "not_started">, string>

export const settleExecution = (
  sql: SqlClient.SqlClient,
  bus: Bus.Interface,
  random: SecureRandom.SecureRandom["Service"],
  sessionId: string,
  execution: number,
  writing: boolean,
  archiver?: Actor,
) =>
  Effect.gen(function* () {
    const [ended] = yield* sql<{
      outcome: ExecutionOutcome | null
      failureKind: string | null
      taken: number
    }>`SELECT outcome, failure_kind,
        (started_at IS NOT NULL OR typed IS NOT NULL) AS taken
      FROM execution WHERE session_id = ${sessionId} AND id = ${execution}`

    if (ended?.outcome == null) return

    if (ended.outcome === "completed") {
      if (writing) return

      return yield* moveInbox(
        sql,
        bus,
        sql`recipient_session_id = ${sessionId} AND status = 'delivering' AND recipient_execution_id = ${execution}`,
        "delivered",
        { execution },
      )
    }

    if (ended.outcome === "not_started" || ended.taken !== 1) return

    const taken = yield* inboxWhere(
      sql,
      sql`m.recipient_session_id = ${sessionId} AND m.status = 'delivering' AND m.recipient_execution_id = ${execution}
        AND m.id IS NOT (SELECT message_id FROM session WHERE id = ${sessionId})`,
    )

    if (taken.length === 0) return

    yield* moveInbox(
      sql,
      bus,
      sql`recipient_session_id = ${sessionId} AND ${sql.in(
        "id",
        taken.map((r) => r.id),
      )}`,
      "delivered",
      { execution },
    )

    if (
      ended.outcome === "failed" &&
      ended.failureKind === "limit" &&
      (yield* limitGoesOnAt(bus, sessionId, execution)) !== undefined
    )
      return

    const [row] = yield* sql<{ id: string; title: string }>`SELECT id, title FROM session WHERE id = ${sessionId}`
    const label = row === undefined ? sessionId : sessionLabel(row)
    const knows = sendingSession(archiver)

    yield* tellSenders(
      sql,
      bus.publish,
      random,
      sessionId,
      taken.filter(({ sender }) => knows === undefined || sendingSession(sender) !== knows),
      `A message to ${label} was delivered, but the execution it went into ${EXECUTION_ENDED[ended.outcome]} before replying:`,
    )
  }).pipe(Effect.catchTag("SchemaError", Effect.die))

export const confirmTask = (sql: SqlClient.SqlClient, bus: Bus.Interface, sessionId: string, execution: number) =>
  moveInbox(
    sql,
    bus,
    sql`recipient_session_id = ${sessionId} AND status = 'delivering' AND recipient_execution_id = ${execution}
      AND (id = (SELECT message_id FROM session WHERE id = ${sessionId})
        OR id IN (SELECT m.id FROM inbox m WHERE m.recipient_session_id = ${sessionId} AND ${handoffNotice(sql)}))`,
    "delivered",
    { execution },
  )

export const dropUnsent = (sql: SqlClient.SqlClient, bus: Bus.Interface, sessionId: string, reason: string) =>
  moveInbox(
    sql,
    bus,
    sql`recipient_session_id = ${sessionId} AND status IN ('pending', 'delivering')
      AND id = (SELECT message_id FROM session WHERE id = ${sessionId})`,
    "dropped",
    { reason },
  )

export const waitingOn = (sql: SqlClient.SqlClient, id: string) =>
  sql<{ id: number }>`SELECT id FROM inbox
    WHERE (recipient_session_id = ${id} OR (sender_session_id = ${id} AND source_environment_id=(SELECT value FROM kv WHERE key='environment_id')) OR about_session_id = ${id})
      AND status = 'pending'
    LIMIT 1`.pipe(Effect.map((rows) => rows.length > 0))
