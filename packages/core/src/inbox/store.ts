import { type Sender } from "@vibest/schema/event"
import { type InboxStatus } from "@vibest/schema/session"
import { SessionEvent, type Handback } from "@vibest/schema/session-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, Layer } from "effect"

import { Bus } from "../bus.ts"
import { Database } from "../database/database.ts"
import { type NewInboxRow } from "../database/rows.ts"
import { Projectors } from "../reactor.ts"
import { nextBatch } from "../runtime/batch.ts"
import {
  allocateExecution,
  nextExecutionId,
  fromOldProcess,
  isLiveSession,
  observable,
  openExecution,
  startedAt,
} from "../session/sql.ts"
import {
  confirm,
  confirmBatch,
  confirmTask,
  dropUnsent,
  findSend,
  HANDOFF_REQUEST,
  inboxIn,
  inboxWhere,
  insertInboxRow,
  linkTask,
  moveInbox,
  queueInbox,
  queuedFrom,
  queueSend,
  tellSender,
  untakenTask,
  waitingOn,
} from "./sql.ts"

export * as InboxStore from "./store.ts"

type Input = { readonly key: string; readonly content: string }

const baseKey = (key: string) => key.split("/")[0]!

export const transferKey = (
  own: string,
  session: string,
  row: { readonly id: number; readonly transferId: string | null },
) => (row.transferId === null ? `${own}:${session}:${row.id}` : baseKey(row.transferId))

export const make = Effect.gen(function* () {
  const { sql } = yield* Database.Service
  const bus = yield* Bus.Service
  const { publish, transaction: tx } = bus
  const now = Clock.currentTimeMillis

  const sendOnce = Effect.fn("InboxStore.sendOnce")(
    (recipient: string, message: string, sender: Sender = { type: "user" }, request?: string) =>
      tx(
        Effect.gen(function* () {
          const before = request === undefined ? undefined : yield* queuedFrom(sql, sender, request)

          if (before !== undefined) return { row: (yield* inboxIn(sql, before.session, [before.id]))[0], queued: false }

          if (!(yield* isLiveSession(sql, recipient))) return undefined

          return { row: yield* queueSend(sql, publish, recipient, sender, message, request), queued: true }
        }),
      ).pipe(Effect.orDie),
  )

  return {
    handOver: Effect.fn("InboxStore.handOver")((id: string, ids: ReadonlyArray<number>, reason: string) =>
      ids.length === 0
        ? Effect.void
        : moveInbox(
            sql,
            bus,
            sql`recipient_session_id = ${id} AND status = 'pending' AND ${sql.in("id", ids)}`,
            "dropped",
            {
              reason,
            },
          ).pipe(Effect.asVoid, Effect.orDie),
    ),

    receiveInputs: Effect.fn("InboxStore.receiveInputs")((id: string, own: string, inputs: ReadonlyArray<Input>) =>
      tx(
        Effect.forEach(
          inputs,
          (input) =>
            Effect.gen(function* () {
              const key = baseKey(input.key)
              const ownRow = key.startsWith(`${own}:${id}:`) ? Number(key.slice(own.length + id.length + 2)) : -1

              const rows = yield* sql<{
                status: string
                transferId: string | null
              }>`SELECT status, transfer_id FROM inbox
                  WHERE transfer_id = ${key} OR substr(transfer_id, 1, ${key.length + 1}) = ${`${key}/`}
                    OR (recipient_session_id = ${id} AND id = ${ownRow})`

              if (rows.some((row) => row.status !== "failed" && row.status !== "dropped")) return
              const claimed = rows.filter((row) => row.transferId !== null).length

              yield* queueInbox(sql, publish, {
                recipient: id,
                sender: { type: "vibest" },
                content: input.content,
                transfer: claimed === 0 ? key : `${key}/${claimed}`,
              })
            }),
          { discard: true },
        ),
      ).pipe(Effect.orDie),
    ),

    handBack: Effect.fn("InboxStore.handBack")(
      (id: string, own: string, acked: ReadonlyArray<string>, reason: string) =>
        tx(
          Effect.gen(function* () {
            const pending = yield* sql<{
              id: number
              transferId: string | null
              content: string
            }>`SELECT id, transfer_id,
              content FROM inbox WHERE recipient_session_id = ${id} AND status = 'pending'
                AND coalesce(request_id, '') NOT LIKE ${`${HANDOFF_REQUEST}%`} ORDER BY id`

            const taken = new Set(acked)
            const done = pending.filter((row) => taken.has(transferKey(own, id, row)))
            const rows = pending.filter((row) => !taken.has(transferKey(own, id, row)))

            if (done.length > 0)
              yield* moveInbox(
                sql,
                bus,
                sql`recipient_session_id = ${id} AND ${sql.in(
                  "id",
                  done.map((row) => row.id),
                )}`,
                "dropped",
                { reason },
              )

            const executions = yield* sql<{
              bookedAt: number
              endedAt: number
              outcome: Handback["executions"][number]["outcome"]
              failure: string | null
              reply: string | null
            }>`SELECT booked_at, ended_at, outcome, failure, reply FROM execution
              WHERE session_id = ${id} AND outcome IS NOT NULL AND ended_at IS NOT NULL ORDER BY id`

            return {
              executions: executions.map(({ failure, reply, ...rest }) => ({
                ...rest,
                ...(failure !== null && { failure }),
                ...(reply !== null && { reply }),
              })),
              inputs: rows.map((row) => ({ key: transferKey(own, id, row), content: row.content })),
            } satisfies Handback
          }),
        ).pipe(Effect.orDie),
    ),

    carry: Effect.fn("InboxStore.carry")((id: string, executions: Handback["executions"]) =>
      tx(
        Effect.forEach(
          executions,
          (execution) =>
            Effect.gen(function* () {
              const known = yield* sql`SELECT 1 FROM execution WHERE session_id = ${id} AND process_id IS NULL
                  AND booked_at = ${execution.bookedAt} AND ended_at = ${execution.endedAt}
                  AND outcome = ${execution.outcome}`

              if (known.length > 0) return
              const { endedAt, ...rest } = execution

              yield* publish(
                SessionEvent.ExecutionCarried,
                { sessionId: id, executionId: yield* nextExecutionId(sql, id), ...rest },
                { at: endedAt },
              )
            }),
          { discard: true },
        ),
      ).pipe(Effect.orDie),
    ),

    insertInbox: Effect.fn("InboxStore.insertInbox")((row: NewInboxRow) =>
      tx(insertInboxRow(sql, publish, row)).pipe(Effect.orDie),
    ),

    sendOnce,

    insertSend: Effect.fn("InboxStore.insertSend")(
      (recipient: string, message: string, sender: Sender = { type: "user" }, request?: string) =>
        sendOnce(recipient, message, sender, request).pipe(Effect.map((sent) => sent?.row)),
    ),

    insertNoticeTo: Effect.fn("InboxStore.insertNoticeTo")((recipient: string, message: string) =>
      tx(tellSender(sql, publish, recipient, message)).pipe(Effect.orDie),
    ),

    sentIn: Effect.fn("InboxStore.sentIn")((sessionId: string, execution: number) =>
      sql<{ sent: number }>`SELECT
          (SELECT count(*) FROM inbox m
            WHERE m.sender_type = 'agent' AND m.sender_machine IS NULL
              AND m.sender_session_id = ${sessionId} AND m.sender_execution_id = ${execution}
              AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = m.recipient_session_id AND s.message_id = m.id))
          + (SELECT count(*) FROM outbox
            WHERE session_id = ${sessionId} AND kind = 'send' AND execution_id = ${execution}) AS sent`.pipe(
        Effect.map((rows) => rows[0]?.sent ?? 0),
        Effect.orDie,
      ),
    ),

    queuedFrom: Effect.fn("InboxStore.queuedFrom")((sender: Sender, request: string) =>
      queuedFrom(sql, sender, request).pipe(
        Effect.map((row) => row !== undefined),
        Effect.orDie,
      ),
    ),

    maySend: Effect.fn("InboxStore.maySend")((sender: string, recipient: string, remoteId = "") =>
      (remoteId === ""
        ? sql`SELECT 1 FROM session_edge e JOIN session b ON b.id = e.to_session_id
            WHERE e.from_session_id = ${sender} AND e.to_remote_id = '' AND e.to_session_id = ${recipient}`
        : sql`SELECT 1 FROM session_edge e
            WHERE e.from_session_id = ${sender} AND e.to_remote_id = ${remoteId} AND e.to_session_id = ${recipient}`
      ).pipe(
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

    pendingRecipients: Effect.fn("InboxStore.pendingRecipients")(() =>
      sql<{ id: string }>`SELECT DISTINCT recipient_session_id AS id FROM inbox WHERE status = 'pending'`.pipe(
        Effect.map((rows) => rows.map((row) => row.id)),
        Effect.orDie,
      ),
    ),

    pendingInbox: Effect.fn("InboxStore.pendingInbox")((sessionId: string) =>
      findSend(sql, sessionId, "pending").pipe(Effect.orDie),
    ),

    inboxWithStatus: Effect.fn("InboxStore.inboxWithStatus")((sessionId: string, status: InboxStatus) =>
      findSend(sql, sessionId, status).pipe(Effect.orDie),
    ),

    deliveringInbox: inboxWhere(sql, sql`m.status = 'delivering'`).pipe(
      Effect.map((rows) => rows.map((r) => ({ id: r.id, sessionId: r.recipient ?? "" }))),
      Effect.orDie,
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

    confirm: Effect.fn("InboxStore.confirm")((sessionId: string, execution: number) =>
      confirm(sql, bus, sessionId, execution).pipe(Effect.asVoid, Effect.orDie),
    ),

    confirmBatch: Effect.fn("InboxStore.confirmBatch")(
      (sessionId: string, execution: number, ids: ReadonlyArray<number>) =>
        confirmBatch(sql, bus, sessionId, execution, ids).pipe(Effect.asVoid, Effect.orDie),
    ),

    confirmTask: Effect.fn("InboxStore.confirmTask")((sessionId: string, execution: number) =>
      confirmTask(sql, bus, sessionId, execution).pipe(Effect.asVoid, Effect.orDie),
    ),

    dropUnsent: Effect.fn("InboxStore.dropUnsent")((sessionId: string, reason: string) =>
      dropUnsent(sql, bus, sessionId, reason).pipe(Effect.asVoid, Effect.orDie),
    ),

    unsentDelegation: Effect.fn("InboxStore.unsentDelegation")((sessionId: string) =>
      inboxWhere(
        sql,
        sql`m.recipient_session_id = ${sessionId} AND m.status IN ('pending', 'delivering')
          AND m.id = (SELECT message_id FROM session WHERE id = ${sessionId})`,
      ).pipe(Effect.orDie),
    ),

    unacceptedBatch: Effect.fn("InboxStore.unacceptedBatch")((sessionId: string, execution: number) =>
      tx(
        Effect.gen(function* () {
          if (
            (yield* openExecution(sql, sessionId)) !== execution ||
            (yield* startedAt(sql, sessionId, execution)) !== null
          )
            return undefined

          return yield* inboxWhere(
            sql,
            sql`m.recipient_session_id = ${sessionId} AND m.status = 'delivering' AND m.recipient_execution_id = ${execution}`,
          )
        }),
      ).pipe(Effect.orDie),
    ),

    hasUnacceptedPulledBatch: Effect.fn("InboxStore.hasUnacceptedPulledBatch")((sessionId: string, execution: number) =>
      sql<{ ok: number }>`SELECT 1 AS ok FROM inbox m
            WHERE m.recipient_session_id = ${sessionId} AND m.status = 'delivering'
              AND m.recipient_execution_id = ${execution}
              AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = m.recipient_session_id AND s.message_id = m.id)
            LIMIT 1`.pipe(
        Effect.map((rows) => rows.length > 0),
        Effect.orDie,
      ),
    ),

    deliveredIn: Effect.fn("InboxStore.deliveredIn")((sessionId: string, execution: number) =>
      inboxWhere(
        sql,
        sql`m.recipient_session_id = ${sessionId} AND m.status = 'delivered' AND m.recipient_execution_id = ${execution}
          AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = m.recipient_session_id AND s.message_id = m.id)`,
      ).pipe(Effect.orDie),
    ),

    takeInbox: Effect.fn("InboxStore.takeInbox")((sessionId: string, process: number | undefined) =>
      tx(
        Effect.gen(function* () {
          if (!(yield* observable(sql, sessionId)) || (yield* fromOldProcess(sql, sessionId, process))) return undefined

          if ((yield* openExecution(sql, sessionId)) !== undefined) return undefined
          const pending = yield* findSend(sql, sessionId, "pending")

          if (pending.length === 0) return undefined
          const batch = nextBatch(pending)
          const execution = yield* allocateExecution(sql, publish, sessionId, yield* now)
          yield* moveInbox(
            sql,
            bus,
            sql`recipient_session_id = ${sessionId} AND ${sql.in(
              "id",
              batch.map((r) => r.id),
            )}`,
            "delivering",
            { execution },
          )

          return { execution, rows: batch }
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

    latestInbox: Effect.fn("InboxStore.latestInbox")((sessionId: string, which: "send" | "notice") =>
      (which === "send"
        ? inboxWhere(
            sql,
            sql`m.recipient_session_id = ${sessionId} AND m.sender_type != 'vibest' AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = m.recipient_session_id AND s.message_id = m.id)`,
            sql`m.id DESC LIMIT 1`,
          )
        : inboxWhere(sql, sql`m.sender_type = 'vibest' AND m.about_session_id = ${sessionId}`, sql`m.id DESC LIMIT 1`)
      ).pipe(
        Effect.map((rows) => rows[0]),
        Effect.orDie,
      ),
    ),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/InboxStore") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Database.node, Bus.node, Projectors.node],
})
