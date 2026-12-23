import { Chat } from "@vibest/schema/chat"
import { Session, type SessionNotFound } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Schema } from "effect"

import { Bus } from "../bus.ts"
import { harnessIdOf, type SessionRow } from "../database/rows.ts"
import { Harnesses } from "../harness/registry.ts"
import { Inbox } from "../inbox.ts"
import { requireSession, SessionStore } from "./store.ts"

export * as SessionChat from "./chat.ts"

export interface Interface {
  readonly report: (id: Session.Id, facts: Chat.Facts) => Effect.Effect<void>
  readonly read: (id: Session.Id) => Effect.Effect<Chat.Info, SessionNotFound>
  readonly control: (
    id: Session.Id,
    control: Chat.Control,
  ) => Effect.Effect<void, SessionNotFound | Chat.ControlNotOffered>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/SessionChat") {}

const same = Schema.toEquivalence(Chat.Facts)

const offers = (chat: Chat.Info, control: Chat.Control) => {
  switch (control.type) {
    case "model":
      return chat.changes !== null
    case "effort":
      return chat.changes !== null && chat.efforts.includes(control.effort)
    case "command":
      return chat.commands.some(({ name }) => name === control.name)
  }
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const sessionStore = yield* SessionStore.Service
    const harnesses = yield* Harnesses.Service
    const inbox = yield* Inbox.Service
    const reported = new Map<string, { readonly process: number; readonly facts: Chat.Facts }>()

    const chatOf = (session: SessionRow): Chat.Info => {
      const known = reported.get(session.id)
      const { process } = session

      if (process !== null && process.endedAt === null && process.id === known?.process)
        return { ...known.facts, changes: harnesses.find(harnessIdOf(session))?.changes ?? null }

      return {
        model: process === null || process.model === null ? null : { provider: process.provider, model: process.model },
        effort: null,
        efforts: [],
        context: null,
        commands: [],
        changes: null,
      }
    }

    const read = Effect.fn("SessionChat.read")((id: Session.Id) => Effect.map(requireSession(sessionStore, id), chatOf))

    return Service.of({
      report: Effect.fn("SessionChat.report")(function* (id, facts) {
        const process = yield* sessionStore.currentProcessId(id)
        const known = reported.get(id)

        if (process === undefined || (known?.process === process && same(known.facts, facts))) return
        reported.set(id, { process, facts })
        yield* bus.publish(Session.Event.ChatChanged, { sessionId: id })
      }),
      read,
      control: Effect.fn("SessionChat.control")(function* (id, control) {
        if (!offers(yield* read(id), control)) return yield* new Chat.ControlNotOffered({ sessionId: id })
        yield* inbox.control(id, control)
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Bus.node, SessionStore.node, Harnesses.node, Inbox.node],
})
