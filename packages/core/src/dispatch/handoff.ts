import { messageOf } from "@vibest/schema/error"
import type { Sender } from "@vibest/schema/event"
import { NoHarnessChosen, NoSuchSession, HandoffRefused, LaunchFailed, SessionBusy } from "@vibest/schema/session"
import { Cause, Effect, Predicate, Ref } from "effect"

import { type SessionRow, archived, exitedAt, terminalOf } from "../database/rows.ts"
import { Harness, preflight, startableOptions } from "../harness.ts"
import { Harnesses, unprovided } from "../harness/registry.ts"
import { Identity } from "../identity.ts"
import { IssueStore } from "../issue/store.ts"
import { Plugins, type Routing } from "../plugin.ts"
import { Runtimes, type Terminal } from "../runtime/registry.ts"
import { Secret } from "../secret/secret.ts"
import { Executions } from "../session/executions.ts"
import { Launcher } from "../session/launcher.ts"
import { SessionLive } from "../session/live.ts"
import { SessionLocks } from "../session/locks.ts"
import { unwrapped } from "../session/replies.ts"
import { senderLabel } from "../session/sql-reads.ts"
import { SessionStore } from "../session/store.ts"
import { carrierLabel, handoffInput } from "./handoff-input.ts"
import { type Handoff, type HandoffInput } from "./handoff-port.ts"
import { RemotePort, type Unreached } from "./remote-port.ts"
import type * as Start from "./start.ts"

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
    const remotePort = yield* RemotePort.Service
    const identity = yield* Identity.Service
    const issueStore = yield* IssueStore.Service
    const secrets = yield* Secret.Service
    const { startOf, provided, machinesListing, chosenRuntime } = start

    const isHere = (machine: string) => machine === "" || machine === "local" || machine === identity.name

    const onMachine = (
      session: SessionRow,
      requested: {
        readonly harness: string | undefined
        readonly provider: string | undefined
        readonly model: string | undefined
      },
      by: Sender,
    ) =>
      Effect.gen(function* () {
        const { id } = session
        const from = session.choice
        const machine = from.machine

        if (
          requested.harness === from.harness &&
          (requested.provider ?? null) === from.provider &&
          (requested.model ?? null) === from.model
        )
          return yield* new HandoffRefused({ id, message: `${id} already runs on ${carrierLabel(from)}` })

        const answer = yield* remotePort
          .push(machine, id, { handoff: requested })
          .pipe(Effect.mapError((e: Unreached) => new LaunchFailed({ message: e.message })))

        if (answer.refused !== undefined) return yield* new LaunchFailed({ message: `${machine}: ${answer.refused}` })

        if (answer.archived === true)
          return yield* new NoSuchSession({ id, message: `${id} was archived on ${machine}` })
        const chosen = answer.choice

        if (chosen === undefined)
          return yield* new LaunchFailed({ message: `${machine} did not say what ${id} runs on` })

        const carrier = {
          harness: chosen.harness,
          ...(chosen.provider !== undefined && { provider: chosen.provider }),
          ...(chosen.model !== undefined && { model: chosen.model }),
          runtime: from.runtime,
        }

        const done = yield* locks.withLock(id)(
          sessionStore.switchCarrier(id, { ...carrier, machine, by }, undefined, `handed off on ${machine}`),
        )

        if (done === undefined)
          return yield* new NoSuchSession({ id, message: `${id} was archived during the handoff` })

        return {
          id,
          ...carrier,
          message:
            answer.message ??
            `${id} now runs on ${machine} (${carrierLabel({ harness: carrier.harness, provider: chosen.provider ?? null, model: chosen.model ?? null })})`,
        }
      })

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

    const handoff: Handoff = Effect.fn("Dispatch.handoff")(function* (id: string, input: HandoffInput, by: Sender) {
      const session = yield* sessionStore.getSession(id)

      if (session === undefined || archived(session))
        return yield* new NoSuchSession({
          id,
          message: session === undefined ? `no session ${id}` : `${id} was archived`,
        })

      if (session.parentId === null && !(yield* sessionStore.startedByRemote(id)))
        return yield* new HandoffRefused({
          id,
          message: `${id} is the entry session; run bare vibest --harness in its terminal to switch it`,
        })

      if (!(yield* sessionLive.beginHandoff(id)))
        return yield* new SessionBusy({ id, message: `${id}: a handoff is in progress` })

      return yield* Effect.gen(function* () {
        const from = session.choice
        const here = from.machine
        const target = input.machine === undefined ? here : isHere(input.machine) ? "" : input.machine
        const provider = input.provider ?? (input.harness === undefined ? (from.provider ?? undefined) : undefined)

        const model =
          input.model ??
          (input.harness === undefined && input.provider === undefined ? (from.model ?? undefined) : undefined)

        if (target !== here)
          return yield* new HandoffRefused({
            id,
            message: `${id} runs on ${here === "" ? identity.name : here}; a handoff to another machine is not supported yet`,
          })

        if (here !== "")
          return yield* onMachine(session, { harness: input.harness ?? from.harness, provider, model }, by)

        const { root } = yield* launcher.locate(session).pipe(Effect.orElseSucceed(() => ({ root: "" })))
        const task = (yield* sessionStore.sessionRecord(id, Number.MAX_SAFE_INTEGER)).task

        const decision = yield* plugins.start({
          project: root,
          agent: session.agent,
          parentSessionId: session.parentId ?? undefined,
          prompt: secrets.redact(task === undefined ? "" : unwrapped(task)),
          harness: input.harness ?? from.harness,
          provider,
          model,
          harnesses: yield* startableOptions.pipe(
            Effect.provideService(Harness.Service, harness),
            Effect.provideService(Harnesses.Service, harnesses),
          ),
          machine: { id: "local" },
          runtime: from.runtime || undefined,
          parentRuntime: undefined,
          machines: yield* machinesListing,
          issues: (yield* issueStore.list(session.projectId))
            .filter((issue) => issue.sessions.includes(id))
            .map((issue) => ({ ref: `I-${issue.number}`, title: issue.title })),
          handoff: {
            from: {
              harness: from.harness,
              provider: from.provider ?? undefined,
              model: from.model ?? undefined,
            },
          },
        })

        if (decision.machine.id !== "local")
          return yield* new HandoffRefused({
            id,
            message: `a placement plugin chose ${decision.machine.id}, and a handoff to another machine is not supported yet`,
          })

        if (decision.harness === undefined) return yield* new NoHarnessChosen({ runnable: [] })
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
          machine: "",
        }

        if (
          choice.harness === from.harness &&
          choice.provider === from.provider &&
          choice.model === from.model &&
          choice.runtime === from.runtime
        )
          return yield* new HandoffRefused({ id, message: `${id} already runs on ${carrierLabel(choice)}` })

        const routing: Routing = { decidedBy: decision.decidedBy, trace: decision.trace }

        const carrier = {
          harness: choice.harness,
          ...(choice.provider !== null && { provider: choice.provider }),
          ...(choice.model !== null && { model: choice.model }),
          runtime: choice.runtime,
        }

        const live = session.process !== null && exitedAt(session) === null

        if (live && session.process?.placedAt === null)
          return yield* new HandoffRefused({ id, message: `${id} is starting; hand it off once it runs` })

        const start = yield* startOf({ ...session, choice }, routing)
        const earlier = yield* sessionStore.conversationOf(id, choice.harness, choice.provider)
        const resumed = earlier !== undefined && start.resume === earlier.conversation

        const candidate = live ? yield* sessionStore.startCandidate(id, start) : undefined
        const opened = yield* Ref.make<Terminal | undefined>(undefined)

        if (candidate !== undefined) {
          const view = (yield* sessionStore.getSession(id, candidate))!
          const old = terminalOf(session)

          yield* launcher
            .candidate(rt, { ...view, choice }, candidate, old?.runtime === rt.id ? old.target : undefined)
            .pipe(
              Effect.tap((terminal) => Ref.set(opened, terminal)),
              Effect.flatMap((terminal) =>
                Effect.flatMap(harnesses.get(choice.harness), (adapter) =>
                  executions.awaitCandidate(rt, terminal, adapter, id, candidate),
                ),
              ),
              Effect.catchCause((cause) =>
                Effect.gen(function* () {
                  const reason = `${choice.harness} did not start: ${messageOf(Cause.squash(cause))}`
                  const terminal = yield* Ref.get(opened)

                  if (terminal !== undefined) yield* rt.close(terminal).pipe(Effect.ignore)
                  yield* sessionStore.endOther(id, candidate, "launch_failed", reason)

                  return yield* new LaunchFailed({ message: reason })
                }),
              ),
            )
        }

        const switched = yield* locks.withLock(id)(
          Effect.gen(function* () {
            const before = yield* sessionStore.getSession(id)
            const record = yield* sessionStore.sessionRecord(id, resumed ? earlier.lastExecution : 0)
            const issues = (yield* issueStore.list(session.projectId)).filter((issue) => issue.sessions.includes(id))

            const text = handoffInput({
              id,
              agent: session.agent,
              from: carrierLabel(from),
              by: senderLabel(by),
              interrupted: candidate !== undefined && before?.openExecution != null,
              resumed,
              task: record.task,
              issues: issues.map((issue) => ({ ref: `I-${issue.number}`, title: issue.title })),
              entries: record.entries,
            })

            const done = yield* sessionStore.switchCarrier(
              id,
              {
                ...carrier,
                machine: choice.machine,
                routing,
                ...(candidate !== undefined && { process: candidate }),
                by,
              },
              text,
              `handed off to ${carrierLabel(choice)}`,
            )

            if (done === undefined || candidate === undefined || before === undefined) return { done }

            if (before.process === null || exitedAt(before) !== null) return { done }
            const failed = yield* closed(terminalOf(before))

            if (failed === undefined && done.old !== null) yield* sessionStore.endOther(id, done.old, "handoff")

            return { done, failed }
          }),
        )

        if (switched.done === undefined) {
          const terminal = yield* Ref.get(opened)

          if (terminal !== undefined) yield* rt.close(terminal).pipe(Effect.ignore)

          if (candidate !== undefined)
            yield* sessionStore.endOther(id, candidate, "launch_failed", `${id} was archived during the handoff`)

          return yield* new NoSuchSession({ id, message: `${id} was archived during the handoff` })
        }

        yield* launcher.recount(rt.id, session.projectId).pipe(Effect.ignore)

        return {
          id,
          ...carrier,
          message: live
            ? `${id} now runs on ${carrierLabel(choice)}${resumed ? ", resuming its earlier conversation there" : ""}${switched.failed === undefined ? "" : `; the old carrier could not be closed (${switched.failed}) and still runs`}`
            : `${id} will run on ${carrierLabel(choice)} when its next input starts it`,
        }
      }).pipe(
        Effect.catchTag("UnknownAgent", (e) => new LaunchFailed({ message: e.message })),
        Effect.ensuring(sessionLive.endHandoff(id)),
      )
    }, provided)

    return handoff
  })
