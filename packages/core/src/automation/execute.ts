import { Automation } from "@vibest/schema/automation"
import { messageOf } from "@vibest/schema/error"
import { Session as SessionSchema } from "@vibest/schema/session"
import { Clock, Effect, Option, Result } from "effect"

import type { AgentMcpScope } from "../agent/mcp-scope.ts"
import type { CodeMode } from "../codemode.ts"
import type { Session } from "../session.ts"
import { ToolOutput } from "../tool-output.ts"
import { AutomationCode } from "./code.ts"
import { AutomationEventStream } from "./event.ts"
import type { AutomationNotice } from "./notice.ts"
import { followingSlot, isFinished } from "./schedule.ts"
import { type AutomationRow, parseEventPosition, type SettlePatch, toInfo } from "./sql.ts"
import type { AutomationStore } from "./store.ts"

const MINUTE = 60_000
export const LATE_AFTER = MINUTE
export const FAILED_RETRY = 5 * MINUTE
const CODE_FAILED_RETRY = MINUTE
export const MAX_CODE_FAILURES = 3
const MAX_EVENT_PROMPT_BYTES = 32_768

const deliverySummary = (sessionId: string, created: boolean): string =>
  `${created ? "Ran agent session" : "Sent prompt to"} ${sessionId}`

export interface ExecuteDeps {
  readonly store: AutomationStore.Interface
  readonly notifyPaused: (
    info: Automation.Info,
    reason: string,
    at: number,
    cause: AutomationNotice.Cause,
  ) => Effect.Effect<void>
  readonly codemode: CodeMode.Interface
  readonly toolOutput: ToolOutput.Interface
  readonly sessions: Session.Interface
  readonly resolveMcpScope: (sessionId: string) => Effect.Effect<Option.Option<AgentMcpScope>>
  readonly folderOf: (info: Automation.Info) => Effect.Effect<string, Automation.InvalidError>
  readonly checkTarget: (
    creator: string | undefined,
    projectId: string,
    target: Automation.Target,
  ) => Effect.Effect<void, Automation.InvalidError>
}

export interface ExecuteOptions {
  readonly event?: AutomationEventStream.Message | undefined
  readonly manual?: boolean | undefined
}

interface DeliveryOutcome {
  readonly summary: string
  readonly messageId: string
}

export const createExecutor = ({
  store,
  notifyPaused,
  codemode,
  toolOutput,
  sessions,
  resolveMcpScope,
  folderOf,
  checkTarget,
}: ExecuteDeps) => {
  const kept = (row: AutomationRow, text: string) =>
    toolOutput.boundText({ text, label: `automation_${row.id}`, projectId: row.projectId })

  const pauseWith = Effect.fn("Automation.pauseWith")(function* (
    row: AutomationRow,
    now: number,
    reason: string,
    extra?: Pick<SettlePatch, "failures" | "lastRunAt">,
    cause: AutomationNotice.Cause = "run",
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

    yield* notifyPaused(info, reason, now, cause)
  })

  const resolveTarget = (info: Automation.Info, target: Automation.Target | undefined): Automation.Target | undefined =>
    target ??
    info.target ??
    (info.actor.type === "session"
      ? { type: "send", sessionId: SessionSchema.Reference.make(info.actor.sessionId) }
      : undefined)

  const deliverPrompt = Effect.fn("Automation.deliverPrompt")(function* (
    info: Automation.Info,
    promptText: string,
    target: Automation.Target | undefined,
    run: number,
    isCodeAction: boolean,
  ): Effect.fn.Return<DeliveryOutcome, Automation.InvalidError> {
    const resolved = resolveTarget(info, target)

    if (resolved === undefined) {
      return yield* new Automation.InvalidError({
        message: "An automation created by the user needs a target: { type: send, sessionId } or { type: run, agent }",
      })
    }

    const messageId = isCodeAction ? `aut:${info.automationId}:${run}:send` : `aut:${info.automationId}:${run}`

    const creator = Automation.actorSessionId(info.actor)

    yield* checkTarget(creator, info.projectId, resolved)

    if (resolved.type === "send") {
      yield* sessions
        .send(resolved.sessionId, promptText, info.actor, messageId)
        .pipe(Effect.mapError((error) => new Automation.InvalidError({ message: messageOf(error) })))

      return { summary: deliverySummary(resolved.sessionId, false), messageId }
    }

    const root = yield* folderOf(info)

    const ran = yield* sessions
      .run({
        machine: { id: "local" },
        root,
        projectId: info.projectId,
        name: info.name,
        prompt: promptText,
        agent: resolved.agent,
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
  ) {
    const ended = yield* Clock.currentTimeMillis
    const strikes = row.failures + 1
    const reason = outcome.output === undefined ? outcome.error : `${outcome.error}\n${outcome.output}`
    const formatOutput = (prefix = "") => kept(row, prefix + reason)

    if (info.trigger.type === "event") {
      yield* pauseWith(row, now, yield* formatOutput(), { failures: strikes, lastRunAt: now }, cause)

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
    )
  })

  const executeRow = Effect.fn("Automation.executeRow")(function* (
    row: AutomationRow,
    now: number,
    options?: ExecuteOptions,
  ) {
    const info = toInfo(row)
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

      const resolved = resolveTarget(info, undefined)

      if (
        !options?.event &&
        !options?.manual &&
        resolved !== undefined &&
        resolved.type === "send" &&
        row.lastMessageId !== null &&
        (yield* store.hasPendingInboxMessage(resolved.sessionId, row.lastMessageId))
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

      const delivered = yield* Effect.result(deliverPrompt(info, promptText, undefined, run, false))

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
      const delivered = yield* Effect.result(deliverPrompt(info, send.prompt, send.target, run, true))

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

  return { pauseWith, executeRow, kept }
}
