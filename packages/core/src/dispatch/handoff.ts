import { messageOf } from "@vibest/schema/error"
import type { Actor } from "@vibest/schema/event"
import type { PluginsNotActive, SessionRefused } from "@vibest/schema/plugin"
import {
  type ExecutionAllocationFailed,
  type HarnessId,
  type HarnessUnavailable,
  NoHarnessChosen,
  type NoRuntime,
  Session,
  SessionNotFound,
  HandoffRefused,
  SessionLaunchFailed,
  SessionBusy,
} from "@vibest/schema/session"
import { Cause, Effect, Exit, Predicate, Ref } from "effect"

import { archived, exitedAt, terminalOf } from "../database/rows.ts"
import { Harness, preflight } from "../harness.ts"
import { Harnesses, unprovided } from "../harness/registry.ts"
import { Identity } from "../identity.ts"
import { Plugins, type Routing } from "../plugin.ts"
import { Runtimes, type Terminal } from "../runtime/registry.ts"
import { Executions } from "../session/executions.ts"
import { carrierLabel } from "../session/handoff-input.ts"
import { Launcher } from "../session/launcher.ts"
import { SessionLive } from "../session/live.ts"
import { SessionLocks } from "../session/locks.ts"
import { SessionStore } from "../session/store.ts"
import { withTask } from "../session/system-prompt.ts"
import type * as Start from "./start.ts"

export interface HandoffInput {
  readonly harness?: HarnessId | undefined
  readonly provider?: string | undefined
  readonly model?: string | undefined
}

export interface HandedOff {
  readonly sessionId: Session.Id
  readonly harness: string
  readonly provider?: string
  readonly model?: string
  readonly runtime: string
  readonly message: string
}

export type HandoffError =
  | ExecutionAllocationFailed
  | SessionNotFound
  | HandoffRefused
  | SessionBusy
  | SessionRefused
  | PluginsNotActive
  | HarnessUnavailable
  | NoHarnessChosen
  | NoRuntime
  | SessionLaunchFailed

export type Handoff = (id: Session.Id, input: HandoffInput, actor: Actor) => Effect.Effect<HandedOff, HandoffError>

export const make = (start: Effect.Success<typeof Start.make>) =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const sessionLive = yield* SessionLive.Service
    const runtimes = yield* Runtimes.Service
    const harness = yield* Harness.Service
    const harnesses = yield* Harnesses.Service
    const plugins = yield* Plugins.Service
    const locks = yield* SessionLocks.Service
    const launcher = yield* Launcher.Service
    const executions = yield* Executions.Service
    const self = yield* Identity.Service
    const { startOf, provided, chosenRuntime } = start

    const closed = (terminal: ReturnType<typeof terminalOf>) =>
      terminal === null
        ? Effect.succeed(undefined)
        : runtimes.route(terminal.runtime).pipe(
            Effect.flatMap((h) => h.close(terminal.target)),
            Effect.as(undefined),
            Effect.catch((e) =>
              Effect.succeed(Predicate.isTagged(e, "RuntimeError") && e.code === "not_found" ? undefined : e.message),
            ),
          )

    const handoff: Handoff = Effect.fn("Dispatch.handoff")(function* (
      id: Session.Id,
      input: HandoffInput,
      actor: Actor,
    ) {
      const session = yield* sessionStore.getSession(id)

      if (session === undefined || archived(session))
        return yield* new SessionNotFound({
          sessionId: id,
          message: session === undefined ? `No session ${id} here` : `${id} was archived`,
        })

      if (session.parentSessionId === null && !(yield* sessionStore.startedByRemote(id)))
        return yield* new HandoffRefused({
          sessionId: id,
          message: `${id} is a root session; run vibest --resume ${id} --harness <harness> to switch it`,
        })

      if (!(yield* sessionLive.beginHandoff(id)))
        return yield* new SessionBusy({ sessionId: id, message: `${id}: a handoff is in progress` })

      return yield* Effect.gen(function* () {
        const from = session.choice

        const decision = yield* plugins.start(
          {
            directory: "",
            agent: session.agent,
            parentSessionId: session.parentSessionId ?? undefined,
            prompt: "",
            harness: input.harness,
            provider: input.provider,
            model: input.model,
            harnesses: [],
            environmentId: self.id,
            runtime: from.runtime || undefined,
            parentRuntime: undefined,
          },
          {
            type: "stored",
            stored: { harness: from.harness, provider: from.provider ?? undefined, model: from.model ?? undefined },
          },
        )

        if (decision.harness === undefined) return yield* new NoHarnessChosen({ known: [] })
        const harnessId = decision.harness

        if (harnesses.find(harnessId) === undefined) return yield* unprovided(harnessId, harnesses.all)
        yield* preflight(harnessId, decision.provider ?? null, decision.model ?? null).pipe(
          Effect.provideService(Harness.Service, harness),
          Effect.provideService(Harnesses.Service, harnesses),
        )
        const rt = yield* chosenRuntime(decision)

        const choice = {
          harness: harnessId,
          provider: decision.provider ?? null,
          model: decision.model ?? null,
          runtime: rt.id,
        }

        if (
          choice.harness === from.harness &&
          choice.provider === from.provider &&
          choice.model === from.model &&
          choice.runtime === from.runtime
        )
          return yield* new HandoffRefused({ sessionId: id, message: `${id} already runs on ${carrierLabel(choice)}` })

        const routing: Routing = { decisions: decision.decisions, trace: decision.trace }

        const carrier = {
          harness: choice.harness,
          ...(choice.provider !== null && { provider: choice.provider }),
          ...(choice.model !== null && { model: choice.model }),
          runtime: choice.runtime,
        }

        const live = session.process !== null && exitedAt(session) === null

        if (live && session.process?.placedAt === null)
          return yield* new HandoffRefused({ sessionId: id, message: `${id} is starting; hand it off once it runs` })

        const start = yield* startOf({ ...session, choice }, routing)
        const earlier = yield* sessionStore.conversationOf(id, choice.harness, choice.provider)

        const resumed = start.resume !== undefined && (yield* sessionStore.canResumeConversation(id, start.resume))

        const opened = yield* Ref.make<Terminal | undefined>(undefined)
        const kept = yield* Ref.make(false)

        const candidate = live
          ? yield* Effect.acquireRelease(sessionStore.startCandidate(id, start), (started, exit) =>
              Effect.gen(function* () {
                if (yield* Ref.get(kept)) return
                const terminal = yield* Ref.get(opened)

                if (terminal !== undefined) yield* rt.close(terminal).pipe(Effect.ignore)
                yield* sessionStore.endOther(
                  id,
                  started,
                  "launch_failed",
                  Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)
                    ? messageOf(Cause.squash(exit.cause))
                    : "the handoff was given up",
                )
              }),
            )
          : undefined

        if (candidate !== undefined) {
          const view = (yield* sessionStore.getSession(id, candidate))!
          const old = terminalOf(session)

          yield* launcher
            .candidate(rt, { ...view, choice }, candidate, old?.runtime === rt.id ? old.target : undefined)
            .pipe(
              Effect.tap((terminal) => Ref.set(opened, terminal)),
              Effect.uninterruptible,
              Effect.flatMap((terminal) =>
                Effect.flatMap(harnesses.get(choice.harness), (adapter) =>
                  executions.awaitCandidate(rt, terminal, adapter, session, candidate),
                ),
              ),
              Effect.catchCause(
                (cause) =>
                  new SessionLaunchFailed({
                    message: `${choice.harness} did not start: ${messageOf(Cause.squash(cause))}`,
                  }),
              ),
            )
        }

        const switched = yield* locks.withLock(id)(
          Effect.gen(function* () {
            const before = yield* sessionStore.getSession(id)

            const notice = yield* launcher.handoffNotice(session, {
              actor,
              interrupted: candidate !== undefined && before?.openExecution != null,
              resumedAfter: resumed ? earlier?.lastExecution : undefined,
            })

            const bootstrap = !resumed && (yield* harnesses.get(choice.harness)).systemPromptInPrompt

            const text =
              notice !== undefined && bootstrap ? withTask(yield* launcher.systemPromptOf(session), notice) : notice

            const done = yield* sessionStore.switchCarrier(
              id,
              {
                ...carrier,
                routing,
                ...(candidate !== undefined && { processId: candidate }),
                actor,
              },
              text,
              `handed off to ${carrierLabel(choice)}`,
            )

            yield* Ref.set(kept, done !== undefined)

            if (done === undefined || candidate === undefined || before === undefined) return { done }

            if (before.process === null || exitedAt(before) !== null) return { done }
            const failed = yield* closed(terminalOf(before))

            if (failed === undefined && done.old !== null) yield* sessionStore.endOther(id, done.old, "handoff")

            return { done, failed }
          }).pipe(Effect.uninterruptible),
        )

        if (switched.done === undefined)
          return yield* new SessionNotFound({ sessionId: id, message: `${id} was archived during the handoff` })

        yield* launcher.recount(rt.id, session.projectId).pipe(Effect.ignore)

        return {
          sessionId: session.id,
          ...carrier,
          message: live
            ? `${session.id} now runs on ${carrierLabel(choice)}${resumed ? ", resuming its earlier conversation there" : ""}${switched.failed === undefined ? "" : `; the old carrier could not be closed (${switched.failed}) and still runs`}`
            : `${session.id} will run on ${carrierLabel(choice)} when its next input starts it`,
        }
      }).pipe(
        Effect.catchTag("AgentNotFound", (e) => new SessionLaunchFailed({ message: e.message })),
        Effect.scoped,
        Effect.ensuring(sessionLive.endHandoff(id)),
      )
    }, provided)

    return handoff
  })
