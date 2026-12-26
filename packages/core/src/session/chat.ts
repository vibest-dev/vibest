import { Chat } from "@vibest/schema/chat"
import { Command } from "@vibest/schema/command"
import { ProcessEvent } from "@vibest/schema/process-event"
import { Session, type SessionNotFound } from "@vibest/schema/session"
import type { SessionModel } from "@vibest/schema/session-model"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, Equal, Layer, Schema } from "effect"

import { Bus } from "../bus.ts"
import { harnessIdOf, type SessionRow } from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { Harness } from "../harness.ts"
import { Harnesses } from "../harness/registry.ts"
import { identifierSequence } from "../identifier.ts"
import { Inbox } from "../inbox.ts"
import * as Reactor from "../reactor.ts"
import { requireSession, SessionStore } from "./store.ts"

export * as SessionChat from "./chat.ts"

export interface Interface {
  readonly report: (id: Session.Id, process: number | undefined, report: Chat.Report) => Effect.Effect<void>
  readonly read: (id: Session.Id) => Effect.Effect<Chat.Info, SessionNotFound>
  readonly usage: (id: Session.Id) => Effect.Effect<SessionModel.ContextUsage | null, SessionNotFound>
  readonly commands: (id: Session.Id) => Effect.Effect<ReadonlyArray<Command.Info>, SessionNotFound>
  readonly control: (
    id: Session.Id,
    control: Chat.Control,
  ) => Effect.Effect<Chat.Asked, SessionNotFound | Chat.ControlNotOffered>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/SessionChat") {}

const Known = Schema.Struct({ process: Schema.Number, facts: Chat.Facts, controls: Schema.Array(Chat.Asked) })

type Known = typeof Known.Type

const same = Schema.toEquivalence(Known)

const usageOf = ({ context }: Chat.Facts): SessionModel.ContextUsage | null =>
  context === null || context.tokens === null ? null : { window: { measured: context.tokens, limit: context.window } }

const commandsOf = ({ commands, terminalCommands }: Chat.Facts): ReadonlyArray<Command.Info> => [
  ...commands.map((command) => ({ ...command, terminal: false })),
  ...terminalCommands.map((name) => ({ name, description: "", terminal: true })),
]

const STOPPED = { status: "failed", text: "The agent stopped before it was done" } as const

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const sessionStore = yield* SessionStore.Service
    const harnesses = yield* Harnesses.Service
    const harness = yield* Harness.Service
    const inbox = yield* Inbox.Service
    const reactor = yield* Reactor.make
    const scope = yield* Effect.scope
    const nextId = yield* identifierSequence("ascending")
    const reported = new Map<string, Known>()

    const knownOf = ({ id, process }: SessionRow) => {
      const known = reported.get(id)

      return process !== null && process.endedAt === null && process.id === known?.process ? known : undefined
    }

    const listed = (session: SessionRow) =>
      Effect.map(harness.models(harnessIdOf(session), session.process?.provider ?? null), ({ models }) => models)

    const tell = Effect.fnUntraced(function* (sessionId: Session.Id, before: Chat.Facts | undefined, now: Chat.Facts) {
      const { model, effort } = now

      if (model !== null && !Equal.equals([before?.model, before?.effort], [model, effort]))
        yield* bus.publish(Session.Event.ModelSelected, {
          sessionId,
          model: { providerId: model.provider, id: model.model, variant: effort },
        })
      const usage = usageOf(now)

      if (!Equal.equals(before === undefined ? null : usageOf(before), usage))
        yield* bus.publish(Session.Event.UsageUpdated, { sessionId, usage })

      if (!Equal.equals(before === undefined ? [] : commandsOf(before), commandsOf(now)))
        yield* bus.publish(Command.Event.Updated, { sessionId })
    })

    const keep = (id: Session.Id, next: Known) =>
      Effect.suspend(() => {
        const before = reported.get(id)

        if (before !== undefined && same(before, next)) return Effect.void
        reported.set(id, next)

        return tell(id, before?.facts, next.facts)
      })

    const ended = (known: Known, outcome: Chat.Outcome) =>
      known.controls.map((asked) =>
        asked.controlId === outcome.controlId && asked.status === "waiting" ? { ...asked, ...outcome } : asked,
      )

    yield* reactor.on([ProcessEvent.Ended], ({ data }) => {
      const known = reported.get(data.sessionId)

      if (known?.process !== data.processId) return Effect.void
      const controls = known.controls.map((asked) => (asked.status === "waiting" ? { ...asked, ...STOPPED } : asked))

      return keep(Session.Id.make(data.sessionId), { ...known, controls })
    })

    const chatOf = Effect.fn("SessionChat.chatOf")(function* (session: SessionRow) {
      const known = knownOf(session)
      const { process } = session

      if (known === undefined)
        return {
          model:
            process === null || process.model === null ? null : { provider: process.provider, model: process.model },
          effort: null,
          efforts: [],
          context: null,
          commands: [],
          terminalCommands: [],
          changes: null,
          controls: reported.get(session.id)?.controls ?? [],
        } satisfies Chat.Info

      const { facts, controls } = known
      const used = facts.model?.model

      const entry =
        facts.efforts !== null || used === undefined
          ? undefined
          : (yield* listed(session)).find(({ model, resolved }) => [model, resolved].includes(used))

      return {
        ...facts,
        model: entry === undefined ? facts.model : { provider: entry.provider, model: entry.model },
        efforts: facts.efforts ?? entry?.efforts ?? [],
        changes: harnesses.find(harnessIdOf(session))?.changes ?? null,
        controls,
      } satisfies Chat.Info
    })

    const offers = (session: SessionRow, control: Chat.Control) =>
      Effect.gen(function* () {
        const { changes, efforts, commands } = yield* chatOf(session)

        switch (control.type) {
          case "model":
            return (
              changes !== null &&
              (yield* listed(session)).some(
                ({ provider, model }) => provider === control.provider && model === control.model,
              )
            )
          case "effort":
            return changes !== null && efforts.includes(control.effort)
          case "command":
            return commands.some(({ name }) => name === control.name)
        }
      })

    return Service.of({
      report: Effect.fn("SessionChat.report")(function* (id, process, report) {
        if (process === undefined || process !== (yield* sessionStore.currentProcessId(id))) return
        const known = reported.get(id)

        if (!("outcome" in report)) yield* keep(id, { process, facts: report, controls: known?.controls ?? [] })
        else if (known !== undefined) yield* keep(id, { ...known, controls: ended(known, report.outcome) })
      }),
      read: Effect.fn("SessionChat.read")((id) => Effect.flatMap(requireSession(sessionStore, id), chatOf)),
      usage: Effect.fn("SessionChat.usage")((id) =>
        Effect.map(Effect.flatMap(requireSession(sessionStore, id), chatOf), usageOf),
      ),
      commands: Effect.fn("SessionChat.commands")((id) =>
        Effect.map(Effect.flatMap(requireSession(sessionStore, id), chatOf), commandsOf),
      ),
      control: Effect.fn("SessionChat.control")(function* (id, control) {
        const session = yield* requireSession(sessionStore, id)
        const offered = yield* offers(session, control)
        const known = knownOf(session)

        if (known === undefined || !offered) return yield* new Chat.ControlNotOffered({ sessionId: id })
        const order: Chat.Order = { controlId: `ctl_${yield* nextId(yield* Clock.currentTimeMillis)}`, control }
        const asked: Chat.Asked = { ...order, status: "waiting", text: null }

        yield* keep(id, {
          ...known,
          controls: [...known.controls.filter(({ status }) => status === "waiting"), asked],
        })
        yield* inbox.hand(id, known.process, order).pipe(
          Effect.flatMap((taken) => {
            const now = reported.get(id)

            if (taken || now?.process !== known.process) return Effect.void
            const outcome = { controlId: order.controlId, status: "failed", text: "The agent did not take it" } as const

            return keep(id, { ...now, controls: ended(now, outcome) })
          }),
          Effect.forkIn(scope),
        )

        return asked
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Bus.node, SessionStore.node, Harnesses.node, Harness.node, Inbox.node, PlatformNode.secureRandom],
})
