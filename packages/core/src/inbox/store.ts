import { type Actor } from "@vibest/schema/event"
import { type Delivery, type InboxRow, type InboxStatus, Session } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Duration, Effect, Layer } from "effect"
import { SecureRandom } from "effect/crypto"

import { Bus, InboxDue } from "../bus.ts"
import { Config } from "../config.ts"
import { Database } from "../database/database.ts"
import { type NewInboxRow, pinnedOwner, sameEnvironment, sendingSession } from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { Harnesses } from "../harness/registry.ts"
import * as Reactor from "../reactor.ts"
import { counted, fromUser, nextBatch, type Pending } from "../runtime/batch.ts"
import { commandIn, HarnessStates } from "../session/harness-state.ts"
import { fromOldProcess, isLiveSession, openExecution, wasTaken } from "../session/sql.ts"
import {
  type Answered,
  claimedIds,
  settleExecution,
  dropUnsent,
  findSend,
  inboxIn,
  inboxWhere,
  insertInboxRow,
  lastTalk,
  limitWait,
  linkedDuring,
  linkTask,
  moveInbox,
  pendingBefore,
  queuedFrom,
  queueSend,
  repliesTo,
  writtenIds,
  type Said,
  sendOrder,
  sendWhere,
  type Sent,
  tellSenders,
  textOf,
  undelivered,
  undeliveredTo,
  unhandedRequestWhere,
  unhandedTaskWhere,
  untakenTask,
  waitingOn,
} from "./sql.ts"

export * as InboxStore from "./store.ts"

const QUIET = Duration.minutes(5)

const AFTER_GO_ON = Duration.seconds(5)

export const make = Effect.gen(function* () {
  const { sql } = yield* Database.Service
  const config = yield* Config.Service
  const random = yield* SecureRandom.SecureRandom
  const local = yield* pinnedOwner(sql)
  const bus = yield* Bus.Service
  const harnessStates = yield* HarnessStates.Service
  const harnesses = yield* Harnesses.Service
  const timers = yield* Reactor.makeTimers()
  const { publish, transaction: tx } = bus
  const now = Clock.currentTimeMillis

  const sendOnce = Effect.fn("InboxStore.sendOnce")(
    (
      recipient: string,
      text: Said,
      sender: Actor = { type: "user" },
      request?: string,
      delivery?: Delivery,
      answers?: Answered,
    ) =>
      tx(
        Effect.gen(function* () {
          const before = request === undefined ? undefined : yield* queuedFrom(sql, sender, request)

          if (before !== undefined) return { row: (yield* inboxIn(sql, before.session, [before.id]))[0], queued: false }

          if (!(yield* isLiveSession(sql, recipient))) return undefined
          const said = yield* textOf(sql, recipient, text)

          return {
            row: yield* queueSend(sql, publish, recipient, sender, said, request, delivery, answers),
            queued: true,
          }
        }),
      ).pipe(Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die })),
  )

  const waitingFor = (sessionId: string) =>
    Effect.map(findSend(sql, sessionId, "pending"), (rows) => {
      const facts = harnessStates.of(sessionId)

      return rows.map((row) => ({ ...row, command: commandIn(facts, row) }))
    })

  const holding = Effect.fnUntraced(function* (
    sessionId: string,
    pending: ReadonlyArray<Pending & { readonly enqueuedAt: number }>,
  ) {
    if (pending.length === 0) return pending

    const until = yield* limitWait(sql, bus, sessionId)

    if (until !== undefined) {
      const left = until - (yield* now)

      if (left > 0) {
        const held = (row: Pending) => !row.handoff && !(fromUser(row) && row.delivery === "steer")

        if (pending.some(held))
          yield* timers.arm(
            sessionId,
            Duration.millis(left + Duration.toMillis(AFTER_GO_ON)),
            publish(InboxDue, { sessionId: Session.Id.make(sessionId) }),
          )

        return pending.map((row) => (held(row) ? { ...row, held: true } : row))
      }

      yield* timers.cancel(sessionId)
    }

    if (!pending.some(counted)) return pending

    const silentPrompts = harnesses.all
      .filter(({ delivery, promptStartsTurn }) => delivery === "typed" && promptStartsTurn === true)
      .map(({ id }) => id)

    const talk = yield* lastTalk(sql, sessionId, silentPrompts)

    if (talk === undefined) return pending
    const replies = yield* repliesTo(sql, sessionId, talk)
    const away = pending.filter(({ sender }) => sender.type === "session" && !sameEnvironment(sender, local))

    if (away.length > 0) {
      const linked = yield* linkedDuring(bus, sessionId, talk)

      for (const { id, sender } of away) if (linked.has(sendingSession(sender))) replies.add(id)
    }

    const waits = (row: Pending) => counted(row) && !replies.has(row.id)
    const oldest = pending.find(waits)

    if (oldest === undefined) return pending
    const since = Math.min(oldest.enqueuedAt, talk.endedAt ?? oldest.enqueuedAt)
    const left = since + Duration.toMillis(QUIET) - (yield* now)

    if (left <= 0) return pending
    yield* timers.arm(sessionId, Duration.millis(left), publish(InboxDue, { sessionId: Session.Id.make(sessionId) }))

    return pending.map((row) => ({ ...row, held: waits(row) }))
  })

  const steerable = (sessionId: string, execution: number | undefined) =>
    Effect.gen(function* () {
      if (execution === undefined || !(yield* wasTaken(sql, sessionId, execution))) return undefined
      const steers = (yield* waitingFor(sessionId)).filter((r) => r.delivery === "steer" && r.command === undefined)

      return steers.length === 0 ? undefined : steers
    })

  const takeable = (sessionId: string, process: number | undefined, mode: "turn" | "idle" | "wake") =>
    Effect.gen(function* () {
      if (!(yield* isLiveSession(sql, sessionId)) || (yield* fromOldProcess(sql, sessionId, process))) return undefined

      if (mode !== "wake") {
        const execution = yield* openExecution(sql, sessionId)

        if (mode === "turn") return yield* steerable(sessionId, execution)

        if (execution !== undefined || (yield* claimedIds(sql, sessionId)).length > 0) return undefined
      }

      const waiting = (yield* waitingFor(sessionId)).filter((r) => mode !== "wake" || r.command === undefined)
      const pending = yield* holding(sessionId, waiting)

      return pending.some((row) => row.held !== true) ? pending : undefined
    })

  const take = (sessionId: string, rows: ReadonlyArray<{ readonly id: number }>) =>
    moveInbox(
      sql,
      bus,
      sql`recipient_session_id = ${sessionId} AND ${sql.in(
        "id",
        rows.map((r) => r.id),
      )}`,
      "delivering",
    )

  return {
    insertInbox: Effect.fn("InboxStore.insertInbox")((row: NewInboxRow, at?: number) =>
      tx(insertInboxRow(sql, publish, random, row, at)).pipe(Effect.orDie),
    ),

    sendOnce,

    tellSenders: Effect.fn("InboxStore.tellSenders")((recipient: string, sent: ReadonlyArray<Sent>, what: string) =>
      tx(tellSenders(sql, publish, random, recipient, sent, what)).pipe(Effect.orDie),
    ),

    sentIn: Effect.fn("InboxStore.sentIn")((sessionId: string, execution: number) =>
      sql<{ sent: number }>`SELECT
          (SELECT count(*) FROM inbox m
            WHERE m.sender_type = 'session' AND m.source_environment_id = ${local}
              AND m.sender_session_id = ${sessionId} AND m.sender_execution_id = ${execution}
              AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = m.recipient_session_id AND s.message_id = m.id))
          + (SELECT count(*) FROM outbox
            WHERE session_id = ${sessionId} AND type = 'send' AND execution_id = ${execution}) AS sent`.pipe(
        Effect.map((rows) => rows[0]?.sent ?? 0),
        Effect.orDie,
      ),
    ),

    writtenIds: Effect.fn("InboxStore.writtenIds")((recipient: string, ids: ReadonlyArray<number>) =>
      writtenIds(sql, recipient, ids).pipe(Effect.orDie),
    ),
    queuedFrom: Effect.fn("InboxStore.queuedFrom")((sender: Actor, request: string) =>
      queuedFrom(sql, sender, request).pipe(
        Effect.map((row) => row !== undefined),
        Effect.catchTag("SqlError", Effect.die),
      ),
    ),

    maySend: Effect.fn("InboxStore.maySend")((sender: string, recipient: string, environmentId = local) =>
      sql`SELECT 1 FROM session_edge WHERE from_environment_id=${local} AND from_session_id=${sender}
        AND to_environment_id=${environmentId} AND to_session_id=${recipient}`.pipe(
        Effect.map((rows) => rows.length > 0),
        Effect.orDie,
      ),
    ),

    linkTask: Effect.fn("InboxStore.linkTask")((id: string) =>
      tx(
        Effect.gen(function* () {
          const execution = yield* openExecution(sql, id)

          if (execution !== undefined) yield* linkTask(sql, publish, id, execution, yield* now)
        }),
      ).pipe(Effect.orDie),
    ),

    untakenTask: Effect.fn("InboxStore.untakenTask")((id: string) => untakenTask(sql, id).pipe(Effect.orDie)),

    waitingOn: Effect.fn("InboxStore.waitingOn")((id: string) => waitingOn(sql, id).pipe(Effect.orDie)),

    hasQueued: Effect.fn("InboxStore.hasQueued")((id: string) =>
      sql<{
        id: number
      }>`SELECT id FROM inbox WHERE recipient_session_id = ${id} AND status = 'pending' LIMIT 1`.pipe(
        Effect.map((rows) => rows.length > 0),
        Effect.orDie,
      ),
    ),

    nextPending: Effect.fn("InboxStore.nextPending")(function* (
      sessionId: string,
      only: (row: InboxRow) => boolean = () => true,
    ) {
      const { maxMessagesPerTurn } = yield* config.current

      const pending = yield* findSend(sql, sessionId, "pending").pipe(
        Effect.flatMap((rows) => holding(sessionId, rows)),
        Effect.orDie,
      )

      return nextBatch(pending.filter(only), maxMessagesPerTurn)
    }),

    pendingInbox: Effect.fn("InboxStore.pendingInbox")((sessionId: string) =>
      findSend(sql, sessionId, "pending").pipe(Effect.orDie),
    ),

    hasPendingSend: Effect.fn("InboxStore.hasPendingSend")((sessionId: string, ids?: ReadonlyArray<number>) =>
      ids !== undefined && ids.length === 0
        ? Effect.succeed(false)
        : sql<{ id: number }>`SELECT m.id FROM inbox m
            WHERE ${sendWhere(sql, sessionId, "pending")} ${ids === undefined ? sql`` : sql`AND ${sql.in("m.id", ids)}`}
            LIMIT 1`.pipe(
            Effect.map((rows) => rows.length > 0),
            Effect.orDie,
          ),
    ),

    undelivered: Effect.fn("InboxStore.undelivered")((sessionId: string, id: number) =>
      undelivered(sql, sessionId).pipe(
        Effect.map((rows) => rows.find((row) => row.id === id)),
        Effect.orDie,
      ),
    ),

    changeDelivery: Effect.fn("InboxStore.changeDelivery")((sessionId: string, messageId: number, delivery: Delivery) =>
      tx(
        Effect.gen(function* () {
          const row = (yield* findSend(sql, sessionId, "pending")).find(({ id }) => id === messageId)

          if (row === undefined) return false

          if (row.delivery !== delivery)
            yield* publish(SessionEvent.InboxDeliveryChanged, { sessionId, messageId, delivery }, { at: yield* now })

          return true
        }),
      ).pipe(Effect.orDie),
    ),

    pendingBefore: Effect.fn("InboxStore.pendingBefore")((sessionId: string, at: number) =>
      pendingBefore(sql, sessionId, at).pipe(Effect.orDie),
    ),

    claim: Effect.fn("InboxStore.claim")((sessionId: string, ids: ReadonlyArray<number>, execution?: number) =>
      Effect.gen(function* () {
        if (ids.length === 0) return []

        const claimed = yield* moveInbox(
          sql,
          bus,
          sql`recipient_session_id = ${sessionId} AND ${sql.in("id", ids)} AND status = 'pending'`,
          "delivering",
          execution === undefined ? undefined : { execution },
        )

        return claimed.map((k) => k.id)
      }).pipe(Effect.orDie),
    ),

    settleEnded: Effect.fn("InboxStore.settleEnded")((sessionId: string, execution: number) =>
      tx(settleExecution(sql, bus, random, sessionId, execution, false)).pipe(Effect.orDie),
    ),

    dropUnsent: Effect.fn("InboxStore.dropUnsent")((sessionId: string, reason: string) =>
      dropUnsent(sql, bus, sessionId, reason).pipe(Effect.asVoid, Effect.orDie),
    ),

    dropQueued: Effect.fn("InboxStore.dropQueued")((sessionId: string, reason: string) =>
      moveInbox(
        sql,
        bus,
        sql`recipient_session_id = ${sessionId} AND (status = 'pending'
          OR (status = 'delivering' AND id = (SELECT message_id FROM session WHERE id = ${sessionId})))`,
        "dropped",
        { reason },
      ).pipe(Effect.asVoid, Effect.orDie),
    ),

    dropUnhandedTask: Effect.fn("InboxStore.dropUnhandedTask")((sessionId: string, reason: string) =>
      moveInbox(sql, bus, unhandedTaskWhere(sql, sessionId), "dropped", { reason }).pipe(Effect.asVoid, Effect.orDie),
    ),

    dropUnhandedRequest: Effect.fn("InboxStore.dropUnhandedRequest")(
      (sessionId: string, request: string, reason: string) =>
        moveInbox(sql, bus, unhandedRequestWhere(sql, sessionId, request), "dropped", { reason }).pipe(
          Effect.asVoid,
          Effect.orDie,
        ),
    ),

    unhandedTask: Effect.fn("InboxStore.unhandedTask")((sessionId: string) =>
      inboxWhere(sql, unhandedTaskWhere(sql, sessionId)).pipe(Effect.orDie),
    ),

    claimed: Effect.fn("InboxStore.claimed")((sessionId: string, ids?: ReadonlyArray<number>) =>
      claimedIds(sql, sessionId, ids).pipe(Effect.orDie),
    ),

    handedTo: Effect.fn("InboxStore.handedTo")((sessionId: string, process: number) =>
      inboxWhere(
        sql,
        sql`m.recipient_session_id = ${sessionId} AND m.status = 'delivering'
          AND m.id IS NOT (SELECT message_id FROM session WHERE id = ${sessionId})
          AND m.recipient_execution_id IN (SELECT id FROM execution
            WHERE session_id = ${sessionId} AND process_id = ${process})`,
      ).pipe(Effect.orDie),
    ),

    handedIn: Effect.fn("InboxStore.handedIn")((sessionId: string, execution: number) =>
      inboxWhere(
        sql,
        sql`m.recipient_session_id = ${sessionId} AND m.recipient_execution_id = ${execution}`,
        sendOrder(sql),
      ).pipe(Effect.orDie),
    ),

    deliveredExecutions: Effect.fn("InboxStore.deliveredExecutions")((sessionId: string, ids: ReadonlyArray<number>) =>
      ids.length === 0
        ? Effect.succeed(new Map<number, number>())
        : sql<{ readonly id: number; readonly executionId: number }>`SELECT id, recipient_execution_id AS execution_id
              FROM inbox WHERE recipient_session_id = ${sessionId} AND ${sql.in("id", ids)}
                AND recipient_execution_id IS NOT NULL`.pipe(
            Effect.map((rows) => new Map(rows.map((row) => [row.id, row.executionId]))),
            Effect.orDie,
          ),
    ),

    undeliveredTo: Effect.fn("InboxStore.undeliveredTo")((sessionId: string) =>
      undeliveredTo(sql, bus, sessionId).pipe(Effect.orDie),
    ),

    claimants: sql<{ session: string }>`SELECT DISTINCT recipient_session_id AS session FROM inbox
      WHERE status = 'delivering' AND recipient_execution_id IS NULL`.pipe(
      Effect.map((rows) => rows.map((r) => Session.Id.make(r.session))),
      Effect.orDie,
    ),

    inboxReady: Effect.fn("InboxStore.inboxReady")((sessionId: string, process: number | undefined, turn = false) =>
      takeable(sessionId, process, turn ? "turn" : "idle").pipe(
        Effect.map((batch) => batch !== undefined),
        Effect.orDie,
      ),
    ),

    takeInbox: Effect.fn("InboxStore.takeInbox")(function* (
      sessionId: string,
      process: number | undefined,
      mode: "idle" | "turn" | "wake" = "idle",
    ) {
      const limit = mode === "turn" ? undefined : (yield* config.current).maxMessagesPerTurn

      return yield* tx(
        Effect.gen(function* () {
          const pending = yield* takeable(sessionId, process, mode)

          if (pending === undefined) return undefined
          const batch = limit === undefined ? { rows: pending, remaining: 0 } : nextBatch(pending, limit)
          yield* take(sessionId, batch.rows)

          return batch
        }),
      ).pipe(Effect.orDie)
    }),

    returnClaimed: Effect.fn("InboxStore.returnClaimed")(
      (sessionId: string, ids: ReadonlyArray<number>, execution?: number) =>
        tx(
          Effect.gen(function* () {
            const claimed = yield* claimedIds(sql, sessionId, ids, execution)
            const at = yield* now

            for (const messageId of claimed)
              yield* publish(SessionEvent.InboxDeliveryReturned, { sessionId, messageId }, { at })

            return claimed
          }),
        ).pipe(Effect.orDie),
    ),

    setInboxStatus: Effect.fn("InboxStore.setInboxStatus")(
      (
        sessionId: string,
        ids: ReadonlyArray<number>,
        status: "delivering" | "delivered" | "failed" | "dropped",
        from?: InboxStatus,
        into?: number,
        reason?: string,
      ) =>
        Effect.gen(function* () {
          if (ids.length === 0) return []

          const moved = yield* moveInbox(
            sql,
            bus,
            sql`recipient_session_id = ${sessionId} AND ${sql.in("id", ids)}${from ? sql` AND status = ${from}` : sql``}`,
            status,
            { ...(into !== undefined && { execution: into }), ...(reason !== undefined && { reason }) },
          )

          return moved.length === 0
            ? []
            : yield* inboxIn(
                sql,
                sessionId,
                moved.map((k) => k.id),
              )
        }).pipe(Effect.orDie),
    ),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/InboxStore") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Database.node,
    Config.node,
    Bus.node,
    HarnessStates.node,
    Harnesses.node,
    Reactor.Projectors.node,
    PlatformNode.secureRandom,
  ],
})
