import { Automation } from "@vibest/schema/automation"
import { ProjectNotFound } from "@vibest/schema/project"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Clock, Context, DateTime, Duration, Effect, Layer, Option, Ref, Result, Semaphore } from "effect"

import { Agents } from "../agent/registry.ts"
import { CodeMode } from "../codemode.ts"
import { PlatformNode } from "../effect/platform.ts"
import { identifierSequence } from "../identifier.ts"
import { Mcp } from "../mcp.ts"
import * as Reactor from "../reactor.ts"
import { Secret } from "../secret/secret.ts"
import { Reconcile } from "../session/reconcile.ts"
import { SessionStore } from "../session/store.ts"
import { AutomationCode } from "./code.ts"
import { AutomationEventStream } from "./event.ts"
import { AutomationExecutor, FAILED_RETRY, LATE_AFTER } from "./execute.ts"
import {
  computeInitialDue,
  computeResumeDue,
  followingSlot,
  freezeAtTrigger,
  isExpired,
  isFinished,
  nextCron,
  parseTime,
  resolveZone,
} from "./schedule.ts"
import { type ListFilter, toInfo } from "./sql.ts"
import { AutomationStore } from "./store.ts"
import * as AutomationWatch from "./watch.ts"

export * as AutomationService from "./service.ts"

export { followingSlot, nextCron, parseTime }

export type CreateRequest = Omit<Automation.CreateInput, "action"> & {
  readonly action: Automation.StoredAction
  readonly projectId: string
  readonly actor: Automation.Actor
}

export type UpdateRequest = Omit<Automation.UpdateInput, "codeFile"> & {
  readonly code?: { readonly codeFile: string; readonly code: string } | undefined
}

const TICK_CONCURRENCY = 4
const TIMER_KEY = "automation.next"
export const FIRST_CHECK_WAIT = Duration.seconds(30)

const misfitReason = (problems: string) => `its script does not fit the current CodeMode API:\n${problems}`

export interface Interface {
  readonly create: (input: CreateRequest) => Effect.Effect<Automation.Info, Automation.InvalidError | ProjectNotFound>
  readonly list: (filter?: ListFilter) => Effect.Effect<ReadonlyArray<Automation.Info>>
  readonly get: (id: string) => Effect.Effect<Automation.Info, Automation.AutomationNotFound>
  readonly pause: (id: string) => Effect.Effect<Automation.Info, Automation.AutomationNotFound>
  readonly resume: (
    id: string,
  ) => Effect.Effect<Automation.Info, Automation.AutomationNotFound | Automation.InvalidError>
  readonly update: (
    id: string,
    input: UpdateRequest,
  ) => Effect.Effect<Automation.Info, Automation.AutomationNotFound | Automation.InvalidError>
  readonly remove: (id: string) => Effect.Effect<void, Automation.AutomationNotFound>
  readonly tick: Effect.Effect<void>
  readonly runNow: (
    id: string,
  ) => Effect.Effect<Automation.Info, Automation.AutomationNotFound | Automation.InvalidError>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Automation") {}

export const make = Effect.gen(function* () {
  const store = yield* AutomationStore.Service
  const secrets = yield* Secret.Service
  const codemode = yield* CodeMode.Service
  const mcp = yield* Mcp.Service
  const sessionStore = yield* SessionStore.Service
  const reconcile = yield* Reconcile.Service
  const nextId = yield* identifierSequence("ascending")
  const timers = yield* Reactor.makeTimers()
  const { arm, cancel } = timers
  const armLock = yield* Semaphore.make(1)
  const tickLock = yield* Semaphore.make(1)
  const tickRunning = yield* Ref.make(false)

  const { pauseWith, executeRow, kept, checkSavedTarget, checkTarget, withRunLock } = yield* AutomationExecutor.Service

  const { syncWatches, hasWatch } = yield* AutomationWatch.make(timers)

  const tickCore = Effect.fn("Automation.tick")(function* () {
    const from = yield* Clock.currentTimeMillis
    const due = yield* store.dueAt(from)

    yield* Effect.forEach(
      due,
      Effect.fnUntraced(function* (initial) {
        yield* withRunLock(Automation.ID.make(initial.id))(
          Effect.gen(function* () {
            const row = yield* store.getRow(initial.id)

            if (row === undefined || row.status !== "active" || row.nextDueAt === null || row.nextDueAt > from) return

            if (row.retryAt !== null && row.retryAt > from) return
            const now = yield* Clock.currentTimeMillis

            if (isExpired(row.expiresAt, now) && now - row.nextDueAt >= LATE_AFTER) {
              yield* store.settle(row, {
                status: "done",
                nextDueAt: null,
                retryAt: null,
                lastOutcome: "expired",
                timeUpdated: now,
              })

              return
            }

            yield* executeRow(row, now).pipe(
              Effect.catchCause((cause) => {
                if (Cause.hasInterruptsOnly(cause)) return Effect.failCause(cause)
                const error = Cause.squash(cause)

                return Effect.logWarning("automation failed to run", { automationId: row.id, cause }).pipe(
                  Effect.andThen(kept(row, error instanceof Error ? error.message : String(error))),
                  Effect.flatMap((lastOutput) =>
                    store.settle(row, {
                      failures: row.failures + 1,
                      retryAt: now + FAILED_RETRY,
                      lastRunAt: now,
                      lastOutcome: "failed",
                      lastOutput,
                      timeUpdated: now,
                    }),
                  ),
                )
              }),
            )
          }),
        )
      }),
      { discard: true, concurrency: due.length > 1 ? TICK_CONCURRENCY : 1 },
    )
  })()

  const armNext: Effect.Effect<void> = armLock.withPermits(1)(
    Effect.gen(function* () {
      if (yield* Ref.get(tickRunning)) return
      const nextDueAt = yield* store.nextDue()

      if (nextDueAt === undefined) {
        yield* cancel(TIMER_KEY)

        return
      }

      const now = yield* Clock.currentTimeMillis
      const delay = Math.max(0, nextDueAt - now)
      yield* arm(TIMER_KEY, Duration.millis(delay), tick)
    }),
  )

  const tick: Effect.Effect<void> = tickLock.withPermits(1)(
    Ref.set(tickRunning, true).pipe(
      Effect.andThen(tickCore),
      Effect.ensuring(Ref.set(tickRunning, false).pipe(Effect.andThen(armNext))),
    ),
  )

  const pauseMisfit = Effect.fn("Automation.pauseMisfit")((info: Automation.Info) =>
    withRunLock(info.automationId)(
      Effect.gen(function* () {
        const row = yield* store.getRow(info.automationId)

        if (row === undefined || row.status !== "active") return
        const fresh = toInfo(row)
        const target = yield* Effect.result(checkSavedTarget(fresh))

        if (Result.isFailure(target)) {
          yield* pauseWith(row, yield* Clock.currentTimeMillis, target.failure.message, undefined, "target")

          return
        }

        if (fresh.action.type !== "code") return
        const checked = yield* AutomationCode.validateCode(codemode, fresh.action.code)

        if (Result.isSuccess(checked)) return

        yield* pauseWith(
          row,
          yield* Clock.currentTimeMillis,
          yield* kept(row, `Paused: ${misfitReason(checked.failure)}`),
        )
      }),
    ),
  )

  const pauseMisfits = store
    .list({ status: "active" })
    .pipe(Effect.flatMap((saved) => Effect.forEach(saved, pauseMisfit, { discard: true })))

  yield* Effect.forkScoped(
    Effect.all([Effect.timeoutOption(reconcile.firstDone, FIRST_CHECK_WAIT), pauseMisfits, armNext, syncWatches], {
      discard: true,
    }),
  )

  const create = Effect.fn("Automation.create")(function* (
    input: CreateRequest,
  ): Effect.fn.Return<Automation.Info, Automation.InvalidError | ProjectNotFound> {
    const now = yield* Clock.currentTimeMillis
    const zone = yield* resolveZone("timeZone" in input.trigger ? input.trigger.timeZone : undefined)
    const timeZone = DateTime.zoneToString(zone)

    let expiresAt: number | null = null

    if (input.expiresAt !== undefined) {
      const parsed = parseTime(input.expiresAt, zone, now)

      if (Option.isNone(parsed)) {
        return yield* new Automation.InvalidError({ message: `Invalid expires time: ${input.expiresAt}` })
      }

      if (parsed.value <= now) {
        return yield* new Automation.InvalidError({ message: "Expires time must be in the future" })
      }

      expiresAt = parsed.value
    }

    if (input.action.type === "code") {
      const valid = yield* AutomationCode.validateCode(codemode, input.action.code)

      if (Result.isFailure(valid)) {
        return yield* new Automation.InvalidError({ message: valid.failure })
      }
    }

    if (input.actor.type === "session" && input.actor.environmentId !== sessionStore.environmentId)
      return yield* new Automation.InvalidError({ message: "An automation belongs to a local creator" })
    const creator = Automation.actorSessionId(input.actor)

    if (input.action.type === "prompt" && input.target === undefined && creator === undefined) {
      return yield* new Automation.InvalidError({
        message:
          "An automation created by the user sends its prompt to a target: { type: send, sessionId } or { type: run, agent }",
      })
    }

    const { projectId } = input

    if (input.target !== undefined) yield* checkTarget(creator, projectId, input.target)

    if (input.trigger.type === "event") {
      yield* AutomationEventStream.validateEventTrigger(mcp, input.trigger).pipe(
        Effect.mapError((error) => new Automation.InvalidError({ message: error.message })),
      )
    }

    const nextDueAt = yield* computeInitialDue(input.trigger, zone, timeZone, now)

    if (nextDueAt !== undefined && expiresAt !== null && nextDueAt > expiresAt) {
      return yield* new Automation.InvalidError({ message: "First trigger time is after expires time" })
    }

    const normalizedTrigger = freezeAtTrigger(input.trigger, nextDueAt)
    const automationId = Automation.ID.make(`aut_${yield* nextId(now)}`)

    const created = yield* store.create({
      id: automationId,
      projectId,
      actor: input.actor,
      name: input.name,
      trigger: normalizedTrigger,
      timeZone,
      action:
        input.action.type === "prompt"
          ? { ...input.action, prompt: secrets.redact(input.action.prompt) }
          : input.action,
      target: input.target ?? null,
      nextDueAt: nextDueAt ?? null,
      expiresAt,
      eventPosition: normalizedTrigger.type === "event" ? {} : null,
      timeCreated: now,
      timeUpdated: now,
    })

    if (normalizedTrigger.type === "event") {
      yield* syncWatches
    } else {
      yield* armNext
    }

    return created
  })

  const list = Effect.fn("Automation.list")((filter?: ListFilter) => store.list(filter))

  const get = Effect.fn("Automation.get")((id: string) => store.get(id))

  const pause = Effect.fn("Automation.pause")(function* (id: string) {
    const now = yield* Clock.currentTimeMillis
    const paused = yield* store.pause(id, now)
    yield* armNext
    yield* cancel(`automation.watch.${paused.automationId}`)

    if (paused.trigger.type === "event" || (yield* hasWatch(paused.automationId))) {
      yield* syncWatches
    }

    return paused
  })

  const resume = Effect.fn("Automation.resume")(function* (
    id: string,
  ): Effect.fn.Return<Automation.Info, Automation.AutomationNotFound | Automation.InvalidError> {
    const row = yield* store.requireRow(id)
    const info = toInfo(row)

    if (info.status === "done") {
      return yield* new Automation.InvalidError({ message: `Automation ${id} is already done` })
    }

    if (info.status !== "paused") return info
    yield* checkSavedTarget(info)

    if (info.action.type === "code") {
      const checked = yield* AutomationCode.validateCode(codemode, info.action.code)

      if (Result.isFailure(checked)) {
        return yield* new Automation.InvalidError({ message: misfitReason(checked.failure) })
      }
    }

    const now = yield* Clock.currentTimeMillis
    const next = computeResumeDue(info.trigger, info.timeZone, row.nextDueAt, now)

    const done =
      (info.trigger.type !== "event" && (next === null || isFinished(row.expiresAt, next))) ||
      isExpired(row.expiresAt, now)

    const resumed = yield* store.resume(info.automationId, {
      status: done ? "done" : "active",
      nextDueAt: done ? null : next,
      timeUpdated: now,
    })

    yield* armNext

    if (resumed.trigger.type === "event") {
      yield* syncWatches
    }

    return resumed
  })

  const scheduleOf = Effect.fn("Automation.scheduleOf")(function* (trigger: Automation.ScheduleTrigger, now: number) {
    const zone = yield* resolveZone(trigger.timeZone)
    const timeZone = DateTime.zoneToString(zone)
    const nextDueAt = yield* computeInitialDue(trigger, zone, timeZone, now)

    return { trigger: freezeAtTrigger(trigger, nextDueAt), timeZone, nextDueAt: nextDueAt ?? null }
  })

  const update = Effect.fn("Automation.update")(function* (
    id: string,
    input: UpdateRequest,
  ): Effect.fn.Return<Automation.Info, Automation.AutomationNotFound | Automation.InvalidError> {
    const refuse = (message: string) => new Automation.InvalidError({ message })

    if (Object.values(input).every((value) => value === undefined))
      return yield* refuse("Nothing to change: give a new trigger, code file, code arguments, prompt or target")

    if (input.code !== undefined) {
      const checked = yield* AutomationCode.validateCode(codemode, input.code.code)

      if (Result.isFailure(checked)) return yield* refuse(misfitReason(checked.failure))
    }

    const existing = yield* store.requireRow(id)

    const edit = Effect.gen(function* () {
      const row = yield* store.requireRow(existing.id)
      const info = toInfo(row)

      if (info.status === "done") return yield* refuse(`Automation ${id} is already done`)

      if ((input.code !== undefined || input.codeArgs !== undefined) && info.action.type !== "code")
        return yield* refuse(`Automation ${id} sends a prompt; it has no code to replace`)

      if (input.prompt !== undefined && info.action.type !== "prompt")
        return yield* refuse(`Automation ${id} runs code; it has no prompt to replace`)

      if (input.trigger !== undefined && info.trigger.type === "event")
        return yield* refuse(`Automation ${id} runs on an MCP event; its trigger cannot become a schedule`)

      const now = yield* Clock.currentTimeMillis
      const schedule = input.trigger === undefined ? undefined : yield* scheduleOf(input.trigger, now)

      if (schedule?.nextDueAt != null && row.expiresAt !== null && schedule.nextDueAt > row.expiresAt)
        return yield* refuse("First trigger time is after expires time")

      if (input.target === undefined && info.invalidTarget !== undefined)
        return yield* refuse("Select a valid local target before editing this automation")
      const target = input.target ?? info.target

      const checked =
        target === undefined
          ? undefined
          : yield* checkTarget(Automation.actorSessionId(info.actor), info.projectId, target, info.agentSessionId)

      const agentSessionId =
        input.target === undefined ? row.agentSessionId : checked?.type === "run" ? (checked.sessionId ?? null) : null

      const action: Automation.StoredAction =
        info.action.type === "code"
          ? {
              ...info.action,
              ...input.code,
              ...(input.codeArgs !== undefined && { codeArgs: input.codeArgs }),
            }
          : { ...info.action, ...(input.prompt !== undefined && { prompt: secrets.redact(input.prompt) }) }

      const repaired = input.code !== undefined

      yield* store.edit(
        row,
        {
          trigger: schedule?.trigger ?? info.trigger,
          timeZone: schedule?.timeZone ?? info.timeZone,
          action,
          target: target ?? null,
          agentSessionId,
          nextDueAt: schedule === undefined ? row.nextDueAt : schedule.nextDueAt,
          failures: repaired ? 0 : row.failures,
          retryAt: repaired ? null : row.retryAt,
        },
        now,
      )
    })

    yield* withRunLock(Automation.ID.make(existing.id))(edit)
    const updated = input.code === undefined ? yield* store.get(existing.id) : yield* resume(existing.id)

    yield* armNext

    return updated
  })

  const remove = Effect.fn("Automation.remove")(function* (id: string) {
    const info = yield* store.get(id)
    yield* store.remove(info.automationId)
    yield* armNext
    yield* cancel(`automation.watch.${info.automationId}`)

    if (info.trigger.type === "event" || (yield* hasWatch(info.automationId))) {
      yield* syncWatches
    }
  })

  const runNow = Effect.fn("Automation.runNow")(function* (
    id: string,
  ): Effect.fn.Return<Automation.Info, Automation.AutomationNotFound | Automation.InvalidError> {
    const initial = yield* store.requireRow(id)

    yield* withRunLock(Automation.ID.make(initial.id))(
      Effect.gen(function* () {
        const row = yield* store.requireRow(id)

        if (row.status === "done") {
          return yield* new Automation.InvalidError({ message: `Automation ${id} is already done` })
        }

        const now = yield* Clock.currentTimeMillis
        yield* executeRow(row, now, { manual: true })
      }),
    )

    yield* armNext
    const updated = yield* store.get(id)

    if (yield* hasWatch(updated.automationId)) {
      yield* syncWatches
    }

    return updated
  })

  return Service.of({
    create,
    list,
    get,
    pause,
    resume,
    update,
    remove,
    tick,
    runNow,
  })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    PlatformNode.secureRandom,
    Secret.node,
    AutomationStore.node,
    CodeMode.node,
    Mcp.node,
    SessionStore.node,
    Agents.node,
    Reconcile.node,
    AutomationExecutor.node,
  ],
})
