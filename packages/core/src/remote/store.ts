import { Environment, type OutboxItem } from "@vibest/schema/environment"
import { EnvironmentEvent } from "@vibest/schema/environment-event"
import { type SessionActor } from "@vibest/schema/event"
import { SessionId } from "@vibest/schema/id"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Option, Queue, Stream } from "effect"
import { SecureRandom } from "effect/crypto"

import { Bus } from "../bus.ts"
import { Database } from "../database/database.ts"
import { pinnedOwner } from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { moveInbox, queuedFrom, queueInbox } from "../inbox/sql.ts"
import { Projectors } from "../reactor.ts"
import { noticeEnvelope, sessionEnvelope } from "../session/replies.ts"
import { queryRemoteEdges } from "../session/sql-edges.ts"
import { nearestAlive } from "../session/sql.ts"
import {
  type OutboxRow,
  remoteTransfer,
  deliverableOutbox,
  readEnvironments,
  readGuests,
  outboxOf,
  queueForRemote,
  remoteName,
  sessionActorOf,
} from "./sql.ts"

export * as RemoteStore from "./store.ts"

export type { EnvironmentRow, GuestRow, OutboxRow, RemoteScope, RemoteStart } from "./sql.ts"

const OUTBOX_PAGE = 100

const outboxItem = (row: OutboxRow): OutboxItem => ({
  itemId: row.id,
  ...(row.requestId !== null && { requestId: row.requestId }),
  sessionId: SessionId.make(row.sessionId),
  recipientSessionId: SessionId.make(row.recipientSessionId),
  type: row.type,
  text: row.text,
  ...(row.actor !== null && { actor: row.actor }),
})

interface KeyOf {
  readonly environmentId: Environment.Id
  readonly publicKey: string
}

export const make = Effect.gen(function* () {
  const { sql } = yield* Database.Service
  const random = yield* SecureRandom.SecureRandom
  const local = yield* pinnedOwner(sql)
  const bus = yield* Bus.Service
  const { publish, transaction: tx } = bus

  const environment = (id: Environment.Id) => Effect.map(readEnvironments(sql, id), (rows) => rows[0])

  const keyFits = ({ environmentId, publicKey }: KeyOf) =>
    sql`SELECT 1 FROM (SELECT environment_id, public_key FROM guest
      UNION ALL SELECT environment_id, public_key FROM environment WHERE public_key IS NOT NULL)
      WHERE (environment_id = ${environmentId}) <> (public_key = ${publicKey}) LIMIT 1`.pipe(
      Effect.map((conflicts) => conflicts.length === 0),
    )

  return {
    environments: readEnvironments(sql).pipe(Effect.orDie),

    environment: Effect.fn("RemoteStore.environment")(environment, Effect.orDie),

    keyFits: Effect.fn("RemoteStore.keyFits")(keyFits, Effect.orDie),

    addEnvironment: Effect.fn("RemoteStore.addEnvironment")(
      (row: {
        readonly name: Environment.Name
        readonly target: Environment.Address
        readonly environmentId: Environment.Id
      }) =>
        tx(
          Effect.gen(function* () {
            const taken = yield* sql`SELECT 1 FROM environment WHERE environment_id = ${row.environmentId}`

            if (row.environmentId === local || taken.length > 0) return undefined

            if (
              row.target.type === "iroh" &&
              !(yield* keyFits({ environmentId: row.environmentId, publicKey: row.target.publicKey }))
            )
              return undefined
            yield* publish(EnvironmentEvent.Added, row)

            return yield* environment(row.environmentId)
          }),
        ).pipe(Effect.orDie),
    ),

    removeEnvironment: Effect.fn("RemoteStore.removeEnvironment")((id: Environment.Id) =>
      tx(
        Effect.gen(function* () {
          const row = yield* environment(id)

          if (row === undefined) return false
          yield* publish(EnvironmentEvent.Removed, { environmentId: id })

          return true
        }),
      ).pipe(Effect.orDie),
    ),

    environmentConnected: Effect.fn("RemoteStore.environmentConnected")((id: Environment.Id) =>
      tx(
        Effect.gen(function* () {
          const row = yield* environment(id)

          if (row !== undefined) yield* publish(EnvironmentEvent.Connected, { environmentId: id })
        }),
      ).pipe(Effect.orDie),
    ),

    guests: readGuests(sql).pipe(Effect.orDie),

    addGuest: Effect.fn("RemoteStore.addGuest")(
      (guest: { readonly environmentId: Environment.Id; readonly publicKey: string; readonly name: string }) =>
        tx(
          Effect.gen(function* () {
            if (guest.environmentId === local || !(yield* keyFits(guest))) return false
            const known = (yield* readGuests(sql)).find((row) => row.environmentId === guest.environmentId)

            if (known?.name !== guest.name) yield* publish(EnvironmentEvent.GuestAdded, guest)

            return true
          }),
        ).pipe(Effect.orDie),
    ),

    removeGuest: Effect.fn("RemoteStore.removeGuest")((id: Environment.Id) =>
      tx(
        Effect.gen(function* () {
          const row = (yield* readGuests(sql)).find((guest) => guest.environmentId === id)

          if (row !== undefined) yield* publish(EnvironmentEvent.GuestRemoved, { environmentId: id })

          return row
        }),
      ).pipe(Effect.orDie),
    ),

    receiveRemoteItem: Effect.fn("RemoteStore.receiveRemoteItem")(
      (item: {
        readonly id: string
        readonly requestId?: string | undefined
        readonly environmentId: Environment.Id
        readonly recipient: string
        readonly type: "send" | "notice"
        readonly sender: string
        readonly environmentName: string
        readonly actor?: SessionActor
        readonly text: string
      }): Effect.Effect<"unknown" | "ungranted" | "duplicate" | "queued" | "held"> =>
        tx(
          Effect.gen(function* () {
            const previous = yield* remoteTransfer(sql, item.environmentId, item.id)

            if (previous !== undefined) return previous

            if (
              item.environmentId === local ||
              (item.actor !== undefined &&
                (item.actor.sessionId !== item.sender || item.actor.environmentId !== item.environmentId))
            )
              return "ungranted" as const

            const actor: SessionActor = {
              ...item.actor,
              type: "session",
              sessionId: SessionId.make(item.sender),
              environmentId: item.environmentId,
            }

            const request = item.type === "send" ? item.requestId : undefined

            if (request !== undefined && (yield* queuedFrom(sql, actor, request))) return "duplicate" as const

            const [route] = yield* sql<{ alive: number }>`SELECT s.ended_at IS NULL AS alive
              FROM session s WHERE s.id = ${item.recipient}`

            if (route === undefined) return "unknown" as const

            const granted = yield* sql`SELECT 1 FROM session_edge
              WHERE (from_environment_id=${local} AND from_session_id = ${item.recipient} AND to_environment_id = ${item.environmentId})
                OR (from_environment_id=${item.environmentId} AND from_session_id = ${item.sender} AND to_environment_id=${local} AND to_session_id = ${item.recipient})
              LIMIT 1`

            if (granted.length === 0) {
              const uncertain = yield* sql`SELECT 1 FROM unresolved_edge WHERE from_session_id=${item.sender}
                AND to_machine_id='' AND to_session_id=${item.recipient}`

              return uncertain.length > 0 ? ("held" as const) : ("ungranted" as const)
            }

            const heir = route.alive === 1 ? { local: item.recipient } : yield* nearestAlive(sql, item.recipient)

            const sender = item.type === "send" ? actor : { type: "vibest" as const }

            const text =
              item.type === "send"
                ? sessionEnvelope(actor.sessionId, item.text, { environmentId: actor.environmentId })
                : noticeEnvelope(`${item.sender} on ${item.environmentId} (${item.environmentName}): ${item.text}`)

            const target = heir !== undefined && "local" in heir ? heir.local : undefined

            const queued = yield* queueInbox(sql, publish, {
              recipient: target ?? item.recipient,
              sender,
              text,
              request,
              transfer: item.id,
              sourceEnvironmentId: item.environmentId,
            })

            if (target === undefined)
              yield* moveInbox(sql, bus, sql`recipient_session_id = ${item.recipient} AND id = ${queued}`, "dropped", {
                reason: "the session was archived",
              })

            return "queued" as const
          }),
        ).pipe(
          Effect.catchTag("RequestConflict", () => Effect.succeed("held" as const)),
          Effect.orDie,
        ),
    ),

    projectCheckouts: sql<{ id: string; directory: string | null; path: string }>`SELECT p.id, p.directory, r.path
        FROM project p JOIN project_repository r ON r.project_id = p.id ORDER BY p.rowid, r.rowid`.pipe(Effect.orDie),

    outboxOf: Effect.fn("RemoteStore.outboxOf")((remoteId: string, after = 0, limit = -1) =>
      outboxOf(sql, local, remoteId, after, limit).pipe(Effect.orDie),
    ),

    outbox: (remoteId: string): Stream.Stream<OutboxItem> =>
      Stream.unwrap(
        Effect.gen(function* () {
          const subscription = yield* bus.subscribe([EnvironmentEvent.OutboxQueued])
          const slot = yield* Queue.sliding<void>(1)
          yield* Stream.fromSubscription(subscription).pipe(
            Stream.filter((event) => event.data.environmentId === remoteId),
            Stream.runForEach(() => Queue.offer(slot, undefined)),
            Effect.forkScoped,
          )
          let cursor = 0

          const pages = Stream.paginate(undefined, () =>
            outboxOf(sql, local, remoteId, cursor, OUTBOX_PAGE).pipe(
              Effect.orDie,
              Effect.map((rows) => {
                cursor = rows.at(-1)?.seq ?? cursor

                return [
                  rows.map(outboxItem),
                  rows.length < OUTBOX_PAGE ? Option.none() : Option.some(undefined),
                ] as const
              }),
            ),
          )

          return Stream.concat(Stream.make(undefined), Stream.fromQueue(slot)).pipe(
            Stream.flatMap(() => pages, { concurrency: 1 }),
          )
        }),
      ),

    ackOutbox: Effect.fn("RemoteStore.ackOutbox")((remoteId: string, ids: ReadonlyArray<string>) =>
      (ids.length === 0
        ? Effect.void
        : tx(
            Effect.gen(function* () {
              const found = yield* sql<{
                id: string
              }>`SELECT o.id ${deliverableOutbox(sql, local, remoteId)} AND ${sql.in("o.id", ids)} ORDER BY o.seq`

              const [first, ...rest] = found.map((row) => row.id)

              if (first !== undefined)
                yield* publish(EnvironmentEvent.OutboxAcked, {
                  environmentId: Environment.Id.make(remoteId),
                  itemIds: [first, ...rest],
                })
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
            yield* publish(EnvironmentEvent.RemoteSeen, {
              environmentId: Environment.Id.make(row.id),
              name: row.name,
              ...(row.callsMe !== "" && { callsMe: row.callsMe }),
            })
          }),
        ).pipe(Effect.orDie),
    ),

    sessionActorOf: Effect.fn("RemoteStore.sessionActorOf")((sessionId: string) =>
      sessionActorOf(sql, sessionId, local).pipe(Effect.orDie),
    ),

    nameForRemote: Effect.fn("RemoteStore.nameForRemote")((id: string) => remoteName(sql, id).pipe(Effect.orDie)),

    remoteKnown: Effect.fn("RemoteStore.remoteKnown")((id: string) =>
      sql`SELECT 1 FROM remote WHERE id = ${id}`.pipe(
        Effect.map((rows) => rows.length > 0),
        Effect.orDie,
      ),
    ),

    sentToPeer: Effect.fn("RemoteStore.sentToPeer")((id: string, peer: string, recipient: string) =>
      sql`SELECT 1 ${deliverableOutbox(sql, local, peer)} AND o.session_id=${id}
        AND coalesce(o.recipient_session_id,s.origin_session_id)=${recipient} AND o.type='send' LIMIT 1`.pipe(
        Effect.map((rows) => rows.length > 0),
        Effect.orDie,
      ),
    ),

    sendToLinkedRemote: Effect.fn("RemoteStore.sendToLinkedRemote")(
      (sessionId: string, remoteId: Environment.Id, target: string, text: string, request?: string) =>
        tx(
          Effect.gen(function* () {
            const matches = yield* queryRemoteEdges(sql, local, sessionId, target, remoteId)

            if (matches.length === 0) return undefined

            if (matches.length > 1) return { ambiguous: matches.map((m) => m.session) } as const
            const [match] = matches

            const queued = yield* queueForRemote(sql, publish, random, remoteId, match!.session, {
              sessionId,
              type: "send",
              text,
              request,
              actor: yield* sessionActorOf(sql, sessionId, local),
            })

            return queued ? ({ sent: match!.session } as const) : ("unknown" as const)
          }),
        ).pipe(Effect.orDie),
    ),

    sendToRemote: Effect.fn("RemoteStore.sendToRemote")(
      (sender: string, remoteId: Environment.Id, recipient: string, text: string, request?: string) =>
        tx(
          Effect.gen(function* () {
            return yield* queueForRemote(sql, publish, random, remoteId, recipient, {
              sessionId: sender,
              type: "send",
              text,
              request,
              actor: yield* sessionActorOf(sql, sender, local),
            })
          }),
        ).pipe(Effect.orDie),
    ),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/RemoteStore") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Database.node, Bus.node, Projectors.node, PlatformNode.secureRandom],
})
