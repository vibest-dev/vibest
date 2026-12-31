import type { Harness } from "@vibest/plugin/builtin"
import { sessionLabel, SessionId } from "@vibest/schema/id"
import { ProcessEvent } from "@vibest/schema/process-event"
import { SessionEvent } from "@vibest/schema/session-event"
import { canonicalTarget } from "@vibest/schema/terminal"
import { Text } from "@vibest/schema/text"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Duration, Effect, Fiber, Layer, Option, Predicate, Ref, Schema } from "effect"

import { type BoundProcess, Bus, RuntimeChanged, TerminalExited, TerminalState } from "../bus.ts"
import {
  type SessionRow,
  sessionEnded,
  harnessIdOf,
  runtimeOf,
  terminalOf,
  exitedAt,
  executionStateOf,
  executionStartedAt,
  archived,
} from "../database/rows.ts"
import { Harnesses, pulls } from "../harness/registry.ts"
import { Identity } from "../identity.ts"
import { Inbox } from "../inbox.ts"
import { InboxStore } from "../inbox/store.ts"
import { Plugins } from "../plugin.ts"
import * as Reactor from "../reactor.ts"
import { fromUser } from "../runtime/batch.ts"
import { Processes } from "../runtime/processes.ts"
import { agentState, alive, Runtimes, stateOf } from "../runtime/registry.ts"
import { Secret } from "../secret/secret.ts"
import { Archive } from "./archive.ts"
import { Delivery } from "./delivery.ts"
import { Exits } from "./exits.ts"
import { Launcher } from "./launcher.ts"
import { SessionLive } from "./live.ts"
import { SessionLocks } from "./locks.ts"
import * as PlanReview from "./plan-review.ts"
import { SessionRequests } from "./requests.ts"
import { RunCoordinator } from "./run-coordinator.ts"
import { Screen } from "./screen.ts"
import { Sends } from "./sends.ts"
import { SessionStore } from "./store.ts"
import { EXECUTION_ENDED } from "./transition.ts"
import { CONFIRM_TIMEOUT, confirmLeft, oncePainted, READY_TIMEOUT, shows } from "./typed.ts"

export * as Reconcile from "./reconcile.ts"

export const START_TIMEOUT = Duration.seconds(120)

const PULL_LAUNCH_TIMEOUT = Duration.seconds(65)

const REQUEST_GRACE = Duration.seconds(3)

const NO_EXECUTION = 0

const ASKED_MAX = 200

const quoted = (what: string, text: string) => {
  const line = text.replace(/\s+/g, " ").trim()

  return line === "" ? what : `${what} "${Text.cut(line, ASKED_MAX)}"`
}

const hhmm = (at: number) => {
  const date = new Date(at)

  return [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":")
}

const askedLine = (asks: Harness.HarnessAsks, redact: (text: string) => string) => {
  if (asks.type === "permission") {
    const { action, detail } = asks.permission

    return quoted(asks.toolName, redact(action === "command" ? detail : asks.subject))
  }

  if (asks.form.metadata.kind === "plan") return "a yes to its plan"
  const [first] = asks.form.fields

  return quoted("question", redact(first?.description ?? first?.title ?? asks.form.title))
}

export const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const self = yield* Identity.Service
  const inboxStore = yield* InboxStore.Service
  const runtimes = yield* Runtimes.Service
  const plugins = yield* Plugins.Service
  const harnesses = yield* Harnesses.Service
  const inbox = yield* Inbox.Service
  const processes = yield* Processes.Service
  const sessionLive = yield* SessionLive.Service
  const { track } = sessionLive
  const locks = yield* SessionLocks.Service
  const delivery = yield* Delivery.Service
  const planReview = yield* PlanReview.make
  const exits = yield* Exits.Service
  const screen = yield* Screen.Service
  const requests = yield* SessionRequests.Service
  const secrets = yield* Secret.Service
  const { finishArchive } = yield* Archive.Service
  const { notice, closeWithNotice, republish, inherited } = yield* Launcher.Service
  const scope = yield* Effect.scope
  const reactor = yield* Reactor.make
  const { locked } = locks
  const logged = Reactor.logFailure

  const live = (session: SessionRow) => runtimes.route(runtimeOf(session))

  const confirmTimeout = (session: SessionRow | undefined) => {
    if (session === undefined || session.process === null) return Effect.succeed(CONFIRM_TIMEOUT)
    const adapter = harnesses.find(harnessIdOf(session))

    const firstTimeout = pulls(adapter)
      ? PULL_LAUNCH_TIMEOUT
      : adapter?.takesFirstMessage !== undefined
        ? READY_TIMEOUT
        : undefined

    return firstTimeout === undefined
      ? Effect.succeed(CONFIRM_TIMEOUT)
      : Effect.map(sessionStore.launchExecution(session.id, session.process.id), (first) =>
          first === undefined ? CONFIRM_TIMEOUT : firstTimeout,
        )
  }

  const forgetIfDone = (id: SessionId) =>
    locks.withLock(id)(
      Effect.gen(function* () {
        if (!sessionEnded(yield* sessionStore.getSession(id))) return
        yield* reactor.cancel(`miss:${id}`)
        yield* reactor.cancel(`claim:${id}`)
        yield* reactor.cancel(`blocked:${id}`)
        yield* reactor.cancel(`stuck:${id}`)
        yield* sessionLive.forget(id)
        yield* planReview.watch(id, undefined)
      }),
    )

  const told = new WeakSet<Harness.HarnessAsks>()

  const tellBlocked = (id: SessionId, execution: number | undefined, since: string) =>
    Effect.gen(function* () {
      const session = yield* sessionStore.getSession(id)

      if (session?.status !== "blocked" || (yield* sessionStore.openExecution(id)) !== execution) return
      const [request] = yield* requests.list(id)

      if (request === undefined ? execution === undefined : told.has(request)) return

      if (request !== undefined) told.add(request)

      yield* notice(
        session,
        request === undefined
          ? `${sessionLabel(session)} (${harnessIdOf(session)}) is reported blocked by its terminal runtime since ${since}`
          : `${sessionLabel(session)} waits for the user since ${since}: ${askedLine(request, secrets.redact)}. Only the user can answer, in its pane or in the app.`,
      )
    })

  const failStuck = (id: SessionId, execution: number) =>
    Effect.gen(function* () {
      const session = yield* sessionStore.getSession(id)
      const terminal = session === undefined ? undefined : terminalOf(session)?.target

      if (session === undefined || terminal === undefined || (yield* sessionStore.openExecution(id)) !== execution)
        return

      const h = yield* live(session)
      const planWaits = harnesses.find(harnessIdOf(session))?.planWaits

      if (stateOf(yield* agentState(h, terminal)) !== "blocked") return

      if (planWaits !== undefined && (yield* shows(h, terminal, planWaits))) return
      const since = hhmm(yield* Clock.currentTimeMillis)
      const message = `${sessionLabel(session)} (${harnessIdOf(session)}) is reported blocked by its terminal runtime since ${since}; its run failed`
      yield* sessionStore.setStatus(id, "blocked")
      yield* closeWithNotice(session, execution, "failed", { message }, message)
    })

  const check = Effect.fn("Reconcile.check")(function* (id: SessionId, bound?: number) {
    const session = yield* sessionStore.getSession(id)

    if (
      !session ||
      archived(session) ||
      session.process === null ||
      (session.process.placedAt === null && !inherited(id, session.process.id)) ||
      (bound !== undefined && session.process.id !== bound)
    )
      return

    if (yield* sessionStore.sessionMoving(session.id)) return
    const open = executionStateOf(session) === "open"

    if (!open && exitedAt(session) !== null) return
    const routed = yield* live(session).pipe(Effect.option)

    if (Option.isNone(routed)) return yield* live(session)
    const h = routed.value
    const terminal = terminalOf(session)?.target
    const execution = open ? yield* sessionStore.openExecution(id) : undefined
    const r = yield* track(id)

    const maybe =
      terminal === undefined ? Option.some("absent" as const) : yield* agentState(h, terminal).pipe(Effect.option)

    if (Option.isNone(maybe)) return
    const seen = maybe.value
    const reportedPid = session.process?.pid
    const liveness = Predicate.isNumber(reportedPid) ? yield* processes.liveness(reportedPid) : "unknown"
    const pidExited = liveness === "exited"
    const state = pidExited || stateOf(seen) === "unknown" ? undefined : stateOf(seen)

    if (state === "blocked" || session.status === "blocked") yield* Ref.set(r.blockedAt, yield* Clock.currentTimeMillis)

    const planWaits = harnesses.find(harnessIdOf(session))?.planWaits
    const planShown = terminal === undefined || planWaits === undefined ? undefined : shows(h, terminal, planWaits)

    const held =
      state === "blocked" &&
      session.status !== "blocked" &&
      (yield* sessionStore.unattended(id)) !== undefined &&
      (execution !== undefined || (!open && planShown !== undefined && (yield* oncePainted(planShown))))

    if (state !== undefined && !held && session.status !== state) yield* sessionStore.setStatus(session.id, state)
    yield* planReview.watch(id, state !== "blocked" || open ? undefined : planShown)

    const exited =
      state === undefined &&
      (yield* Effect.gen(function* () {
        const terminalRunning = terminal !== undefined && (yield* alive(h, terminal))

        return pidExited || (liveness !== "alive" && !terminalRunning)
      }))

    if (state === undefined) {
      if (exited) return yield* exits.recordExit(h, session, execution)

      if (!(yield* Ref.getAndSet(r.launchRechecked, true)))
        yield* reactor.arm(`launch:${id}`, START_TIMEOUT, checkSession(id))
    } else yield* Ref.set(r.launchRechecked, false)

    const adapter = yield* harnesses.get(harnessIdOf(session))

    if (!adapter.ownHarnessSessionId && h.harnessSessionId !== undefined && terminal !== undefined) {
      const sessionId = yield* h.harnessSessionId(terminal).pipe(Effect.catch(() => Effect.succeed(null)))

      if (sessionId !== null && sessionId !== (session.process?.harnessSessionId ?? null))
        yield* sessionStore.noteConversation(id, sessionId)
    }

    if (state !== "blocked") yield* Ref.set(r.blockedNotified, undefined)
    else if (held) {
      if (execution !== undefined && (yield* Ref.getAndSet(r.blockedNotified, execution)) !== execution)
        yield* reactor.arm(`stuck:${id}`, REQUEST_GRACE, locked(id)(failStuck(id, execution)))
    } else if (
      (yield* Ref.getAndSet(r.blockedNotified, execution ?? NO_EXECUTION)) !== (execution ?? NO_EXECUTION) &&
      (yield* sessionStore.creatorOf(session.id)) !== undefined
    ) {
      const tell = tellBlocked(id, execution, hhmm(yield* Clock.currentTimeMillis))

      if ((open && adapter.request === undefined) || (yield* requests.list(id)).length > 0) yield* tell
      else yield* reactor.arm(`blocked:${id}`, REQUEST_GRACE, locked(id)(tell))
    }

    if (!open) return yield* delivery.wake(id)

    const verdict = yield* sessionStore.observeExecution(id, {
      type: "observed",
      needsReady: pulls(adapter),
      blockedAt: yield* Ref.get(r.blockedAt),
      at: yield* Clock.currentTimeMillis,
      confirmWithin: Duration.toMillis(yield* confirmTimeout(session)),
    })

    if (verdict.kind === "expired") {
      const handed = yield* inboxStore.handedIn(id, verdict.execution)

      if (handed.length > 0 && handed.every((row) => fromUser(row) && adapter.unreported?.includes(row.text.trim())))
        return yield* sessionStore.closeExecution(id, verdict.execution, "completed")

      const message = yield* notStarted(session)

      yield* closeWithNotice(session, verdict.execution, "not_started", { message }, message)

      return
    }

    if (verdict.kind === "watching" && verdict.due !== undefined)
      yield* reactor.arm(`miss:${id}`, Duration.millis(verdict.due.after), checkSession(id))
  })

  const checkSession = (id: SessionId, bound?: number): Effect.Effect<unknown, unknown> => locked(id)(check(id, bound))

  const checkLocked = Effect.fn("Reconcile.check")((id: SessionId, bound?: number): Effect.Effect<void> =>
    logged(`check ${id}`)(checkSession(id, bound)),
  )

  const wakes = yield* RunCoordinator.make<SessionId, number | undefined>({
    drain: checkLocked,
    merge: (pending, next) => (pending === undefined || next === undefined ? undefined : Math.max(pending, next)),
  })

  const onTerminal = (processes: ReadonlyArray<BoundProcess>) =>
    Effect.forEach(processes, ({ sessionId, process }) => wakes.wake(sessionId, process), {
      discard: true,
    })

  const closeLeftShells = (where: "all" | { readonly runtime: string }) =>
    Effect.gen(function* () {
      for (const h of yield* runtimes.all) {
        if (h.sessionTerminals === undefined || (where !== "all" && h.id !== where.runtime)) continue
        const found = yield* h.sessionTerminals().pipe(Effect.orElseSucceed(() => []))

        yield* Effect.forEach(
          found.filter((left) => Schema.is(SessionId)(left.sessionId)),
          (left) =>
            locked(SessionId.make(left.sessionId))(
              Effect.gen(function* () {
                const process = (yield* sessionStore.getSession(SessionId.make(left.sessionId)))?.process

                if (process === undefined || process === null) return

                if (
                  process.endedAt === null &&
                  (process.terminal === null ||
                    (process.runtime === h.id && canonicalTarget(process.terminal) === canonicalTarget(left.terminal)))
                )
                  return
                yield* left.close
              }),
            ).pipe(logged(`close left terminal of ${left.sessionId}`)),
          { concurrency: 8, discard: true },
        )
      }
    })

  let reconciles = 0

  const reconcile = (where: "all" | { readonly runtime: string }) =>
    Effect.gen(function* () {
      const here = (yield* sessionStore.listSessions()).filter(
        (row) => where === "all" || runtimeOf(row) === where.runtime,
      )

      const rows = here.filter((row) => !archived(row) && (exitedAt(row) === null || executionStateOf(row) === "open"))

      const archiving = here.filter((row) => archived(row) && exitedAt(row) === null && terminalOf(row) !== null)
      yield* Effect.forEach(archiving, (row) => finishArchive(row.id), { concurrency: 8, discard: true })
      yield* closeLeftShells(where)
      yield* Effect.log(`reconcile ${where === "all" ? "all" : where.runtime}: ${rows.length} live sessions`)
      yield* Effect.forEach(
        rows.map((row) => row.id),
        (id) => checkLocked(id),
        {
          concurrency: 8,
          discard: true,
        },
      )
      reconciles++
    })

  const endStrays = Effect.gen(function* () {
    for (const stray of yield* sessionStore.strayProcesses) {
      if (!inherited(stray.sessionId, stray.process)) continue
      const terminal = stray.terminal

      const closed =
        terminal === null ||
        (yield* runtimes.route(stray.runtime).pipe(
          Effect.flatMap((h) => h.close(terminal)),
          Effect.as(true),
          Effect.catch((e) => Effect.succeed(Predicate.isTagged(e, "RuntimeError") && e.code === "not_found")),
        ))

      if (!closed) continue
      yield* sessionStore.endOther(
        stray.sessionId,
        stray.process,
        stray.candidate ? "launch_failed" : "handoff",
        stray.candidate ? "vibestd restarted before the handoff finished" : undefined,
      )
    }
  })

  const checkFailed = (id: SessionId) =>
    Effect.forkIn(locked(id, true)(check(id)).pipe(logged(`check ${id}`)), scope).pipe(Effect.asVoid)

  const notStarted = (session: SessionRow, batch = "") =>
    Effect.gen(function* () {
      const terminal = terminalOf(session)?.target
      const routed = yield* live(session).pipe(Effect.option)

      const shows =
        terminal === undefined || Option.isNone(routed)
          ? ""
          : yield* screen.lastLinesOrHint(routed.value, terminal, session)

      return `${sessionLabel(session)} did not start the execution it was sent; it takes queued messages again${batch}${shows}`
    })

  const claimExpiry = (id: SessionId): Effect.Effect<unknown, unknown> =>
    Effect.gen(function* () {
      if (yield* sessionLive.isCompacting(id)) return
      const session = yield* sessionStore.getSession(id)

      if (session === undefined || !inbox.pulls(harnessIdOf(session)) || executionStateOf(session) === "open") return

      if ((yield* inboxStore.claimed(id)).length > 0)
        yield* sessionStore.expireClaim(
          id,
          yield* notStarted(session, " (the batch it was sent waits for its next take, or for its late start)"),
        )
    })

  const armClaim = (id: SessionId) => reactor.arm(`claim:${id}`, CONFIRM_TIMEOUT, claimExpiry(id))

  const compaction = (id: SessionId, running: boolean) =>
    sessionLive.setCompacting(id, running).pipe(Effect.andThen(running ? Effect.void : armClaim(id)))

  const armClaims = Effect.gen(function* () {
    for (const id of yield* inboxStore.claimants) yield* armClaim(id)
  })

  yield* reactor.on([SessionEvent.InboxDeliveryStarted], (event) =>
    event.data.executionId === undefined ? armClaim(SessionId.make(event.data.sessionId)) : Effect.void,
  )
  yield* reactor.on(EXECUTION_ENDED, (event) =>
    Effect.gen(function* () {
      if ((yield* inboxStore.claimed(event.data.sessionId)).length > 0)
        yield* armClaim(SessionId.make(event.data.sessionId))
    }),
  )
  yield* reactor.on(
    [SessionEvent.ExecutionCompleted, SessionEvent.ExecutionInterrupted, SessionEvent.ExecutionUnresolved],
    (event) =>
      Effect.gen(function* () {
        const id = SessionId.make(event.data.sessionId)
        const session = yield* sessionStore.getSession(id)

        if (session === undefined || harnesses.find(harnessIdOf(session))?.planWaits === undefined) return

        if (session.status === "blocked" || (yield* sessionStore.unattended(id)) !== undefined) yield* checkSession(id)
      }),
  )
  yield* reactor.on([SessionEvent.ExecutionFailed], (event) => checkFailed(SessionId.make(event.data.sessionId)))
  yield* reactor.on([ProcessEvent.Ready], (event) =>
    Effect.gen(function* () {
      const id = SessionId.make(event.data.sessionId)
      const session = yield* sessionStore.getSession(id)

      if (session === undefined || !pulls(harnesses.find(harnessIdOf(session)))) return
      const launch = yield* sessionStore.launchExecution(id, event.data.processId)

      if (launch === undefined) return
      yield* reactor.arm(`miss:${id}`, PULL_LAUNCH_TIMEOUT, checkSession(id))
    }),
  )
  yield* reactor.on([SessionEvent.InboxDelivered], (event) =>
    Effect.gen(function* () {
      const id = SessionId.make(event.data.sessionId)
      const wait = yield* confirmTimeout(yield* sessionStore.getSession(id))
      yield* reactor.arm(`miss:${id}`, wait, checkSession(id))
    }),
  )
  yield* reactor.on([SessionEvent.InboxEnqueued], (event) =>
    Effect.gen(function* () {
      const id = SessionId.make(event.data.sessionId)
      const session = yield* sessionStore.getSession(id)

      if (session === undefined || executionStateOf(session) !== "open" || (yield* sessionStore.executionTaken(id)))
        return

      if (!(yield* inboxStore.hasPendingSend(id))) return

      const wait = yield* confirmTimeout(session)
      const since = Math.max(executionStartedAt(session), session.process?.readyAt ?? 0)
      const left = confirmLeft(since, yield* Clock.currentTimeMillis, wait)
      yield* reactor.arm(`miss:${id}`, Duration.millis(Math.max(left, 0)), checkSession(id))
    }),
  )
  yield* reactor.on([TerminalState], (event) => onTerminal(event.data.processes))
  yield* reactor.on([TerminalExited], (event) => onTerminal(event.data.processes))
  yield* reactor.on([ProcessEvent.Ended], (event) => forgetIfDone(SessionId.make(event.data.sessionId)))
  yield* reactor.on([ProcessEvent.Ended], (event) =>
    Effect.gen(function* () {
      const left = yield* sessionStore.leftTerminal(event.data.sessionId, event.data.processId)

      if (left === undefined) return
      const h = yield* runtimes.route(left.runtime)
      yield* h.close(left.target).pipe(
        Effect.catchIf(
          (e) => e.code === "not_found",
          () => Effect.void,
        ),
      )
    }),
  )
  yield* reactor.on([RuntimeChanged], (event) =>
    event.data.environmentId === self.id && event.data.status === "online"
      ? republish().pipe(Effect.andThen(reconcile({ runtime: event.data.runtime })))
      : Effect.void,
  )

  const first = yield* Effect.forkIn(
    plugins.settled.pipe(
      Effect.andThen(endStrays),
      Effect.andThen(armClaims),
      Effect.andThen(republish()),
      Effect.andThen(reconcile("all")),
      logged("reconcile"),
    ),
    scope,
  )

  return {
    check: checkLocked,
    compaction,
    firstDone: Effect.asVoid(Fiber.await(first)),
    reconciles: Effect.sync(() => reconciles),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Reconcile") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Plugins.node,
    Archive.node,
    Bus.node,
    SessionStore.node,
    InboxStore.node,
    Delivery.node,
    Exits.node,
    Harnesses.node,
    Identity.node,
    Inbox.node,
    Launcher.node,
    Processes.node,
    Runtimes.node,
    Screen.node,
    Secret.node,
    Sends.node,
    SessionLive.node,
    SessionLocks.node,
    SessionRequests.node,
  ],
})
