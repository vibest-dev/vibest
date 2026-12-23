import { MessageNotQueued, type Session, type SessionNotFound } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"

import { InboxStore } from "../inbox/store.ts"
import { Attachments } from "./attachments.ts"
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
        const row = (yield* inboxStore.pendingInbox(id)).find((r) => r.id === messageId && r.sender.type === "user")

        const dropped =
          row === undefined
            ? []
            : yield* inboxStore.setInboxStatus(id, [messageId], "dropped", "pending", undefined, "taken back")

        if (row === undefined || dropped.length === 0) return yield* new MessageNotQueued({ sessionId: id, messageId })
        const { text, files } = yield* attachments.shown(session, row)

        return {
          text,
          files: yield* Effect.forEach(files, ({ name }) =>
            attachments.read(session, name).pipe(
              Effect.orDie,
              Effect.tap(() => attachments.remove(session, name)),
            ),
          ),
        }
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [SessionStore.node, InboxStore.node, Attachments.node],
})
