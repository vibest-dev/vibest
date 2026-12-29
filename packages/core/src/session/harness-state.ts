import { Command } from "@vibest/schema/command"
import { ProcessEvent } from "@vibest/schema/process-event"
import { type InboxRow, Session } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import type { SessionModel } from "@vibest/schema/session-model"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Equal, Layer } from "effect"

import { Bus } from "../bus.ts"
import * as Reactor from "../reactor.ts"

export * as HarnessStates from "./harness-state.ts"

export interface Facts {
  readonly model?: SessionModel.InUse | undefined
  readonly usage: SessionModel.ContextUsage | null
  readonly commands: ReadonlyArray<Command.Info>
}

const UNKNOWN: Facts = { usage: null, commands: [] }

const COMMAND = /^\/(\S+)\s*([^]*)$/

export const commandIn = ({ commands }: Facts, { sender, text }: Pick<InboxRow, "sender" | "text">) => {
  const [, name = "", rest = ""] = (sender.type === "user" && COMMAND.exec(text)) || []

  return commands.some((command) => command.name === name && !command.terminal) ? { name, text: rest } : undefined
}

const make = Effect.gen(function* () {
  const bus = yield* Bus.Service
  const reactor = yield* Reactor.make
  const running = new Map<string, number>()
  const states = new Map<string, Facts>()

  const keyOf = (id: string, process: number | undefined) => `${id}:${process}`

  const of = (id: string) => states.get(keyOf(id, running.get(id))) ?? UNKNOWN

  const reported = (id: string, process: number) => states.has(keyOf(id, process))

  const publish = (sessionId: Session.Id, before: Facts, now: Facts) =>
    Effect.gen(function* () {
      if (now.model !== undefined && !Equal.equals(before.model, now.model))
        yield* bus.publish(Session.Event.ModelSelected, { sessionId, model: now.model })

      if (!Equal.equals(before.usage, now.usage))
        yield* bus.publish(Session.Event.UsageUpdated, { sessionId, usage: now.usage })

      if (!Equal.equals(before.commands, now.commands)) yield* bus.publish(Command.Event.Updated, { sessionId })
    })

  const merge = Effect.fn("HarnessStates.merge")(function* (
    sessionId: Session.Id,
    process: number,
    change: Partial<Facts>,
    current: boolean,
  ) {
    const before = of(sessionId)
    const key = keyOf(sessionId, process)
    const now = { ...(states.get(key) ?? UNKNOWN), ...change }
    states.set(key, now)

    if (!current && running.get(sessionId) !== process) return
    running.set(sessionId, process)
    yield* publish(sessionId, before, now)
  })

  yield* reactor.on([ProcessEvent.Ended], ({ data }) =>
    Effect.sync(() => {
      states.delete(keyOf(data.sessionId, data.processId))

      if (running.get(data.sessionId) === data.processId) running.delete(data.sessionId)
    }),
  )
  yield* reactor.on([SessionEvent.HandedOff], ({ data }) => {
    const { processId } = data

    if (processId === undefined) return Effect.void

    return Effect.suspend(() => {
      const sessionId = Session.Id.make(data.sessionId)
      const before = of(sessionId)
      running.set(sessionId, processId)

      return publish(sessionId, before, of(sessionId))
    })
  })

  return { of, reported, merge }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/HarnessStates") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [Bus.node] })
