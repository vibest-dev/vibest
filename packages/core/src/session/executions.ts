import type { Actor } from "@vibest/schema/event"
import { sessionLabel } from "@vibest/schema/id"
import { SessionLaunchFailed, NotReady } from "@vibest/schema/session"
import { canonicalTarget } from "@vibest/schema/terminal"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Duration, Effect, Layer, Option, Ref, Schedule } from "effect"

import { awaitEvent, awaitOn, Bus, type BusEvent, TerminalExited } from "../bus.ts"
import { type SessionRow, harnessIdOf } from "../database/rows.ts"
import { Harnesses, pulls } from "../harness/registry.ts"
import { Inbox } from "../inbox.ts"
import type { HarnessDefinition } from "../plugin/domains.ts"
import { agentState, alive, type Runtime, type Terminal } from "../runtime/registry.ts"
import { SessionLive } from "./live.ts"
import { Screen } from "./screen.ts"
import { SessionStore } from "./store.ts"
import { notReadyMessage, Pickup, READY_TIMEOUT, STARTUP_DIALOG_POLL, Typed } from "./typed.ts"

export * as Executions from "./executions.ts"

export const STOP_WAIT = Duration.seconds(10)

export interface Question {
  readonly count: number
  readonly closed: Effect.Effect<boolean>
}

const QUESTION_POLL = Schedule.spaced("200 millis")

const sameTerminal = (a: Terminal, b: Terminal) => canonicalTarget(a) === canonicalTarget(b)

export const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const harnesses = yield* Harnesses.Service
  const bus = yield* Bus.Service
  const { track } = yield* SessionLive.Service
  const inbox = yield* Inbox.Service
  const typed = yield* Typed.Service
  const { awaitReady } = typed
  const screen = yield* Screen.Service

  const interruptAgent = Effect.fn("Executions.interruptAgent")(function* (
    h: Runtime,
    session: SessionRow,
    terminal: Terminal,
    actor?: Actor,
    dialog?: Question,
  ) {
    const adapter = harnesses.find(harnessIdOf(session))
    const interrupt = adapter?.interrupt
    const closed = dialog !== undefined && (yield* dialog.closed)
    const direct = dialog && !closed && interrupt !== "integration" ? interrupt?.questionKeys : undefined

    const stop =
      interrupt === undefined || interrupt === "integration"
        ? Effect.void
        : h.send(terminal, { keys: direct ?? interrupt.keys }).pipe(
            Effect.catchIf(
              (e) => e.code !== "unreachable",
              () => Effect.void,
            ),
          )

    const seesStop = interrupt === "integration" ? undefined : interrupt?.stopped
    const question = interrupt === "integration" ? undefined : interrupt?.question

    const endOnScreen = (execution: number) =>
      seesStop === undefined
        ? Effect.void
        : h.read(terminal, 0).pipe(
            Effect.map(seesStop),
            Effect.orElseSucceed(() => false),
            Effect.repeat({ until: (stopped) => stopped, schedule: STARTUP_DIALOG_POLL }),
            Effect.andThen(sessionStore.closeExecution(session.id, execution, "interrupted")),
            Effect.forkScoped,
          )

    const page =
      question === undefined || dialog === undefined || dialog.count < 2
        ? Effect.undefined
        : h.read(terminal, 0).pipe(
            Effect.map((screen) => question(screen, dialog.count)),
            Effect.orElseSucceed(() => undefined),
          )

    const stopPastQuestion = (execution: number, first: number) =>
      (session.status !== "blocked" && dialog === undefined) || interrupt === undefined || interrupt === "integration"
        ? Effect.void
        : Effect.gen(function* () {
            let current = first

            const advance = Effect.gen(function* () {
              const dismissed = dialog !== undefined && (yield* dialog.closed)
              const seen = dismissed ? undefined : yield* agentState(h, terminal)
              const interruptTurn = dismissed || seen === "working"

              if (!interruptTurn) {
                if (dialog === undefined) return seen !== "blocked"

                if (current >= dialog.count) return false
                const now = yield* page

                if (now === undefined || now <= current) return false
                current = now
              }

              if ((yield* sessionStore.openExecution(session.id)) !== execution) return true
              yield* stop

              return interruptTurn
            })

            yield* advance.pipe(Effect.repeat({ until: (done) => done, schedule: QUESTION_POLL }))
          }).pipe(Effect.ignore, Effect.forkScoped)

    const open = yield* sessionStore.openExecution(session.id)

    if (actor !== undefined && open !== undefined)
      yield* Ref.set((yield* track(session.id)).interruptedBy, { execution: open, actor })

    if (open === undefined) {
      yield* stop

      return false
    }

    const clear = yield* typed.clearAfterInterrupt(h, session, terminal, open)

    const ended = Effect.map(
      sessionStore.latestReply(session.id),
      (last) =>
        last?.executionId === open &&
        (last.outcome === "completed" || last.outcome === "failed" || last.outcome === "interrupted"),
    )

    if (interrupt === "integration") yield* inbox.interrupt(session.id, open)

    const first = yield* page

    const stopped = yield* awaitEvent(
      stop.pipe(
        Effect.andThen(closed || direct !== undefined ? Effect.void : stopPastQuestion(open, first ?? 1)),
        Effect.andThen(endOnScreen(open)),
        Effect.andThen(ended),
        Effect.map((done) => (done ? Option.some(true) : Option.none())),
      ),
      (event) =>
        Effect.succeed(
          (event.type === "session.execution.completed" ||
            event.type === "session.execution.failed" ||
            event.type === "session.execution.interrupted") &&
            event.data.sessionId === session.id &&
            event.data.executionId === open
            ? Option.some(true)
            : Option.none(),
        ),
      STOP_WAIT,
      ended,
    ).pipe(Effect.provideService(Bus.Service, bus))

    if (stopped) yield* clear

    return stopped
  }, Effect.scoped)

  const launched = Effect.fn("Executions.launched")(function* (
    h: Runtime,
    session: SessionRow,
    terminal: Terminal,
    execution: number,
    first: string,
  ) {
    const adapter = yield* harnesses.get(harnessIdOf(session))
    const process = (yield* sessionStore.getSession(session.id))?.process?.id
    const { answer, takesFirstMessage } = yield* typed.startup(h, terminal, adapter, session.id, process)
    const typedFirst = yield* Ref.make(takesFirstMessage === undefined)

    const typeFirst = Effect.gen(function* () {
      if ((yield* Ref.get(typedFirst)) || takesFirstMessage === undefined || !(yield* takesFirstMessage)) return
      yield* Ref.set(typedFirst, true)
      yield* typed.type(h, session.id, terminal, first)
    })

    const taken = Effect.gen(function* () {
      if (yield* sessionStore.executionTaken(session.id)) return true

      return (yield* sessionStore.openExecution(session.id)) !== execution
    })

    const seenRunning = yield* Ref.make(false)

    const running = Effect.tap(alive(h, terminal), (up) => (up ? Ref.set(seenRunning, true) : Effect.void))

    const gone = Effect.gen(function* () {
      const row = yield* sessionStore.getSession(session.id)

      if (row?.process?.id !== process || (yield* running)) return Option.none<Pickup>()
      const started = (yield* Ref.get(seenRunning)) || (row?.process?.readyAt ?? null) !== null

      if (!started) return Option.none<Pickup>()

      return Option.some((yield* taken) ? Pickup.Taken() : Pickup.Exited())
    })

    const exitedHere = (event: BusEvent) =>
      event.type === "terminal.exited" && event.data.runtime === h.id && sameTerminal(event.data.terminal, terminal)

    const signalExit = Effect.flatMap(sessionStore.processesAt(h.id, terminal), (processes) =>
      Effect.asVoid(bus.publish(TerminalExited, { runtime: h.id, terminal, processes })),
    )

    const exited = Effect.flatMap(bus.subscribe(), (subscription) =>
      awaitOn(
        subscription,
        gone,
        (event) => (exitedHere(event) ? gone : Effect.succeedNone),
        READY_TIMEOUT,
        Effect.never,
      ),
    ).pipe(Effect.tap(() => signalExit))

    const took = yield* taken.pipe(
      Effect.tap((done) => (done ? Effect.void : Effect.all([answer, typeFirst, running], { discard: true }))),
      Effect.repeat({ until: (done) => done, schedule: STARTUP_DIALOG_POLL }),
      Effect.timeoutOrElse({ duration: READY_TIMEOUT, orElse: () => Effect.succeed(false) }),
      Effect.map((done) => (done ? Pickup.Taken() : undefined)),
      Effect.raceFirst(exited),
    )

    if (took !== undefined) return took
    const shows = yield* screen.lastLinesOrHint(h, terminal, session)
    const notReady = pulls(adapter) && (yield* sessionStore.readyAt(session.id)) === undefined

    const message = notReady
      ? `${notReadyMessage(adapter)}${shows}`
      : `${sessionLabel(session)} reported nothing to vibest within ${Duration.toSeconds(READY_TIMEOUT)} s: ${adapter.binary} may be signed out, or its hooks did not run; then vibest does not see its turns end and does not check its tool calls${shows}`

    yield* sessionStore.closeExecution(session.id, execution, "not_started", { failure: { message } })

    if (notReady) return yield* new NotReady({ sessionId: session.id, message })

    return Pickup.NotStarted({ message })
  }, Effect.scoped)

  const awaitCandidate = Effect.fn("Executions.awaitCandidate")(function* (
    h: Runtime,
    terminal: Terminal,
    adapter: HarnessDefinition,
    session: SessionRow,
    process: number,
  ) {
    const subscription = yield* bus.subscribe()

    const gone = alive(h, terminal).pipe(
      Effect.orElseSucceed(() => true),
      Effect.map((up) => (up ? Option.none<true>() : Option.some(true as const))),
    )

    const exited = awaitOn(
      subscription,
      Effect.succeedNone,
      (event) =>
        event.type === "terminal.exited" && event.data.runtime === h.id && sameTerminal(event.data.terminal, terminal)
          ? gone
          : Effect.succeedNone,
      READY_TIMEOUT,
      Effect.never,
    ).pipe(
      Effect.andThen(screen.lastLines(h, terminal, session)),
      Effect.flatMap((shows) =>
        Effect.fail(new SessionLaunchFailed({ message: `${adapter.binary} exited before it was ready${shows}` })),
      ),
    )

    return yield* awaitReady(h, terminal, adapter, session.id, process).pipe(Effect.raceFirst(exited))
  }, Effect.scoped)

  return { awaitCandidate, interruptAgent, launched }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Executions") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [SessionStore.node, Harnesses.node, Bus.node, SessionLive.node, Inbox.node, Typed.node, Screen.node],
})
