import { sessionLabel } from "@vibest/schema/id"
import { ProcessEvent } from "@vibest/schema/process-event"
import { SessionEvent } from "@vibest/schema/session-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Duration, Effect, Layer, Option, Predicate, Ref } from "effect"

import { type BoundProcess, Bus, RuntimeReset, TerminalExited, TerminalState } from "../bus.ts"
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
import { Harnesses } from "../harness/registry.ts"
import { Inbox } from "../inbox.ts"
import { InboxStore } from "../inbox/store.ts"
import * as Reactor from "../reactor.ts"
import { Processes } from "../runtime/processes.ts"
import {
  agentState,
  alive,
  reportedWhenUnknown,
  Runtimes,
  screenTail,
  stateOf,
  terminalShows,
} from "../runtime/registry.ts"
import { Archive } from "./archive.ts"
import { Delivery } from "./delivery.ts"
import { CONFIRM_TIMEOUT, HOOK_GRACE } from "./executions.ts"
import { Exits } from "./exits.ts"
import { Launcher } from "./launcher.ts"
import { SessionLive } from "./live.ts"
import { SessionLocks } from "./locks.ts"
import { RunCoordinator } from "./run-coordinator.ts"
import { SessionStore } from "./store.ts"

export * as Reconcile from "./reconcile.ts"

export { HOOK_GRACE }

export const START_TIMEOUT = Duration.seconds(120)

export const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const inboxStore = yield* InboxStore.Service
  const runtimes = yield* Runtimes.Service
  const harnesses = yield* Harnesses.Service
  const inbox = yield* Inbox.Service
  const processes = yield* Processes.Service
  const sessionLive = yield* SessionLive.Service
  const { track } = sessionLive
  const locks = yield* SessionLocks.Service
  const { deliverQueued } = yield* Delivery.Service
  const exits = yield* Exits.Service
  const { finishArchive } = yield* Archive.Service
  const { notice, republish, inherited } = yield* Launcher.Service
  const scope = yield* Effect.scope
  const reactor = yield* Reactor.make
  const { locked } = locks
  const logged = Reactor.logFailure

  const live = (session: SessionRow) => runtimes.route(runtimeOf(session))

  const forgetIfDone = (id: string) =>
    locks.withLock(id)(
      Effect.gen(function* () {
        if (!sessionEnded(yield* sessionStore.getSession(id))) return
        yield* reactor.cancel(`grace:${id}`)
        yield* reactor.cancel(`miss:${id}`)
        yield* reactor.cancel(`claim:${id}`)
        yield* sessionLive.forget(id)
      }),
    )

  const check = Effect.fn("Reconcile.check")(function* (id: string, bound?: number) {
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

    if (state !== undefined && session.status !== state) yield* sessionStore.setStatus(session.id, state)

    const exited =
      state === undefined &&
      (yield* Effect.gen(function* () {
        const terminalRunning = terminal !== undefined && (yield* alive(h, terminal))

        return pidExited || (liveness !== "alive" && !terminalRunning)
      }))

    if (state === undefined) {
      if (exited) {
        yield* Effect.logWarning("DBG exit", { id, reportedPid, liveness, seen: JSON.stringify(seen), terminal: JSON.stringify(terminal) })
        globalThis.console.error("DBG ps", new TextDecoder().decode((globalThis as any).Bun?.spawnSync(["ps", "-eo", "pid,ppid,pgid,stat,etime,args"]).stdout))
        return yield* exits.recordExit(h, session, execution)
      }

      if (!(yield* Ref.getAndSet(r.launchRechecked, true)))
        yield* reactor.arm(`launch:${id}`, START_TIMEOUT, checkSession(id))
    } else yield* Ref.set(r.launchRechecked, false)

    const adapter = yield* harnesses.get(harnessIdOf(session))

    if (!adapter.ownSessionId && h.session !== undefined && terminal !== undefined) {
      const sessionId = yield* h.session(terminal).pipe(Effect.catch(() => Effect.succeed(null)))

      if (sessionId !== null && sessionId !== (session.process?.harnessSessionId ?? null))
        yield* sessionStore.noteConversation(id, sessionId)
    }

    const s = stateOf(reportedWhenUnknown(state ?? "unknown", session.status)) ?? "unknown"

    if (!open) {
      if (s !== "working" && s !== "blocked") yield* deliverQueued(h, session, terminal)

      return
    }

    const worked = yield* sessionStore.executionTaken(id)
    const idle = s === "idle"
    const ended = idle && worked
    const now = yield* Clock.currentTimeMillis
    const readyAt = session.process?.readyAt ?? null
    const awaitingReady = adapter.ready === "integration" && readyAt === null
    const unconfirmed = Duration.toMillis(CONFIRM_TIMEOUT) - (now - Math.max(executionStartedAt(session), readyAt ?? 0))

    const unstarted = !worked && idle && !awaitingReady

    if (unstarted && unconfirmed <= 0) {
      if (execution === undefined) return
      const message = yield* notStarted(session)

      if (yield* sessionStore.closeExecution(id, execution, "not_started", { failure: { message }, notice: message }))
        yield* deliverQueued(h, { ...session, openExecution: null }, terminal)

      return
    }

    if (unstarted) yield* reactor.arm(`miss:${id}`, Duration.millis(unconfirmed), checkSession(id))

    if (s === "blocked") {
      if (
        (yield* Ref.getAndSet(r.blockedNotified, execution)) !== execution &&
        (yield* sessionStore.creatorOf(session.id)) !== undefined
      ) {
        const since = new Date(yield* Clock.currentTimeMillis)
        const hhmm = [since.getHours(), since.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":")
        yield* notice(
          session,
          `${sessionLabel(session)} (${harnessIdOf(session)}) is reported blocked by its terminal runtime since ${hhmm}`,
        )
      }

      return
    }

    yield* Ref.set(r.blockedNotified, undefined)

    if (!ended || execution === undefined) return yield* Ref.set(r.idleSeen, undefined)

    const before = yield* Ref.get(r.idleSeen)
    const idleSince = before?.execution === execution ? before.at : now
    yield* Ref.set(r.idleSeen, { execution, at: idleSince })
    const grace = Duration.toMillis(HOOK_GRACE) - (now - idleSince)

    if (grace > 0) return yield* reactor.arm(`grace:${id}`, Duration.millis(grace), checkSession(id))

    const failure = `its terminal runtime reported it idle and no execution-end hook came within ${Duration.format(HOOK_GRACE)}`
    yield* sessionStore.closeExecution(id, execution, "lost", {
      failure: { message: failure },
      notice: `${sessionLabel(session)} ended its execution with an error: ${failure}`,
    })
  })

  const checkSession = (id: string, bound?: number): Effect.Effect<unknown, unknown> => locked(id)(check(id, bound))

  const checkLocked = Effect.fn("Reconcile.check")((id: string, bound?: number): Effect.Effect<void> =>
    logged(`check ${id}`)(checkSession(id, bound)),
  )

  const wakes = yield* RunCoordinator.make<string, number | undefined>({
    drain: checkLocked,
    merge: (pending, next) => (pending === undefined || next === undefined ? undefined : Math.max(pending, next)),
  })

  const onTerminal = (processes: ReadonlyArray<BoundProcess>) =>
    Effect.forEach(processes, ({ sessionId, process }) => wakes.wake(sessionId, process), { discard: true })

  let reconciles = 0

  const reconcile = (where: "all" | { readonly runtime: string }) =>
    Effect.gen(function* () {
      const here = (yield* sessionStore.listSessions()).filter(
        (row) => where === "all" || runtimeOf(row) === where.runtime,
      )

      const rows = here.filter((row) => !archived(row) && (exitedAt(row) === null || executionStateOf(row) === "open"))

      const archiving = here.filter((row) => archived(row) && exitedAt(row) === null && terminalOf(row) !== null)
      yield* Effect.forEach(archiving, (row) => finishArchive(row.id), { concurrency: 8, discard: true })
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

  const checkFailed = (id: string) =>
    Effect.forkIn(locked(id, true)(check(id)).pipe(logged(`check ${id}`)), scope).pipe(Effect.asVoid)

  const notStarted = (session: SessionRow) =>
    Effect.gen(function* () {
      const terminal = terminalOf(session)?.target
      const routed = yield* live(session).pipe(Effect.option)

      const shows =
        terminal === undefined || Option.isNone(routed)
          ? ""
          : terminalShows(session.id, yield* screenTail(routed.value, terminal))

      return `${sessionLabel(session)} did not start the execution it was sent; it is idle and takes queued messages again (if it starts late, that reply is not collected)${shows}`
    })

  const claimExpiry = (id: string): Effect.Effect<unknown, unknown> =>
    Effect.gen(function* () {
      const session = yield* sessionStore.getSession(id)

      if (session === undefined || !inbox.pulls(harnessIdOf(session)) || executionStateOf(session) === "open") return

      if ((yield* inboxStore.claimed(id)).length > 0) yield* sessionStore.expireClaim(id, yield* notStarted(session))
    })

  const armClaim = (id: string) => reactor.arm(`claim:${id}`, CONFIRM_TIMEOUT, claimExpiry(id))

  const armClaims = Effect.gen(function* () {
    for (const id of yield* inboxStore.claimants) yield* armClaim(id)
  })

  yield* reactor.on([SessionEvent.InboxDelivering], (event) =>
    event.data.execution === undefined ? armClaim(event.data.sessionId) : Effect.void,
  )
  yield* reactor.on(
    [
      SessionEvent.ExecutionSucceeded,
      SessionEvent.ExecutionFailed,
      SessionEvent.ExecutionInterrupted,
      SessionEvent.ExecutionUnresolved,
    ],
    (event) =>
      Effect.gen(function* () {
        if ((yield* inboxStore.claimed(event.data.sessionId)).length > 0) yield* armClaim(event.data.sessionId)
      }),
  )
  yield* reactor.on([SessionEvent.ExecutionFailed], (event) => checkFailed(event.data.sessionId))
  yield* reactor.on([SessionEvent.InboxDelivered], (event) =>
    reactor.arm(`miss:${event.data.sessionId}`, CONFIRM_TIMEOUT, checkSession(event.data.sessionId)),
  )
  yield* reactor.on([SessionEvent.InboxEnqueued], (event) =>
    Effect.gen(function* () {
      const id = event.data.sessionId
      const session = yield* sessionStore.getSession(id)

      if (session === undefined || executionStateOf(session) !== "open" || (yield* sessionStore.executionTaken(id)))
        return

      if ((yield* inboxStore.pendingInbox(id)).length === 0) return

      const left = Duration.toMillis(CONFIRM_TIMEOUT) - ((yield* Clock.currentTimeMillis) - executionStartedAt(session))
      yield* reactor.arm(`miss:${id}`, Duration.millis(Math.max(left, 0)), checkSession(id))
    }),
  )
  yield* reactor.on([TerminalState], (event) => onTerminal(event.data.processes))
  yield* reactor.on([TerminalExited], (event) => onTerminal(event.data.processes))
  yield* reactor.on([ProcessEvent.Ended], (event) => forgetIfDone(event.data.sessionId))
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
  yield* reactor.on([RuntimeReset], (event) =>
    republish().pipe(Effect.andThen(reconcile({ runtime: event.data.runtime }))),
  )

  yield* Effect.forkIn(
    endStrays.pipe(
      Effect.andThen(armClaims),
      Effect.andThen(republish()),
      Effect.andThen(reconcile("all")),
      logged("reconcile"),
    ),
    scope,
  )

  return { check: checkLocked, reconciles: Effect.sync(() => reconciles) }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/Reconcile") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Archive.node,
    Bus.node,
    SessionStore.node,
    InboxStore.node,
    Delivery.node,
    Exits.node,
    Harnesses.node,
    Inbox.node,
    Launcher.node,
    Processes.node,
    Runtimes.node,
    SessionLive.node,
    SessionLocks.node,
  ],
})
