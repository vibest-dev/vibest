import { messageOf } from "@vibest/schema/error"
import type { Sender } from "@vibest/schema/event"
import {
  AllocationFailed,
  NoHarnessChosen,
  NoSuchSession,
  HandoffRefused,
  LaunchFailed,
  SessionBusy,
} from "@vibest/schema/session"
import { Cause, Effect, Ref } from "effect"

import { type SessionRow, archived, exitedAt, terminalOf } from "../database/rows.ts"
import { harnessOptions, Harness, preflight } from "../harness.ts"
import { Harnesses, unprovided } from "../harness/registry.ts"
import { Identity } from "../identity.ts"
import { IssueStore } from "../issue/store.ts"
import { Plugins, type Routing } from "../plugin.ts"
import { listProjectRepositories } from "../project/create.ts"
import { ProjectStore } from "../project/store.ts"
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
    const projectStore = yield* ProjectStore.Service
    const identity = yield* Identity.Service
    const issueStore = yield* IssueStore.Service
    const secrets = yield* Secret.Service
    const { startOf, provided, machinesListing, chosenRuntime, prepare } = start

    const isHere = (machine: string) => machine === "" || machine === "local" || machine === identity.name

    const unreached = (e: Unreached) => new LaunchFailed({ message: e.message })

    const movedHere = (session: SessionRow) =>
      Effect.gen(function* () {
        const { id, projectId } = session
        const start = (yield* sessionStore.away(id))?.start ?? {}
        const root = yield* projectStore.projectDirectory(projectId)

        if (root === undefined || (start.commit === undefined && start.repositories === undefined))
          return yield* new HandoffRefused({
            id,
            message: `${id} has no commit recorded on this machine to start from`,
          })

        const listed = yield* listProjectRepositories(root).pipe(
          Effect.mapError((e) => new AllocationFailed({ message: `${root}: ${e.message}` })),
        )

        const folders =
          start.repositories === undefined || listed === undefined
            ? undefined
            : start.repositories.flatMap((repository) => {
                const folder = listed.find((f) => f.name === repository.folder)

                return folder === undefined ? [] : [{ name: folder.name, path: folder.path, commit: repository.commit }]
              })

        const owned = yield* Ref.make(false)
        const cwd = yield* prepare(root, { commit: start.commit, folders }, owned)
        yield* sessionStore.changeDirectory(id, cwd)
        yield* Ref.set(owned, true)

        return { ...session, directory: cwd }
      }).pipe(Effect.scoped)

    const toMachine = (
      session: SessionRow,
      target: string,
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
        const here = from.machine

        if (
          target === here &&
          requested.harness === from.harness &&
          (requested.provider ?? null) === from.provider &&
          (requested.model ?? null) === from.model
        )
          return yield* new HandoffRefused({ id, message: `${id} already runs on ${target}` })
        const live = here === "" && session.process !== null && exitedAt(session) === null
        const record = yield* sessionStore.sessionRecord(id, 0)
        const issues = (yield* issueStore.list(session.projectId)).filter((issue) => issue.sessions.includes(id))

        const text = handoffInput({
          id,
          agent: session.agent,
          from: `${carrierLabel(from)} on ${here === "" ? identity.name : here}`,
          by: senderLabel(by),
          interrupted: live && session.openExecution !== null,
          resumed: false,
          task: record.task,
          issues: issues.map((issue) => ({ ref: `I-${issue.number}`, title: issue.title })),
          entries: record.entries,
          ...(target !== here && { moved: here === "" ? identity.name : here }),
        })

        const start =
          here === "" ? yield* remotePort.pin(session.projectId).pipe(Effect.mapError(unreached)) : undefined

        const answer = yield* remotePort
          .push(target, id, { handoff: { ...requested, input: text }, ...(start !== undefined && { start }) })
          .pipe(Effect.mapError(unreached))

        if (answer.refused !== undefined) return yield* new LaunchFailed({ message: `${target}: ${answer.refused}` })
        const chosen = answer.choice ?? { ...requested, harness: requested.harness ?? from.harness }

        const carrier = {
          harness: chosen.harness,
          ...(chosen.provider !== undefined && { provider: chosen.provider }),
          ...(chosen.model !== undefined && { model: chosen.model }),
          runtime: from.runtime,
        }

        const done = yield* locks.withLock(id)(
          Effect.gen(function* () {
            const before = yield* sessionStore.getSession(id)

            const done = yield* sessionStore.switchCarrier(
              id,
              { ...carrier, machine: target, ...(start !== undefined && { start }), by },
              undefined,
              `handed off to ${target}`,
            )

            const terminal = before === undefined ? null : terminalOf(before)

            if (done === undefined || before?.process == null || here !== "" || exitedAt(before) !== null) return done

            if (terminal !== null)
              yield* runtimes.route(terminal.runtime).pipe(
                Effect.flatMap((h) => h.close(terminal.target)),
                Effect.ignore,
              )
            const execution = yield* sessionStore.openExecution(id)

            if (execution !== undefined)
              yield* sessionStore.closeExecution(id, execution, "interrupted", {
                failure: { message: `handed off to ${target}` },
              })
            yield* sessionStore.endProcess(id, "handoff")

            return done
          }),
        )

        if (done === undefined) {
          yield* remotePort.push(target, id, { archived: true }).pipe(Effect.ignore)

          return yield* new NoSuchSession({ id, message: `${id} was archived during the handoff` })
        }

        if (here !== "" && here !== target) yield* remotePort.push(here, id, { archived: true }).pipe(Effect.ignore)

        return {
          id,
          ...carrier,
          message: `${id} now runs on ${target} (${carrierLabel({ harness: carrier.harness, provider: chosen.provider ?? null, model: chosen.model ?? null })})`,
        }
      })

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

        if (target !== "")
          return yield* toMachine(session, target, { harness: input.harness ?? from.harness, provider, model }, by)
        const moved = here === "" ? undefined : here
        const current = moved === undefined ? session : yield* movedHere(session)

        const { root } = yield* launcher.locate(current).pipe(Effect.orElseSucceed(() => ({ root: "" })))
        const task = (yield* sessionStore.sessionRecord(id, Number.MAX_SAFE_INTEGER)).task

        const decision = yield* plugins.start({
          project: root,
          agent: session.agent,
          parentSessionId: session.parentId ?? undefined,
          prompt: secrets.redact(task === undefined ? "" : unwrapped(task)),
          harness: input.harness ?? from.harness,
          provider,
          model,
          harnesses: yield* harnessOptions.pipe(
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
            message: `a placement plugin chose ${decision.machine.id}; pass --machine ${decision.machine.id}`,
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
          moved === undefined &&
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

        const live = moved !== undefined || (session.process !== null && exitedAt(session) === null)

        if (live && session.process?.placedAt === null)
          return yield* new HandoffRefused({ id, message: `${id} is starting; hand it off once it runs` })

        const next = { ...current, choice }
        const start = yield* startOf(next, routing)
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
              from: moved === undefined ? carrierLabel(from) : `${carrierLabel(from)} on ${moved}`,
              by: senderLabel(by),
              interrupted: candidate !== undefined && before?.openExecution != null,
              resumed,
              task: record.task,
              issues: issues.map((issue) => ({ ref: `I-${issue.number}`, title: issue.title })),
              entries: record.entries,
              moved,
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

            if (done === undefined || candidate === undefined || before === undefined) return done
            const terminal = terminalOf(before)

            if (before.process !== null && exitedAt(before) === null && terminal !== null)
              yield* runtimes.route(terminal.runtime).pipe(
                Effect.flatMap((h) => h.close(terminal.target)),
                Effect.ignore,
              )

            if (done.old !== null) yield* sessionStore.endOther(id, done.old, "handoff")

            return done
          }),
        )

        if (switched === undefined) {
          const terminal = yield* Ref.get(opened)

          if (terminal !== undefined) yield* rt.close(terminal).pipe(Effect.ignore)

          if (candidate !== undefined)
            yield* sessionStore.endOther(id, candidate, "launch_failed", `${id} was archived during the handoff`)

          return yield* new NoSuchSession({ id, message: `${id} was archived during the handoff` })
        }

        yield* launcher.recount(rt.id, session.projectId).pipe(Effect.ignore)

        if (moved !== undefined) yield* remotePort.push(moved, id, { archived: true }).pipe(Effect.ignore)

        return {
          id,
          ...carrier,
          message: live
            ? `${id} now runs on ${carrierLabel(choice)}${resumed ? ", resuming its earlier conversation there" : ""}`
            : `${id} will run on ${carrierLabel(choice)} when its next input starts it`,
        }
      }).pipe(Effect.ensuring(sessionLive.endHandoff(id)))
    }, provided)

    return handoff
  })
