import { type SessionActor } from "@vibest/schema/event"
import { address } from "@vibest/schema/id"
import { MachineEvent } from "@vibest/schema/machine-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"

import { Bus } from "../bus.ts"
import { Database } from "../database/database.ts"
import { moveInbox, queueInbox } from "../inbox/sql.ts"
import { Projectors } from "../reactor.ts"
import { noticeEnvelope, sessionEnvelope } from "../session/replies.ts"
import { queryRemoteEdges } from "../session/sql-edges.ts"
import { nearestAlive } from "../session/sql.ts"
import {
  hasRemoteItem,
  listMachines,
  outboxOf,
  queueForRemote,
  remoteName,
  sessionActorOf,
  type MachineRow,
} from "./sql.ts"

export * as RemoteStore from "./store.ts"

export type { MachineRow, OutboxRow, RemoteScope, RemoteStart } from "./sql.ts"

export const make = Effect.gen(function* () {
  const { sql } = yield* Database.Service
  const bus = yield* Bus.Service
  const { publish, transaction: tx } = bus
  const machineColumns = sql`name, target, machine_id, connected_at, created_at`

  const machineNamed = (name: string) =>
    sql<MachineRow>`SELECT ${machineColumns} FROM machine WHERE name = ${name}`.pipe(Effect.map((rows) => rows[0]))

  return {
    machines: listMachines(sql).pipe(Effect.orDie),

    machineNamed: Effect.fn("RemoteStore.machineNamed")(machineNamed, Effect.orDie),

    machineWithRemote: Effect.fn("RemoteStore.machineWithRemote")((id: string) =>
      sql<MachineRow>`SELECT ${machineColumns} FROM machine WHERE machine_id = ${id}`.pipe(
        Effect.map((rows) => rows[0]),
        Effect.orDie,
      ),
    ),

    addMachine: Effect.fn("RemoteStore.addMachine")(
      (row: { readonly name: string; readonly target: string; readonly machineId: string }) =>
        tx(
          Effect.gen(function* () {
            const taken = yield* sql`SELECT 1 FROM machine WHERE name = ${row.name} OR machine_id = ${row.machineId}`

            if (taken.length > 0) return undefined
            yield* publish(MachineEvent.Added, { machineId: row.machineId, name: row.name, target: row.target })

            return yield* machineNamed(row.name)
          }),
        ).pipe(Effect.orDie),
    ),

    removeMachine: Effect.fn("RemoteStore.removeMachine")((name: string) =>
      tx(
        Effect.gen(function* () {
          const machine = yield* machineNamed(name)

          if (machine === undefined) return false
          yield* publish(MachineEvent.Removed, { machineId: machine.machineId, name })

          return true
        }),
      ).pipe(Effect.orDie),
    ),

    machineConnected: Effect.fn("RemoteStore.machineConnected")((name: string) =>
      tx(
        Effect.gen(function* () {
          const machine = yield* machineNamed(name)

          if (machine !== undefined) yield* publish(MachineEvent.Connected, { machineId: machine.machineId, name })
        }),
      ).pipe(Effect.orDie),
    ),

    receiveRemoteItem: Effect.fn("RemoteStore.receiveRemoteItem")(
      (item: {
        readonly id: string
        readonly machineId: string
        readonly recipient: string
        readonly type: "send" | "notice"
        readonly sender: string
        readonly machine: string
        readonly actor?: SessionActor
        readonly content: string
      }): Effect.Effect<"unknown" | "ungranted" | "duplicate" | "queued"> =>
        tx(
          Effect.gen(function* () {
            const [route] = yield* sql<{ alive: number }>`SELECT s.ended_at IS NULL AS alive
              FROM session s WHERE s.id = ${item.recipient}`

            if (route === undefined) return "unknown" as const

            const granted = yield* sql`SELECT 1 FROM session_edge
              WHERE (from_session_id = ${item.recipient} AND to_machine_id = ${item.machineId})
                OR (from_session_id = ${item.sender} AND to_machine_id = '' AND to_session_id = ${item.recipient})
              LIMIT 1`

            if (granted.length === 0) return "ungranted" as const

            if (yield* hasRemoteItem(sql, item.id)) return "duplicate" as const

            const heir = route.alive === 1 ? { local: item.recipient } : yield* nearestAlive(sql, item.recipient)

            const actor: SessionActor = {
              machine: item.machine,
              ...(item.actor ?? { type: "session", sessionId: item.sender }),
            }

            const sender = item.type === "send" ? actor : { type: "vibest" as const }

            const shown = (id: string) => (actor.machine ? address(actor.machine, id) : id)

            const content =
              item.type === "send"
                ? sessionEnvelope(shown(actor.sessionId), item.content, { machine: actor.machine })
                : noticeEnvelope(`${shown(item.sender)}: ${item.content}`)

            const target = heir !== undefined && "local" in heir ? heir.local : undefined

            if (target === undefined) {
              const queued = yield* queueInbox(sql, publish, {
                recipient: item.recipient,
                sender,
                content,
                transfer: item.id,
              })

              yield* moveInbox(sql, bus, sql`recipient_session_id = ${item.recipient} AND id = ${queued}`, "dropped", {
                reason: "the session was archived",
              })

              return "queued" as const
            }

            yield* queueInbox(sql, publish, {
              recipient: target,
              sender,
              content,
              transfer: item.id,
            })

            return "queued" as const
          }),
        ).pipe(Effect.orDie),
    ),

    projectCheckouts: sql<{ id: string; directory: string | null; path: string }>`SELECT p.id, p.directory, r.path
        FROM project p JOIN project_repository r ON r.project_id = p.id ORDER BY p.rowid, r.rowid`.pipe(Effect.orDie),

    outboxOf: Effect.fn("RemoteStore.outboxOf")((remoteId: string, after = 0, limit = -1) =>
      outboxOf(sql, remoteId, after, limit).pipe(Effect.orDie),
    ),

    ackOutbox: Effect.fn("RemoteStore.ackOutbox")((remoteId: string, ids: ReadonlyArray<string>) =>
      (ids.length === 0
        ? Effect.void
        : tx(
            Effect.gen(function* () {
              const found = yield* sql<{ id: string }>`SELECT id FROM outbox WHERE machine_id = ${remoteId}
                AND acked_at IS NULL AND ${sql.in("id", ids)} ORDER BY seq`

              const [first, ...rest] = found.map((row) => row.id)

              if (first !== undefined)
                yield* publish(MachineEvent.OutboxAcked, { machineId: remoteId, ids: [first, ...rest] })
            }),
          )
      ).pipe(Effect.orDie),
    ),

    noteRemote: Effect.fn("RemoteStore.noteRemote")(
      (row: { readonly id: string; readonly name: string; readonly callsMe: string }) =>
        tx(
          Effect.gen(function* () {
            const rows = yield* sql<{ name: string; callsMe: string }>`SELECT name, calls_me FROM remote
            WHERE id = ${row.id}`

            if (rows[0]?.name === row.name && rows[0].callsMe === row.callsMe) return
            yield* publish(MachineEvent.RemoteSeen, {
              machineId: row.id,
              name: row.name,
              ...(row.callsMe !== "" && { callsMe: row.callsMe }),
            })
          }),
        ).pipe(Effect.orDie),
    ),

    sessionActorOf: Effect.fn("RemoteStore.sessionActorOf")((sessionId: string) =>
      sessionActorOf(sql, sessionId).pipe(Effect.orDie),
    ),

    nameForRemote: Effect.fn("RemoteStore.nameForRemote")((id: string) => remoteName(sql, id).pipe(Effect.orDie)),

    remoteKnown: Effect.fn("RemoteStore.remoteKnown")((id: string) =>
      sql`SELECT 1 FROM remote WHERE id = ${id}`.pipe(
        Effect.map((rows) => rows.length > 0),
        Effect.orDie,
      ),
    ),

    sendToLinkedRemote: Effect.fn("RemoteStore.sendToLinkedRemote")(
      (sessionId: string, target: string, message: string, request?: string) =>
        tx(
          Effect.gen(function* () {
            const matches = yield* queryRemoteEdges(sql, sessionId, target)

            if (matches.length === 0) return undefined

            if (matches.length > 1) return { ambiguous: matches.map((m) => m.session) } as const
            const [match] = matches

            const queued = yield* queueForRemote(sql, publish, match!.remote, match!.session, {
              sessionId,
              type: "send",
              content: message,
              request,
              actor: yield* sessionActorOf(sql, sessionId),
            })

            return queued ? ({ sent: match!.session } as const) : ("unknown" as const)
          }),
        ).pipe(Effect.orDie),
    ),

    sendToRemote: Effect.fn("RemoteStore.sendToRemote")(
      (sender: string, remoteId: string, recipient: string, message: string, request?: string) =>
        tx(
          Effect.gen(function* () {
            return yield* queueForRemote(sql, publish, remoteId, recipient, {
              sessionId: sender,
              type: "send",
              content: message,
              request,
              actor: yield* sessionActorOf(sql, sender),
            })
          }),
        ).pipe(Effect.orDie),
    ),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/RemoteStore") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Database.node, Bus.node, Projectors.node],
})
