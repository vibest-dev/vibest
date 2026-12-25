import { MessageNotWaiting, type Session, type SessionNotFound } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"

import { TAKEN_BACK } from "../inbox/sql.ts"
import { InboxStore } from "../inbox/store.ts"
import { Attachments } from "./attachments.ts"
import { SessionLocks } from "./locks.ts"
import { requireSession, SessionStore } from "./store.ts"

export * as SessionMessages from "./messages.ts"

export interface Interface {
  readonly takeBack: (
    id: Session.Id,
    messageId: number,
  ) => Effect.Effect<Session.TakenBack, SessionNotFound | MessageNotWaiting>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/SessionMessages") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const inboxStore = yield* InboxStore.Service
    const attachments = yield* Attachments.Service
    const locks = yield* SessionLocks.Service

    return Service.of({
      takeBack: Effect.fn("SessionMessages.takeBack")(function* (id, messageId) {
        const session = yield* requireSession(sessionStore, id)
        const notWaiting = new MessageNotWaiting({ sessionId: id, messageId })

        return yield* locks.withLock(id)(
          Effect.gen(function* () {
            const waiting = yield* inboxStore.pendingInbox(id)
            const row = waiting.find((r) => r.id === messageId && r.sender.type === "user")

            if (row === undefined) return yield* notWaiting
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
              TAKEN_BACK,
            )

            if (dropped.length === 0) return yield* notWaiting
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
