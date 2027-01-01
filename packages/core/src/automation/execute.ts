import { Automation } from "@vibest/schema/automation"
import { messageOf } from "@vibest/schema/error"
import { Session as SessionSchema } from "@vibest/schema/session"
import { KeyedMutex } from "@vibest/util/keyed-mutex"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, Layer, Option, Result, Schema } from "effect"

import { type AgentMcpScope, sessionMcpScope } from "../agent/mcp-scope.ts"
import { Agents } from "../agent/registry.ts"
import { CodeMode } from "../codemode.ts"
import { archived } from "../database/rows.ts"
import { Session } from "../session.ts"
import { SessionStore } from "../session/store.ts"
import { Transcript } from "../session/transcript.ts"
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
  | (Automation.RunTarget & {
      readonly sessionId?: SessionSchema.Id | undefined
    })

const deliverySummary = (sessionId: string, created: boolean): string =>
  `${created ? "Ran agent session" : "Sent prompt to"} ${sessionId}`

export interface ExecuteOptions {
  readonly event?: AutomationEventStream.Message | undefined
  readonly manual?: boolean | undefined
}

interface DeliveryOutcome {
  readonly summary: string
  readonly messageId: string
  readonly agentSessionId?: SessionSchema.Id | undefined
}

const runSessionMode = (target: Automation.RunTarget): Automation.RunSession => target.session ?? "new"

const checkedSend = (sessionId: SessionSchema.Id): CheckedTarget => ({ type: "send", sessionId })

const acceptSession = (id: string) => Schema.decodeUnknownEffect(SessionSchema.Id)(id).pipe(Effect.orDie)

export const make = Effect.gen(function* () {
  const store = yield* AutomationStore.Service
  const notice = yield* AutomationNotice.Service
  const codemode = yield* CodeMode.Service
  const toolOutput = yield* ToolOutput.Service
  const sessions = yield* Session.Service
  const sessionStore = yield* SessionStore.Service
  const transcript = yield* Transcript.Service
  const agents = yield* Agents.Service
  const runLocks = yield* KeyedMutex.make<Automation.ID>()
  const notifyPaused = notice.paused

  const resolveMcpScope = (sessionId: string) => sessionMcpScope(sessionStore, agents, sessionId)

  const reusableAgentSession = Effect.fn("Automation.reusableAgentSession")(function* (
    projectId: string,
    agentSessionId: SessionSchema.Id | undefined,
    target: Automation.RunTarget,
  ): Effect.fn.Return<SessionSchema.Id | undefined> {
    if (runSessionMode(target) !== "same" || agentSessionId === undefined) return undefined
    const stored = yield* sessionStore.getSession(agentSessionId)

    if (stored === undefined || archived(stored) || stored.projectId !== projectId || stored.agent !== target.agent)
      return undefined

    return stored.id
  })

  const checkTarget = Effect.fn("Automation.checkTarget")(function* (
    creator: string | undefined,
    projectId: string,
    target: Automation.Target,
    agentSessionId?: SessionSchema.Id,
  ): Effect.fn.Return<CheckedTarget, Automation.InvalidError> {
    if (target.type === "run") {
      if (creator === undefined)
        return yield* new Automation.InvalidError({
          message:
            "An agent target starts each run as a child of the session that created the automation, and a user-created automation has none; create it from a session, or give a session target",
        })

      const sessionId = yield* reusableAgentSession(projectId, agentSessionId, target)

      if (sessionId !== undefined) return { ...target, sessionId }

      const owner = Schema.is(SessionSchema.Id)(creator) ? yield* sessionStore.getSession(creator) : undefined

      if (owner === undefined || archived(owner))
        return yield* new Automation.InvalidError({
          message: `The session that created this automation (${creator}) no longer exists; an agent target starts each run as its child`,
        })

      if (owner.projectId !== projectId)
        return yield* new Automation.InvalidError({
          message: `The session that created this automation (${creator}) moved to another project`,
        })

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

  const requireChecked = Effect.fn("Automation.requireChecked")(function* (
    info: Automation.Info,
    saved: CheckedTarget | undefined,
    override: Automation.Target | undefined,
  ): Effect.fn.Return<CheckedTarget, Automation.InvalidError> {
    if (override !== undefined)
      return yield* checkTarget(Automation.actorSessionId(info.actor), info.projectId, override, info.agentSessionId)

    if (saved !== undefined) return saved

    if (info.actor.type === "session") return checkedSend(yield* acceptSession(info.actor.sessionId))

    return yield* new Automation.InvalidError({
      message: "An automation created by the user needs a target: { type: send, sessionId } or { type: run, agent }",
    })
  })

  const archivePreviousRun = Effect.fn("Automation.archivePreviousRun")(function* (
    info: Automation.Info,
    previousMessageId: string | null,
    startedSessionId: SessionSchema.Id,
  ): Effect.fn.Return<string | undefined> {
    if (previousMessageId === null) return undefined
    const previousId = yield* store.previousRunSession(info.projectId, previousMessageId)

    if (previousId === undefined || previousId === startedSessionId || previousId === info.agentSessionId)
      return undefined
    const previous = yield* sessionStore.getSession(previousId)

    if (
      previous === undefined ||
      archived(previous) ||
      previous.openExecution !== null ||
      previous.asks ||
      previous.status === "blocked"
    )
      return undefined

    if (yield* store.isPreviousRunRetained(info.projectId, previousId, previousMessageId)) return undefined
    const userMessages = yield* transcript.userMessageCount(previousId)
    const ownMessages = yield* store.ownRunMessageCount(info.projectId, previousId, previousMessageId)

    if (userMessages === undefined || userMessages > ownMessages) return undefined

    const outcome = yield* sessions
      .archive(previousId, { actor: { type: "vibest" }, idleSinceAt: previous.lastActiveAt })
      .pipe(
        Effect.catchTags({
          SessionBusy: () => Effect.succeed(undefined),
          SessionArchiveRefused: () => Effect.succeed(undefined),
          SessionNotFound: () => Effect.succeed(undefined),
        }),
        Effect.catch((error) =>
          Effect.logWarning("failed to archive previous automation session", {
            automationId: info.automationId,
            sessionId: previousId,
            error: messageOf(error),
          }).pipe(Effect.as(undefined)),
        ),
      )

    if (outcome === undefined) return undefined
    const saved = outcome.reasons.filter((reason) => reason.includes("refs/vibest/"))

    return saved.length === 0 ? undefined : `Archived ${previousId}: ${saved.join("; ")}`
  })

  const deliverChecked = Effect.fn("Automation.deliverChecked")(function* (
    info: Automation.Info,
    promptText: string,
    checked: CheckedTarget,
    run: number,
    isCodeAction: boolean,
    previousMessageId: string | null,
  ): Effect.fn.Return<DeliveryOutcome, Automation.InvalidError> {
    const messageId = isCodeAction ? `aut:${info.automationId}:${run}:send` : `aut:${info.automationId}:${run}`

    if (checked.type === "send") {
      yield* sessions
        .send(checked.sessionId, promptText, info.actor, messageId)
        .pipe(Effect.mapError((error) => new Automation.InvalidError({ message: messageOf(error) })))

      return { summary: deliverySummary(checked.sessionId, false), messageId }
    }

    if (checked.sessionId !== undefined) {
      yield* sessions
        .send(checked.sessionId, promptText, info.actor, messageId)
        .pipe(Effect.mapError((error) => new Automation.InvalidError({ message: messageOf(error) })))

      return { summary: deliverySummary(checked.sessionId, false), messageId, agentSessionId: checked.sessionId }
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

    const same = runSessionMode(checked) === "same"
    const archivedNote = same ? undefined : yield* archivePreviousRun(info, previousMessageId, ran.sessionId)
    const baseSummary = deliverySummary(ran.sessionId, true)

    return {
      summary: archivedNote === undefined ? baseSummary : `${baseSummary}\n${archivedNote}`,
      messageId,
      ...(same && { agentSessionId: ran.sessionId }),
    }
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

  const checkSavedTarget = (info: Automation.Info): Effect.Effect<CheckedTarget | undefined, Automation.InvalidError> =>
    Effect.gen(function* () {
      if (info.invalidTarget !== undefined)
        return yield* new Automation.InvalidError({
          message: "Saved target is invalid; select a local session or agent",
        })

      if (info.target === undefined) return undefined

      return yield* checkTarget(Automation.actorSessionId(info.actor), info.projectId, info.target, info.agentSessionId)
    })

  const isRunTargetBusy = Effect.fn("Automation.isRunTargetBusy")(function* (
    row: AutomationRow,
    info: Automation.Info,
    target: Extract<CheckedTarget, { readonly type: "run" }>,
  ) {
    if (runSessionMode(target) === "same")
      return target.sessionId !== undefined && (yield* store.isSessionBusy(target.sessionId))

    return row.lastMessageId !== null && (yield* store.hasUnfinishedRun(info.projectId, row.lastMessageId))
  })

  const skipScheduled = Effect.fn("Automation.skipScheduled")(function* (
    row: AutomationRow,
    info: Automation.Info,
    now: number,
  ) {
    const ended = yield* Clock.currentTimeMillis

    yield* store.settle(row, {
      lastOutcome: "skipped",
      retryAt: null,
      ...advancePatch(row, info, ended, false),
      timeUpdated: now,
    })
  })

  const executeRow = Effect.fn("Automation.executeRow")(function* (
    row: AutomationRow,
    now: number,
    options?: ExecuteOptions,
  ) {
    const info = toInfo(row)
    const saved = yield* Effect.result(checkSavedTarget(info))

    if (Result.isFailure(saved)) return yield* pauseWith(row, now, saved.failure.message, { lastRunAt: now }, "target")
    const scheduled = !options?.event && !options?.manual

    if (scheduled && saved.success?.type === "run" && (yield* isRunTargetBusy(row, info, saved.success))) {
      yield* skipScheduled(row, info, now)

      return
    }

    const run = row.runCount + 1
    const dueAt = row.nextDueAt ?? now
    const late = scheduled && now - dueAt >= LATE_AFTER
    const outcomeTag: Automation.Outcome = late ? "late" : "fired"

    if (info.action.type === "prompt") {
      const promptText = options?.event
        ? AutomationEventStream.prompt(info.action.prompt, options.event)
        : info.action.prompt

      if (options?.event && ToolOutput.utf8ByteLength(promptText) > MAX_EVENT_PROMPT_BYTES) {
        yield* pauseWith(row, now, "Event prompt exceeds 32 KiB", { lastRunAt: now })

        return
      }

      const checked = yield* Effect.result(requireChecked(info, saved.success, undefined))

      if (Result.isFailure(checked)) {
        yield* pauseWith(row, now, checked.failure.message, { lastRunAt: now }, "target")

        return
      }

      const target = checked.success
      const previous = scheduled ? row.lastMessageId : null

      if (
        previous !== null &&
        target.type === "send" &&
        (yield* store.hasPendingInboxMessage(target.sessionId, previous, info.actor))
      ) {
        yield* skipScheduled(row, info, now)

        return
      }

      const delivered = yield* Effect.result(deliverChecked(info, promptText, target, run, false, row.lastMessageId))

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
          ...(delivered.success.agentSessionId !== undefined && { agentSessionId: delivered.success.agentSessionId }),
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
    let agentSessionId: SessionSchema.Id | undefined

    if (send !== undefined) {
      const checked = yield* Effect.result(requireChecked(info, saved.success, send.target))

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

      const delivered = yield* Effect.result(
        deliverChecked(info, send.prompt, checked.success, run, true, row.lastMessageId),
      )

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
      agentSessionId = delivered.success.agentSessionId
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
        ...(agentSessionId !== undefined && { agentSessionId }),
        lastOutcome: outcomeTag,
        lastOutput: finalOutput === null ? null : yield* kept(row, finalOutput),
        ...(codeOutcome.state !== undefined && { state: codeOutcome.state }),
        timeUpdated: ended,
        ...next,
      },
      { evenIfPaused: true },
    )
  })

  return {
    pauseWith,
    executeRow,
    kept,
    checkSavedTarget,
    checkTarget,
    withRunLock: runLocks.withLock,
  }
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
    Transcript.node,
    Agents.node,
  ],
})
