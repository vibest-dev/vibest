import { Automation } from "@vibest/schema/automation"
import { messageOf } from "@vibest/schema/error"
import { Session as SessionSchema } from "@vibest/schema/session"
import { KeyedMutex } from "@vibest/util/keyed-mutex"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, Layer, Option, Result, Schema } from "effect"

import { type AgentMcpScope, sessionMcpScope } from "../agent/mcp-scope.ts"
import { Agents } from "../agent/registry.ts"
import { BotText } from "../bot/text.ts"
import { CodeMode } from "../codemode.ts"
import { archived, isBot } from "../database/rows.ts"
import { AUTOMATION_REQUEST } from "../inbox/sql.ts"
import { Session } from "../session.ts"
import { SessionStore } from "../session/store.ts"
import { ToolOutput } from "../tool-output.ts"
import { AutomationCode } from "./code.ts"
import { AutomationEventStream } from "./event.ts"
import { AutomationNotice } from "./notice.ts"
import { followingSlot, isFinished } from "./schedule.ts"
import { type AutomationRow, parseEventPosition, type SettlePatch, toInfo } from "./sql.ts"
import { AutomationStore } from "./store.ts"

export * as AutomationExecutor from "./execute.ts"

const MINUTE = 60_000
export const LATE_AFTER = MINUTE
export const FAILED_RETRY = 5 * MINUTE
const CODE_FAILED_RETRY = MINUTE
export const MAX_CODE_FAILURES = 3
const MAX_EVENT_PROMPT_BYTES = 32_768

export type CheckedTarget =
  | {
      readonly type: "send"
      readonly sessionId: SessionSchema.Id
    }
  | Automation.RunTarget

const deliverySummary = (sessionId: string, created: boolean): string =>
  `${created ? "Ran agent session" : "Sent prompt to"} ${sessionId}`

export interface ExecuteOptions {
  readonly event?: AutomationEventStream.Message | undefined
  readonly manual?: boolean | undefined
}

interface DeliveryOutcome {
  readonly summary: string
  readonly messageId: string
}

const checkedSend = (sessionId: SessionSchema.Id): CheckedTarget => ({ type: "send", sessionId })

const acceptSession = (id: string) => Schema.decodeUnknownEffect(SessionSchema.Id)(id).pipe(Effect.orDie)

export const make = Effect.gen(function* () {
  const store = yield* AutomationStore.Service
  const notice = yield* AutomationNotice.Service
  const codemode = yield* CodeMode.Service
  const toolOutput = yield* ToolOutput.Service
  const sessions = yield* Session.Service
  const sessionStore = yield* SessionStore.Service
  const agents = yield* Agents.Service
  const runLocks = yield* KeyedMutex.make<Automation.ID>()
  const notifyPaused = notice.paused

  const resolveMcpScope = (sessionId: string) => sessionMcpScope(sessionStore, agents, sessionId)

  const checkTarget = Effect.fn("Automation.checkTarget")(function* (
    creator: string | undefined,
    projectId: string,
    target: Automation.Target,
  ): Effect.fn.Return<CheckedTarget, Automation.InvalidError> {
    if (target.type === "run") {
      if (creator === undefined)
        return yield* new Automation.InvalidError({
          message:
            "An agent target starts each run as a child of the session that created the automation, and a user-created automation has none; create it from a session, or give a session target",
        })

      const owner = Schema.is(SessionSchema.Id)(creator) ? yield* sessionStore.getSession(creator) : undefined

      if (owner === undefined || archived(owner))
        return yield* new Automation.InvalidError({
          message: `The session that created this automation (${creator}) no longer exists; an agent target starts each run as its child`,
        })

      if (owner.projectId !== projectId)
        return yield* new Automation.InvalidError({
          message: `The session that created this automation (${creator}) moved to another project`,
        })

      if (isBot(owner)) return yield* new Automation.InvalidError({ message: BotText.NO_AGENTS })

      return target
    }

    if (target.sessionId === creator) return checkedSend(yield* acceptSession(target.sessionId))

    const id = yield* sessionStore
      .resolveSession(target.sessionId)
      .pipe(Effect.mapError((error) => new Automation.InvalidError({ message: messageOf(error) })))

    if ((yield* sessionStore.sessionIdentity(id))?.projectId !== projectId)
      return yield* new Automation.InvalidError({
        message: `${id} belongs to another project; an automation sends only to a session of its own project (${projectId})`,
      })

    return checkedSend(id)
  })

  const folderOf = Effect.fn("Automation.folderOf")(function* (info: Automation.Info) {
    const creator = Automation.actorSessionId(info.actor)
    const directory = creator === undefined ? undefined : yield* sessionStore.sessionDirectory(creator)

    if (directory === undefined)
      return yield* new Automation.InvalidError({
        message: `The session that created this automation (${creator}) records no folder to start a run in`,
      })

    return directory
  })

  const kept = (row: AutomationRow, text: string) =>
    toolOutput.boundText({ text, label: `automation_${row.id}`, projectId: row.projectId })

  const pauseWith = Effect.fn("Automation.pauseWith")(function* (
    row: AutomationRow,
    now: number,
    reason: string,
    extra?: Pick<SettlePatch, "failures" | "lastRunAt">,
    cause: AutomationNotice.Cause = "run",
    refused?: Automation.Target,
  ) {
    const wasPaused = (yield* store.getRow(row.id))?.status === "paused"

    yield* store.settle(
      row,
      {
        status: "paused",
        lastOutcome: "failed",
        lastOutput: reason,
        retryAt: null,
        timeUpdated: now,
        ...extra,
      },
      { evenIfPaused: true },
    )
    const paused = yield* store.getRow(row.id)

    if (wasPaused || paused === undefined || paused.status !== "paused" || paused.lastOutput !== reason) return
    const info = toInfo(paused)

    yield* notifyPaused(info, reason, now, cause, refused)
  })

  const resolveTarget = (info: Automation.Info, target: Automation.Target | undefined): Automation.Target | undefined =>
    target ??
    info.target ??
    (info.actor.type === "session"
      ? { type: "send", sessionId: SessionSchema.Selector.make(info.actor.sessionId) }
      : undefined)

  const requireChecked = Effect.fn("Automation.requireChecked")(function* (
    info: Automation.Info,
    target: Automation.Target | undefined,
  ) {
    const raw = resolveTarget(info, target)

    if (raw === undefined) {
      return yield* new Automation.InvalidError({
        message: "An automation created by the user needs a target: { type: send, sessionId } or { type: run, agent }",
      })
    }

    return yield* checkTarget(Automation.actorSessionId(info.actor), info.projectId, raw)
  })

  const deliverChecked = Effect.fn("Automation.deliverChecked")(function* (
    info: Automation.Info,
    promptText: string,
    checked: CheckedTarget,
    run: number,
    isCodeAction: boolean,
  ): Effect.fn.Return<DeliveryOutcome, Automation.InvalidError> {
    const messageId = `${AUTOMATION_REQUEST}${info.automationId}:${run}${isCodeAction ? ":send" : ""}`

    if (checked.type === "send") {
      yield* sessions
        .send(checked.sessionId, promptText, info.actor, messageId)
        .pipe(Effect.mapError((error) => new Automation.InvalidError({ message: messageOf(error) })))

      return { summary: deliverySummary(checked.sessionId, false), messageId }
    }

    const root = yield* folderOf(info)
    const creator = Automation.actorSessionId(info.actor)

    const ran = yield* sessions
      .run({
        root,
        projectId: info.projectId,
        name: info.name,
        prompt: promptText,
        agent: checked.agent,
        ...(creator !== undefined && { parentSessionId: creator }),
        request: messageId,
      })
      .pipe(Effect.mapError((error) => new Automation.InvalidError({ message: messageOf(error) })))

    return { summary: deliverySummary(ran.sessionId, true), messageId }
  })

  const advancePatch = (
    row: AutomationRow,
    info: Automation.Info,
    ended: number,
    done: boolean,
    event?: AutomationEventStream.Message,
  ): SettlePatch => {
    if (event !== undefined) {
      const currentEventPos = parseEventPosition(row.eventPosition)

      return {
        ...(done && { status: "done" }),
        eventPosition: {
          ...currentEventPos,
          cursor: event.cursor,
          eventId: event.eventId,
        },
      }
    }

    const next = followingSlot(info.trigger, info.timeZone, row.nextDueAt, ended)
    const completed = done || isFinished(row.expiresAt, next)

    return completed ? { status: "done", nextDueAt: null } : { nextDueAt: next ?? null }
  }

  const recordCodeFailure = Effect.fn("Automation.recordCodeFailure")(function* (
    row: AutomationRow,
    info: Automation.Info,
    now: number,
    outcome: Extract<AutomationCode.Outcome, { readonly ok: false }>,
    manual: boolean,
    cause: AutomationNotice.Cause = "run",
    refused?: Automation.Target,
  ) {
    const ended = yield* Clock.currentTimeMillis
    const strikes = row.failures + 1
    const reason = outcome.output === undefined ? outcome.error : `${outcome.error}\n${outcome.output}`
    const formatOutput = (prefix = "") => kept(row, prefix + reason)

    if (info.trigger.type === "event") {
      yield* pauseWith(row, now, yield* formatOutput(), { failures: strikes, lastRunAt: now }, cause, refused)

      return
    }

    if (!outcome.invalid && strikes < MAX_CODE_FAILURES) {
      const keepPaused = manual || row.status === "paused"

      yield* store.settle(
        row,
        {
          failures: strikes,
          lastRunAt: now,
          lastOutcome: "failed",
          lastOutput: yield* formatOutput(),
          ...(row.status === "active" && !manual && { retryAt: ended + CODE_FAILED_RETRY }),
          timeUpdated: ended,
        },
        keepPaused ? { evenIfPaused: true } : undefined,
      )

      return
    }

    yield* pauseWith(
      row,
      ended,
      yield* formatOutput(outcome.invalid ? "Paused: " : `Paused after ${strikes} failed runs: `),
      { failures: strikes, lastRunAt: now },
      cause,
      refused,
    )
  })

  const checkSavedTarget = (info: Automation.Info) =>
    Effect.gen(function* () {
      if (info.invalidTarget !== undefined)
        return yield* new Automation.InvalidError({
          message: "Saved target is invalid; select a local session or agent",
        })

      if (info.target !== undefined)
        yield* checkTarget(Automation.actorSessionId(info.actor), info.projectId, info.target)
    })

  const executeRow = Effect.fn("Automation.executeRow")(function* (
    row: AutomationRow,
    now: number,
    options?: ExecuteOptions,
  ) {
    const info = toInfo(row)
    const saved = yield* Effect.result(checkSavedTarget(info))

    if (Result.isFailure(saved)) return yield* pauseWith(row, now, saved.failure.message, { lastRunAt: now }, "target")
    const run = row.runCount + 1
    const dueAt = row.nextDueAt ?? now
    const late = !options?.manual && options?.event === undefined && now - dueAt >= LATE_AFTER
    const outcomeTag: Automation.Outcome = late ? "late" : "fired"

    if (info.action.type === "prompt") {
      const promptText = options?.event
        ? AutomationEventStream.prompt(info.action.prompt, options.event)
        : info.action.prompt

      if (options?.event && ToolOutput.utf8ByteLength(promptText) > MAX_EVENT_PROMPT_BYTES) {
        yield* pauseWith(row, now, "Event prompt exceeds 32 KiB", { lastRunAt: now })

        return
      }

      const checked = yield* Effect.result(requireChecked(info, undefined))

      if (Result.isFailure(checked)) {
        yield* pauseWith(row, now, checked.failure.message, { lastRunAt: now }, "target")

        return
      }

      const target = checked.success

      const previous = options?.event || options?.manual ? null : row.lastMessageId

      if (
        previous !== null &&
        (yield* target.type === "send"
          ? store.hasPendingInboxMessage(target.sessionId, previous, info.actor)
          : store.hasUnfinishedRun(info.projectId, previous))
      ) {
        const ended = yield* Clock.currentTimeMillis

        yield* store.settle(row, {
          lastOutcome: "skipped",
          retryAt: null,
          ...advancePatch(row, info, ended, false),
          timeUpdated: now,
        })

        return
      }

      const delivered = yield* Effect.result(deliverChecked(info, promptText, target, run, false))

      if (Result.isFailure(delivered)) {
        yield* pauseWith(row, now, delivered.failure.message, { lastRunAt: now }, "target")

        return
      }

      const ended = yield* Clock.currentTimeMillis
      const next: SettlePatch = options?.manual ? {} : advancePatch(row, info, ended, false, options?.event)

      yield* store.settle(
        row,
        {
          runCount: run,
          failures: 0,
          retryAt: null,
          lastRunAt: now,
          lastMessageId: delivered.success.messageId,
          lastOutcome: outcomeTag,
          lastOutput: delivered.success.summary,
          timeUpdated: now,
          ...next,
        },
        { evenIfPaused: true },
      )

      return
    }

    const scope =
      row.actorSessionId !== null ? yield* resolveMcpScope(row.actorSessionId) : Option.none<AgentMcpScope>()

    const allowedExternalServers = Option.isSome(scope) ? [...scope.value.allowed] : undefined

    const codeOutcome = yield* AutomationCode.run(codemode, info.action, {
      state: info.state ?? null,
      now,
      runs: row.runCount,
      ...(row.actorSessionId !== null && { caller: { sessionId: row.actorSessionId, projectId: row.projectId } }),
      ...(allowedExternalServers !== undefined && { allowedExternalServers }),
      ...(options?.event !== undefined && { event: AutomationEventStream.input(options.event) }),
    })

    if (!codeOutcome.ok) {
      yield* recordCodeFailure(row, info, now, codeOutcome, options?.manual === true)

      return
    }

    const send = codeOutcome.send
    let finalOutput: string | null = codeOutcome.output ?? null
    let lastMessageId: string | undefined

    if (send !== undefined) {
      const checked = yield* Effect.result(requireChecked(info, send.target))

      if (Result.isFailure(checked)) {
        yield* recordCodeFailure(
          row,
          info,
          now,
          {
            ok: false,
            error: checked.failure.message,
            output: codeOutcome.output,
            invalid: true,
          },
          options?.manual === true,
          "target",
          send.target,
        )

        return
      }

      const delivered = yield* Effect.result(deliverChecked(info, send.prompt, checked.success, run, true))

      if (Result.isFailure(delivered)) {
        yield* recordCodeFailure(
          row,
          info,
          now,
          {
            ok: false,
            error: delivered.failure.message,
            output: codeOutcome.output,
            invalid: true,
          },
          options?.manual === true,
          "target",
          send.target,
        )

        return
      }

      finalOutput = AutomationCode.handoffOutput(delivered.success.summary, codeOutcome.output)
      lastMessageId = delivered.success.messageId
    }

    const ended = yield* Clock.currentTimeMillis
    const done = codeOutcome.done === true

    const next: SettlePatch = options?.manual
      ? done
        ? { status: "done", nextDueAt: null }
        : {}
      : advancePatch(row, info, ended, done, options?.event)

    yield* store.settle(
      row,
      {
        runCount: run,
        failures: 0,
        retryAt: null,
        lastRunAt: now,
        ...(lastMessageId !== undefined && { lastMessageId }),
        lastOutcome: outcomeTag,
        lastOutput: finalOutput === null ? null : yield* kept(row, finalOutput),
        ...(codeOutcome.state !== undefined && { state: codeOutcome.state }),
        timeUpdated: ended,
        ...next,
      },
      { evenIfPaused: true },
    )
  })

  return { pauseWith, executeRow, kept, checkSavedTarget, checkTarget, withRunLock: runLocks.withLock }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/AutomationExecutor") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    AutomationStore.node,
    AutomationNotice.node,
    CodeMode.node,
    ToolOutput.node,
    Session.node,
    SessionStore.node,
    Agents.node,
  ],
})
