import { MessageNotQueued, type Session, type SessionNotFound } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"

import { InboxStore } from "../inbox/store.ts"
import { Attachments } from "./attachments.ts"
import { SessionLocks } from "./locks.ts"
import { requireSession, SessionStore } from "./store.ts"

export * as SessionQueue from "./queue.ts"

export interface Interface {
  readonly list: (id: Session.Id) => Effect.Effect<ReadonlyArray<Session.QueuedMessage>, SessionNotFound>
  readonly remove: (
    id: Session.Id,
    messageId: number,
  ) => Effect.Effect<Session.TakenBack, SessionNotFound | MessageNotQueued>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/SessionQueue") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const inboxStore = yield* InboxStore.Service
    const attachments = yield* Attachments.Service
    const locks = yield* SessionLocks.Service

    return Service.of({
      list: Effect.fn("SessionQueue.list")(function* (id) {
        const session = yield* requireSession(sessionStore, id)

        return yield* Effect.forEach(yield* inboxStore.pendingInbox(id), (row) =>
          Effect.map(attachments.shown(session, row), ({ text, files }) => ({
            messageId: row.id,
            ...(row.sender.type !== "user" && { sender: row.sender }),
            text,
            files: files.map(({ name }) => name),
            delivery: row.delivery,
          })),
        )
      }),
      remove: Effect.fn("SessionQueue.remove")(function* (id, messageId) {
        const session = yield* requireSession(sessionStore, id)
        const notQueued = new MessageNotQueued({ sessionId: id, messageId })

        return yield* locks.withLock(id)(
          Effect.gen(function* () {
            const waiting = yield* inboxStore.pendingInbox(id)
            const row = waiting.find((r) => r.id === messageId && r.sender.type === "user")

            if (row === undefined) return yield* notQueued
            const { text, files } = yield* attachments.shown(session, row)

            const copies = yield* Effect.forEach(files, ({ name }) =>
              Effect.orDie(attachments.read(session, messageId, name)),
            )

            const dropped = yield* inboxStore.setInboxStatus(
              id,
              [messageId],
              "dropped",
              "pending",
              undefined,
              "taken back",
            )

            if (dropped.length === 0) return yield* notQueued
            yield* attachments.remove(session, messageId)

            return { text, files: copies }
          }),
        )
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [SessionStore.node, InboxStore.node, Attachments.node, SessionLocks.node],
})
