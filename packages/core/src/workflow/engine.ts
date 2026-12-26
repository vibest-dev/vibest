import { Forbidden, messageOf } from "@vibest/schema/error"
import type { Actor } from "@vibest/schema/event"
import { SessionId } from "@vibest/schema/id"
import { pageOf, type PageRequest } from "@vibest/schema/page"
import { ProcessEvent } from "@vibest/schema/process-event"
import { ProjectNotFound } from "@vibest/schema/project"
import { SessionEvent } from "@vibest/schema/session-event"
import { Text } from "@vibest/schema/text"
import { Workflow } from "@vibest/schema/workflow"
import { LayerNode } from "@vibest/util/layer-node"
import {
  Clock,
  Context,
  Duration,
  Effect,
  Fiber,
  FiberMap,
  FiberSet,
  Layer,
  Predicate,
  Result,
  Schema,
  Semaphore,
} from "effect"
import { Digest } from "effect/crypto"

import { Bus } from "../bus.ts"
import { archived } from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { identifierSequence } from "../identifier.ts"
import { InboxStore } from "../inbox/store.ts"
import { Plugins } from "../plugin.ts"
import { ProjectStore } from "../project/store.ts"
import * as Reactor from "../reactor.ts"
import { Drain } from "../runtime/drain.ts"
import { Secret } from "../secret/secret.ts"
import { defaultSessionName, Session } from "../session.ts"
import { HARNESS_EXITED } from "../session/exits.ts"
import { needsOf } from "../session/infos.ts"
import { unwrapped } from "../session/replies.ts"
import { requireSession, SessionStore } from "../session/store.ts"
import { WorkflowScript } from "./script.ts"
import type { End, KeyedStep, RunningStep, RunRow } from "./sql.ts"
import { WorkflowStore } from "./store.ts"
import { endMessage, type Options, optionsOf, type Task, taskOf, taskText, titleOf } from "./task.ts"

export * as WorkflowEngine from "./engine.ts"

const WORKING_MAX = 8
const AGENTS_MAX = 50
const IDLE_MAX = Duration.hours(24)

export const RELEASE_AFTER = Duration.seconds(5)

const REPLACED: ReadonlySet<string> = new Set(["restart", "handoff", "superseded"])

interface Place {
  readonly stepId: string
  readonly sessionId: SessionId
}

interface Started extends Options {
  readonly worktree?: SessionId
}

interface Helper {
  readonly options: unknown
  readonly tasks: "one" | "several"
  readonly turn: Semaphore.Semaphore
  place?: Place
}

const isPlace = (to: Place | Started): to is Place => "sessionId" in to

const decodeOutput = Schema.decodeSync(Schema.fromJsonString(Schema.Json))

const endOf = (row: { readonly output: string | null; readonly error: string | null }) => ({
  ...(row.output !== null && { output: decodeOutput(row.output) }),
  ...(row.error !== null && { error: row.error }),
})

export const make = Effect.gen(function* () {
  const bus = yield* Bus.Service
  const store = yield* WorkflowStore.Service
  const script = yield* WorkflowScript.Service
  const sessions = yield* Session.Service
  const sessionStore = yield* SessionStore.Service
  const inboxStore = yield* InboxStore.Service
  const projectStore = yield* ProjectStore.Service
  const plugins = yield* Plugins.Service
  const drain = yield* Drain.Service
  const secrets = yield* Secret.Service
  const digest = yield* Digest.Digest
  const nextId = yield* identifierSequence("ascending")
  const reactor = yield* Reactor.make
  const runs = yield* FiberMap.make<string>()
  const kept = new Set<string>()

  const newId = (prefix: string) =>
    Clock.currentTimeMillis.pipe(
      Effect.flatMap(nextId),
      Effect.map((id) => `${prefix}_${id}`),
    )

  const failureOf = Effect.fnUntraced(function* (sessionId: SessionId, step: RunningStep) {
    const session = yield* sessionStore.getSession(sessionId)

    if (session === undefined) return undefined
    const who = `${session.title} (${session.id})`

    if (archived(session)) return `${who} was archived before it submitted its output`

    if (step.messageStatus === "dropped" || step.messageStatus === "failed") {
      const events = yield* bus.storedOf(sessionId, [SessionEvent.InboxDropped, SessionEvent.InboxFailed])
      const reason = events.findLast((event) => event.data.messageId === step.messageId)?.data.reason

      return `${session.title} could not start: ${reason}`
    }

    const { process } = session

    const last =
      step.executionId !== null && (session.lastExecution?.id ?? 0) >= step.executionId ? session.lastExecution : null

    if (last?.outcome === "not_started" && last.id === step.executionId && last.failure) return last.failure.message

    const exited =
      process !== null &&
      process.endedAt !== null &&
      process.endedAt >= step.timeCreated &&
      !REPLACED.has(process.endReason ?? "")

    const failure = step.messageStatus === "delivered" && last?.outcome === "failed" ? last.failure : null

    if (exited || failure?.message === HARNESS_EXITED) return `${who} exited before it submitted its output`

    if (failure !== null) return `${who} ended with an error: ${failure.message}`
    const since = Math.max(session.lastActiveAt, step.timeCreated)

    if (
      session.openExecution === null &&
      needsOf(session) !== "answer" &&
      (yield* Clock.currentTimeMillis) - since >= Duration.toMillis(IDLE_MAX)
    )
      return `${who} has done nothing for 24 hours`

    return undefined
  })

  const release = (sessionId: SessionId) =>
    Effect.gen(function* () {
      const step = yield* store.newestStep(sessionId)
      const session = yield* sessionStore.getSession(sessionId)
      const lastTurn = session?.lastExecution?.startedAt ?? 0

      if (session === undefined || step === undefined || step.status === "running" || lastTurn > step.timeUpdated)
        return

      if (kept.has(sessionId)) return
      yield* sessions.stop(session.id, { type: "vibest" }, yield* Clock.currentTimeMillis)
    })

  const settle: (sessionId: SessionId) => Effect.Effect<void> = Effect.fn("WorkflowEngine.settle")(
    function* (sessionId) {
      const step = yield* store.runningStep(sessionId)
      const error = step === undefined ? undefined : yield* failureOf(sessionId, step)

      if (step !== undefined && error !== undefined) yield* store.endStep(step.id, { status: "failed", error })
      const status = yield* store.newestStatus(sessionId)

      if (status === "running") yield* reactor.arm(sessionId, IDLE_MAX, settle(sessionId))
      else if (status !== undefined) yield* reactor.arm(sessionId, RELEASE_AFTER, release(sessionId))
    },
  )

  const view = Effect.fnUntraced(function* (run: RunRow, outputs: boolean) {
    const ending = (row: Parameters<typeof endOf>[0]) => endOf(outputs ? row : { ...row, output: null })

    return {
      workflowRunId: run.id,
      creatorSessionId: run.creatorSessionId,
      title: titleOf(run.code),
      status: run.status,
      ...ending(run),
      createdAt: run.timeCreated,
      updatedAt: run.timeUpdated,
      steps: (yield* store.steps(run.id)).map((step) => ({
        workflowStepId: step.id,
        ...(step.sessionId !== null && { sessionId: step.sessionId }),
        ...(step.title !== null && { title: step.title }),
        ...(step.task !== null && { task: Text.firstLine(unwrapped(step.task), "") }),
        status: step.status,
        ...ending(step),
        createdAt: step.timeCreated,
        updatedAt: step.timeUpdated,
      })),
    } satisfies Workflow.Run
  })

  const get = Effect.fn("WorkflowEngine.get")(function* (id: string) {
    const run = yield* store.run(id)

    if (run === undefined) return yield* new Workflow.WorkflowRunNotFound({ workflowRunId: id })

    return yield* view(run, true)
  })

  const list = Effect.fn("WorkflowEngine.list")(function* (creator: SessionId, { limit, after }: PageRequest) {
    const before = after === undefined ? undefined : String(after[0])
    const page = pageOf(yield* store.runsOf(creator, before, limit + 1), limit, (run) => [run.id])

    return { ...page, data: yield* Effect.forEach(page.data, (run) => view(run, false)) }
  })

  const dismiss = Effect.fnUntraced(function* (id: string) {
    for (const { sessionId } of yield* store.steps(id))
      if (sessionId !== null && kept.delete(sessionId)) yield* settle(sessionId)
  })

  const end = (run: RunRow, how: End, tell: boolean) =>
    bus
      .transaction(
        Effect.gen(function* () {
          yield* store.endRun(run.id, how)

          if (!tell) return
          const text = secrets.redact(endMessage(yield* get(run.id)))
          yield* inboxStore.sendOnce(run.creatorSessionId, text, { type: "vibest" }, `${run.id}:end`)
        }),
      )
      .pipe(Effect.orDie, Effect.andThen(dismiss(run.id)))

  const start = Effect.fnUntraced(function* (run: RunRow, to: Place, task: Task, { title, ...options }: Started) {
    const creator = yield* requireSession(sessionStore, run.creatorSessionId)
    const root = yield* projectStore.projectDirectory(creator.projectId)

    if (root === undefined) return yield* new ProjectNotFound({ projectId: creator.projectId })

    yield* sessions.run({
      ...options,
      id: to.sessionId,
      request: to.stepId,
      parentSessionId: creator.id,
      projectId: creator.projectId,
      root,
      name: title ?? defaultSessionName(task.prompt),
      prompt: taskText(task),
    })
  })

  const begin = Effect.fnUntraced(function* (
    run: RunRow,
    key: string,
    task: Task,
    to: Place | Started,
    before: KeyedStep | undefined,
  ) {
    const stepId = before?.id ?? (yield* newId("wfs"))
    const sessionId = before?.sessionId ?? (isPlace(to) ? to.sessionId : yield* sessionStore.newSessionId)

    if (before === undefined)
      yield* store.insertStep({ id: stepId, workflowRunId: run.id, key, sessionId, outputSchema: task.schema ?? null })

    if (isPlace(to)) {
      const { environmentId } = sessionStore
      const sender = { type: "session", environmentId, sessionId: run.creatorSessionId } as const

      return yield* sessions.send(sessionId, taskText(task), sender, stepId).pipe(
        Effect.catch((error) =>
          Effect.andThen(settle(sessionId), store.endStep(stepId, { status: "failed", error: messageOf(error) })),
        ),
        Effect.asVoid,
      )
    }

    yield* start(run, { stepId, sessionId }, task, to).pipe(
      Effect.catch((error) =>
        store.endStep(stepId, {
          status: "failed",
          error: `${to.title ?? defaultSessionName(task.prompt)} could not start: ${messageOf(error)}`,
          unstarted: true,
        }),
      ),
    )
  })

  const execute = Effect.fnUntraced(function* (id: string) {
    yield* plugins.settled
    const run = yield* store.run(id)

    if (run === undefined) return
    const calls = yield* FiberSet.make<Schema.Json, WorkflowScript.Failure>()
    const places = yield* Semaphore.make(WORKING_MAX)
    const inOrder = yield* Semaphore.make(1)
    const working = (yield* store.steps(id)).filter((step) => step.status === "running")
    const held = new Set(working.map((step) => step.id))
    yield* places.take(held.size)
    const equal = new Map<string, number>()
    const helpers = new Map<unknown, Helper>()
    const asked = new Set<Helper>()
    let over = false

    const work = Effect.fnUntraced(function* (
      helper: Helper,
      key: string,
      task: Task,
      to: Place | Started,
      before: KeyedStep | undefined,
    ) {
      if (over && before === undefined) return

      if (before === undefined || (before.status === "running" && !before.sent))
        yield* drain.work(`give a task of workflow ${id}`, Effect.uninterruptible(begin(run, key, task, to, before)))
      const step = yield* store.step(id, key)

      if (step === undefined || step.sessionId === null) return
      helper.place ??= { stepId: step.id, sessionId: step.sessionId }

      if (helper.tasks === "several") kept.add(step.sessionId)
      yield* settle(step.sessionId)
      yield* store.stepEnd(step.id)
    })

    const startOf = Effect.fnUntraced(function* (helper: Helper): Effect.fn.Return<Started, WorkflowScript.Failure> {
      const options = yield* optionsOf([helper.options])
      const shared = Predicate.hasProperty(helper.options, "worktree") ? helper.options.worktree : undefined

      if (shared === undefined) return options
      const other = helpers.get(shared)

      if (other === undefined)
        return yield* Effect.fail({ message: "worktree must be an agent that agent.start() returned" })

      if (other.place === undefined) {
        const { title } = yield* optionsOf([other.options])
        const name = title === undefined ? "the agent" : JSON.stringify(title)

        return yield* Effect.fail({ message: `worktree: ${name} has not started; give it a task first` })
      }

      return { ...options, worktree: other.place.sessionId }
    })

    const ask = Effect.fnUntraced(function* (helper: Helper, args: ReadonlyArray<unknown>) {
      const task = yield* taskOf(args)
      const to = helper.place ?? (yield* startOf(helper))

      if (!asked.has(helper) && asked.size === AGENTS_MAX)
        return yield* Effect.fail({ message: `a run has at most ${AGENTS_MAX} agents` })
      asked.add(helper)
      const text = JSON.stringify([task.prompt, isPlace(to) ? to.stepId : to, task.schema])
      const count = (equal.get(text) ?? 0) + 1
      equal.set(text, count)

      const call = Effect.gen(function* () {
        const hash = yield* inOrder.withPermits(1)(digest.digestHex(Digest.sha256, new TextEncoder().encode(text)))
        const key = `${hash.slice(0, 16)}:${count}`
        const before = yield* store.step(id, key)
        const job = work(helper, key, task, to, before)

        if (before === undefined) yield* places.withPermits(1)(job)
        else yield* held.has(before.id) ? Effect.ensuring(job, places.release(1)) : job
        const step = yield* store.step(id, key)

        if (step === undefined || step.status === "running") return yield* Effect.interrupt

        if (step.output === null) return yield* Effect.fail({ message: step.error ?? "it was stopped" })

        return decodeOutput(step.output)
      })

      return yield* Fiber.join(yield* FiberSet.run(calls, call))
    })

    const agentOf: WorkflowScript.Start = ([options], tasks) => {
      const helper: Helper = { options, tasks, turn: Semaphore.makeUnsafe(1) }
      const agent: WorkflowScript.Agent = { ask: (args) => helper.turn.withPermits(1)(ask(helper, args)) }
      helpers.set(agent, helper)

      return agent
    }

    const result = yield* Effect.result(script.run(run.code, agentOf))
    over = true
    yield* FiberSet.awaitEmpty(calls)

    yield* end(
      run,
      Result.isSuccess(result)
        ? { status: "completed", output: JSON.stringify(result.success) }
        : { status: "failed", error: result.failure.message },
      true,
    )
  }, Effect.scoped)

  const go = (id: string) => FiberMap.run(runs, id, execute(id).pipe(Reactor.logFailure(`workflow ${id}`)))

  const run = Effect.fn("WorkflowEngine.run")(function* (creator: SessionId, codeFile: string, code: string) {
    const above = yield* store.runAbove(creator)

    if (above !== undefined)
      return yield* new Forbidden({
        method: "workflow.run",
        message: `workflow.run: this session belongs to workflow run ${above}, whose agents start no workflow`,
        action: "Do the work yourself or start agents with vibest run; nothing was done.",
      })
    const problem = script.check(code)

    if (problem !== undefined)
      return yield* new Workflow.InvalidWorkflow({ codeFile, message: `${codeFile}: ${problem}` })
    const id = yield* newId("wfr")
    yield* store.insertRun({ id, creatorSessionId: creator, code })
    const started = yield* get(id).pipe(Effect.orDie)
    yield* go(id)

    return started
  }, Effect.uninterruptible)

  const stopRun = Effect.fn("WorkflowEngine.stopRun")(function* (id: string, actor: Actor) {
    yield* FiberMap.remove(runs, id)
    const run = yield* store.run(id)

    if (run?.status !== "running") return
    const open = (yield* store.steps(id)).filter((step) => step.status === "running")
    yield* end(run, { status: "stopped" }, actor.type === "user")

    yield* Effect.forEach(
      open,
      (step) =>
        Effect.gen(function* () {
          const session = step.sessionId === null ? undefined : yield* sessionStore.getSession(step.sessionId)

          if (session === undefined) return
          yield* inboxStore.dropUnhandedRequest(session.id, step.id, "its workflow was stopped")
          yield* sessions.stop(session.id, actor)
        }).pipe(Reactor.logFailure(`stop an agent of workflow ${id}`)),
      { concurrency: "unbounded", discard: true },
    )
  }, Effect.uninterruptible)

  const stop = Effect.fn("WorkflowEngine.stop")(function* (id: string, actor: Actor) {
    yield* stopRun(id, actor)

    return yield* get(id)
  })

  yield* reactor.on(
    [
      ProcessEvent.Ended,
      SessionEvent.InboxDropped,
      SessionEvent.InboxFailed,
      SessionEvent.ExecutionCompleted,
      SessionEvent.ExecutionFailed,
      SessionEvent.ExecutionInterrupted,
      SessionEvent.ExecutionUnresolved,
      SessionEvent.Archived,
    ],
    ({ data }) => settle(SessionId.make(data.sessionId)),
  )

  yield* reactor.on([SessionEvent.Archived], ({ data }) =>
    Effect.flatMap(store.runningRuns, (all) =>
      Effect.forEach(
        all.filter((run) => run.creatorSessionId === data.sessionId),
        (run) => stopRun(run.id, { type: "vibest" }),
      ),
    ),
  )

  yield* Effect.forEach(yield* store.runningRuns, (run) => go(run.id))

  return { run, get, list, stop }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/WorkflowEngine") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Bus.node,
    WorkflowStore.node,
    WorkflowScript.node,
    Session.node,
    SessionStore.node,
    InboxStore.node,
    ProjectStore.node,
    Plugins.node,
    Drain.node,
    Secret.node,
    PlatformNode.digest,
    PlatformNode.secureRandom,
  ],
})
