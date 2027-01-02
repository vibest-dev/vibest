import type { HarnessState } from "@vibest/schema/harness-state"
import { ProcessEvent } from "@vibest/schema/process-event"
import type { Session } from "@vibest/schema/session"
import { SessionModel } from "@vibest/schema/session-model"
import { Transcript } from "@vibest/schema/transcript"
import { KeyedMutex } from "@vibest/util/keyed-mutex"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Deferred, Effect, Layer, Option } from "effect"

import { Bus } from "../bus.ts"
import { exitedAt, harnessIdOf, type SessionRow } from "../database/rows.ts"
import { Dispatch } from "../dispatch/dispatch.ts"
import { PlatformNode } from "../effect/platform.ts"
import { Harness } from "../harness.ts"
import { Harnesses } from "../harness/registry.ts"
import { identifierSequence } from "../identifier.ts"
import { Inbox } from "../inbox.ts"
import type { Order } from "../inbox/service.ts"
import * as Reactor from "../reactor.ts"
import { HarnessStates } from "./harness-state.ts"
import { requireSession, SessionStore } from "./store.ts"
import { Transcript as Conversation } from "./transcript.ts"

export * as SessionChat from "./chat.ts"

const ASK_WAIT = "30 seconds"

const OPENING_WAIT = "90 seconds"

const STOPPED = "The agent stopped before it was done"

const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const harnesses = yield* Harnesses.Service
  const harness = yield* Harness.Service
  const inbox = yield* Inbox.Service
  const states = yield* HarnessStates.Service
  const conversation = yield* Conversation.Service
  const dispatch = yield* Dispatch.Service
  const reactor = yield* Reactor.make
  const nextId = yield* identifierSequence("ascending")
  const locks = yield* KeyedMutex.make<string>()

  const asked = new Map<
    string,
    { readonly id: string; readonly process: number; readonly failure: Deferred.Deferred<string | null> }
  >()

  const askAgent = Effect.fnUntraced(function* (
    sessionId: Session.Id,
    process: number,
    prefix: string,
    order: (id: string) => Order,
    wait: typeof ASK_WAIT | typeof OPENING_WAIT = ASK_WAIT,
  ) {
    const id = `${prefix}_${yield* nextId(yield* Clock.currentTimeMillis)}`
    const failure = yield* Deferred.make<string | null>()
    asked.set(sessionId, { id, process, failure })

    return yield* inbox.hand(sessionId, process, order(id), wait === OPENING_WAIT ? wait : undefined).pipe(
      Effect.flatMap((taken) => (taken ? Deferred.await(failure) : Effect.succeed("The agent did not take it"))),
      Effect.timeoutOption(wait),
      Effect.map(Option.getOrElse(() => "The agent did not answer")),
      Effect.ensuring(Effect.sync(() => asked.delete(sessionId))),
    )
  })

  const listedAs = Effect.fn("SessionChat.listedAs")(function* (session: SessionRow, model: SessionModel.InUse) {
    if (model.providerId !== null) return model

    const same = (yield* harness.known(harnessIdOf(session))).filter(({ model: id, resolved }) =>
      [id, resolved].includes(model.id),
    )

    const listed =
      same.find(({ model: id }) => id === model.id) ??
      same.find(({ model: id }) => id === session.process?.model) ??
      same[0]

    return listed === undefined ? model : { ...model, id: listed.model }
  })

  const report = Effect.fn("SessionChat.report")(function* (
    id: Session.Id,
    process: number | undefined,
    harnessId: string,
    { model, variants, switched, rewound, ...facts }: HarnessState.Report,
  ) {
    if (process === undefined) return false
    const session = yield* sessionStore.getSession(id, process)

    if (session === undefined || harnessIdOf(session) !== harnessId || exitedAt(session) !== null) return false

    if (variants !== undefined) yield* harness.setVariants(harnessId, variants)
    yield* states.merge(
      id,
      process,
      { ...facts, ...(model !== undefined && { model: yield* listedAs(session, model) }) },
      process === (yield* sessionStore.currentProcessId(id)),
    )
    const waiting = asked.get(id)

    if (switched !== undefined && switched.switchId === waiting?.id)
      yield* Deferred.succeed(waiting.failure, switched.failure)

    if (rewound !== undefined && rewound.rewindId === waiting?.id)
      yield* Deferred.succeed(waiting.failure, rewound.failure)

    return true
  })

  yield* reactor.on([ProcessEvent.Ended], ({ data }) => {
    const waiting = asked.get(data.sessionId)

    return waiting?.process === data.processId ? Deferred.succeed(waiting.failure, STOPPED) : Effect.void
  })

  const factsOf = (id: Session.Id) => Effect.as(requireSession(sessionStore, id), states.of(id))

  const usage = Effect.fn("SessionChat.usage")((id: Session.Id) => Effect.map(factsOf(id), (facts) => facts.usage))

  const commands = Effect.fn("SessionChat.commands")((id: Session.Id) =>
    Effect.map(factsOf(id), (facts) => facts.commands),
  )

  const switchModel = Effect.fn("SessionChat.switchModel")(
    function* (id: Session.Id, { model: choice }: SessionModel.SwitchInput) {
      const session = yield* requireSession(sessionStore, id)
      const refused = (message: string) => new SessionModel.ModelNotSwitched({ sessionId: id, message })
      const inUse = states.of(id).model
      const process = yield* sessionStore.currentProcessId(id)
      const definition = harnesses.find(harnessIdOf(session))

      if (definition?.switchModel === undefined)
        return yield* refused(`The model of ${harnessIdOf(session)} can only be changed in its terminal`)

      if (
        process === undefined ||
        (inUse === undefined && !(definition.switchWithoutModel === true && states.reported(id, process)))
      )
        return yield* refused("The agent does not run, or has not said yet which model it uses")
      const stays = inUse !== undefined && inUse.id === choice.id && inUse.providerId === choice.providerId
      const variant = choice.variant ?? null

      if (stays && (variant === null || variant === inUse?.variant)) return
      const model = stays ? null : { providerId: choice.providerId, id: choice.id }

      const why = yield* askAgent(id, process, "swm", (switchId) => ({ switchModel: { switchId, model, variant } }))

      if (why !== null) return yield* refused(why)

      if (definition.switchModel === "default" && model !== null) yield* harness.invalidateModels(definition.id)
    },
    (effect, id) => locks.withLock(id)(effect),
  )

  const rewind = Effect.fn("SessionChat.rewind")(
    function* (id: Session.Id, messageId: string) {
      const session = yield* requireSession(sessionStore, id)
      const refused = (message: string) => new Transcript.MessageNotEdited({ sessionId: id, message })

      if (harnesses.find(harnessIdOf(session))?.editMessages !== true)
        return yield* refused(`${harnessIdOf(session)} cannot go back to an earlier message`)

      if ((yield* sessionStore.openExecution(id)) !== undefined) return yield* refused("The agent is working")
      const anchor = yield* conversation.anchor(id, messageId)

      if (anchor === undefined) return yield* refused("The agent cannot go back to before this message")
      const stopped = exitedAt(session) !== null || (yield* sessionStore.currentProcessId(id)) === undefined

      if (stopped) yield* dispatch.reopen(id)
      const process = yield* sessionStore.currentProcessId(id)

      if (process === undefined || exitedAt(yield* requireSession(sessionStore, id)) !== null)
        return yield* refused("The agent could not be started")

      const why = yield* askAgent(
        id,
        process,
        "rwd",
        (rewindId) => ({ rewind: { rewindId, anchor: anchor.at } }),
        stopped ? OPENING_WAIT : ASK_WAIT,
      )

      if (why !== null) return yield* refused(why)

      return anchor.turn
    },
    (effect, id) => locks.withLock(id)(effect),
  )

  return { report, usage, commands, switchModel, rewind }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/SessionChat") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Bus.node,
    SessionStore.node,
    Harnesses.node,
    Harness.node,
    HarnessStates.node,
    Inbox.node,
    Conversation.node,
    Dispatch.node,
    PlatformNode.secureRandom,
  ],
})
