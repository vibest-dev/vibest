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
import type { Handback } from "@vibest/schema/session-event"
import { Cause, Effect, Fiber, Option, Predicate, Ref, Result } from "effect"

import { type SessionRow, archived, exitedAt, terminalOf } from "../database/rows.ts"
import { harnessOptions, Harness, preflight } from "../harness.ts"
import { Harnesses, unprovided } from "../harness/registry.ts"
import { Identity } from "../identity.ts"
import { InboxStore } from "../inbox/store.ts"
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
import { START_TIMEOUT } from "../session/reconcile.ts"
import { unwrapped } from "../session/replies.ts"
import { senderLabel } from "../session/sql-reads.ts"
import { SessionStore } from "../session/store.ts"
import { carrierLabel, handoffInput } from "./handoff-input.ts"
import { type Handoff, type HandoffInput, type Placement } from "./handoff-port.ts"
import { RemotePort, type Unreached } from "./remote-port.ts"
import type * as Start from "./start.ts"

type Released = { readonly handback?: Handback | undefined; readonly kept?: string | undefined }

const nothing: Released = {}

type Requested = {
  readonly harness: string | undefined
  readonly provider: string | undefined
  readonly model: string | undefined
}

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
    const inboxStore = yield* InboxStore.Service
    const secrets = yield* Secret.Service
    const { startOf, provided, machinesListing, chosenRuntime, prepare } = start
    const scope = yield* Effect.scope

    const isHere = (machine: string) => machine === "" || machine === "local" || machine === identity.name

    const unreached = (e: Unreached) => new LaunchFailed({ message: e.message })

    const issuesOf = (session: SessionRow) =>
      Effect.map(issueStore.list(session.projectId), (issues) =>
        issues
          .filter((issue) => issue.sessions.includes(session.id))
          .map((issue) => ({ ref: `I-${issue.number}`, title: issue.title })),
      )

    const recordText = (
      session: SessionRow,
      after: number,
      fields: {
        readonly from: string
        readonly by: Sender
        readonly interrupted: boolean
        readonly resumed: boolean
        readonly moved: string | undefined
      },
    ) =>
      Effect.gen(function* () {
        const record = yield* sessionStore.sessionRecord(session.id, after)

        return handoffInput({
          id: session.id,
          agent: session.agent,
          from: fields.from,
          by: senderLabel(fields.by),
          interrupted: fields.interrupted,
          resumed: fields.resumed,
          task: record.task,
          issues: yield* issuesOf(session),
          entries: record.entries,
          moved: fields.moved,
        })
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

    const retireLive = (id: string, before: SessionRow, reason: string) =>
      Effect.gen(function* () {
        if (before.process === null || exitedAt(before) !== null) return undefined
        const failed = yield* closed(terminalOf(before))

        if (failed !== undefined) return failed
        const execution = yield* sessionStore.openExecution(id)

        if (execution !== undefined)
          yield* sessionStore.closeExecution(id, execution, "interrupted", { failure: { message: reason } })
        yield* sessionStore.endProcess(id, "handoff", before.process.id)

        return undefined
      })

    const keptNote = (failed: string | undefined) =>
      failed === undefined ? "" : `; the old carrier could not be closed (${failed}) and still runs`

    const same = (choice: SessionRow["choice"], machine: string, by: Sender) => ({
      harness: choice.harness,
      ...(choice.provider !== null && { provider: choice.provider }),
      ...(choice.model !== null && { model: choice.model }),
      runtime: choice.runtime,
      machine,
      by,
    })

    const stopCarrying = (id: string, machine: string, by: Sender) =>
      Effect.gen(function* () {
        const before = yield* sessionStore.getSession(id)

        if (before === undefined || archived(before)) return undefined

        if (before.choice.machine === "")
          yield* sessionStore.switchCarrier(id, same(before.choice, machine, by), undefined, `handed off to ${machine}`)

        return before
      })

    const handBack = (id: string, machine: string, acked: ReadonlyArray<string>) =>
      inboxStore.handBack(id, identity.id, acked, `handed back to ${machine}`)

    const release = Effect.fn("Dispatch.release")(
      (id: string, machine: string, by: Sender, acked: ReadonlyArray<string>) =>
        locks.withLock(id)(
          Effect.gen(function* () {
            if ((yield* stopCarrying(id, machine, by)) === undefined) return nothing

            return { handback: yield* handBack(id, machine, acked) } satisfies Released
          }),
        ),
    )

    const retire = Effect.fn("Dispatch.retire")(
      (id: string, machine: string, by: Sender, acked: ReadonlyArray<string>) =>
        locks.withLock(id)(
          Effect.gen(function* () {
            const before = yield* stopCarrying(id, machine, by)

            if (before === undefined) return nothing
            const kept = yield* retireLive(id, before, `handed off to ${machine}`)

            return {
              handback: yield* handBack(id, machine, acked),
              ...(kept !== undefined && { kept }),
            } satisfies Released
          }),
        ),
    )

    const resume = Effect.fn("Dispatch.resume")((id: string, by: Sender) =>
      locks.withLock(id)(
        Effect.gen(function* () {
          const before = yield* sessionStore.getSession(id)

          if (
            before === undefined ||
            archived(before) ||
            before.choice.machine === "" ||
            before.process === null ||
            exitedAt(before) !== null
          )
            return false

          yield* sessionStore.switchCarrier(id, same(before.choice, "", by), undefined, "resumed")

          return true
        }),
      ),
    )

    const placementOf = (session: SessionRow) =>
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

        return { root, commit: start.commit, folders } satisfies Placement
      })

    const pinned = (id: string) =>
      Effect.gen(function* () {
        const directory = yield* sessionStore.sessionDirectory(id)

        if (!directory) return yield* new HandoffRefused({ id, message: `${id} has no worktree to start from` })

        return yield* remotePort.pin(directory).pipe(Effect.mapError(unreached))
      })

    const carrierOf = (chosen: {
      readonly harness: string
      readonly provider?: string | undefined
      readonly model?: string | undefined
    }) => ({
      harness: chosen.harness,
      ...(chosen.provider !== undefined && { provider: chosen.provider }),
      ...(chosen.model !== undefined && { model: chosen.model }),
    })

    const missed = (machine: string | undefined, released: Result.Result<unknown, Unreached> | undefined) =>
      released !== undefined && Result.isFailure(released)
        ? `; ${machine} was not reached before the move (${released.failure.message}), so what it did there since its last report is missing from the handoff input`
        : ""

    const retiredThere = (machine: string, id: string) =>
      Effect.map(Effect.result(remotePort.push(machine, id, { retired: true })), (answer) =>
        Result.isFailure(answer)
          ? `; ${machine} was not reached (${answer.failure.message}) and retires its copy when it connects`
          : answer.success.kept === undefined
            ? ""
            : `; the old carrier on ${machine} could not be closed (${answer.success.kept}) and still runs; ${machine} retries when it connects`,
      )

    const rollback = (session: SessionRow, target: string, input: number | undefined, by: Sender, reason: string) =>
      Effect.gen(function* () {
        const { id } = session
        const here = session.choice.machine

        yield* remotePort.push(target, id, { retired: true }).pipe(Effect.ignore)
        yield* locks.withLock(id)(
          Effect.gen(function* () {
            yield* sessionStore.switchCarrier(
              id,
              same(session.choice, here, by),
              undefined,
              `${target} did not start it`,
            )

            if (input !== undefined) yield* inboxStore.handOver(id, [input], `${target} did not start it`)
          }),
        )

        if (here !== "") yield* remotePort.push(here, id).pipe(Effect.ignore)

        return yield* new LaunchFailed({
          message: `${target} did not start ${id}: ${reason}; it stays on ${carrierLabel(session.choice)}${here === "" ? "" : ` on ${here}`}`,
        })
      })

    const toMachine = (session: SessionRow, target: string, requested: Requested, by: Sender) =>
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

        const start = here === "" ? yield* pinned(id) : undefined

        const prepared = yield* remotePort
          .push(target, id, { handoff: requested, ...(start !== undefined && { start }) })
          .pipe(Effect.mapError(unreached))

        if (prepared.refused !== undefined)
          return yield* new LaunchFailed({ message: `${target}: ${prepared.refused}` })

        const chosen = prepared.choice ?? { ...requested, harness: requested.harness ?? from.harness }
        const carrier = { ...carrierOf(chosen), runtime: from.runtime }

        const label = carrierLabel({
          harness: chosen.harness,
          provider: chosen.provider ?? null,
          model: chosen.model ?? null,
        })

        const moving = target !== here

        const released =
          moving && here !== "" ? yield* Effect.result(remotePort.push(here, id, { release: true })) : undefined

        const switched = yield* locks.withLock(id)(
          Effect.gen(function* () {
            const before = yield* sessionStore.getSession(id)

            if (before === undefined) return undefined
            const live = here === "" && before.process !== null && exitedAt(before) === null

            const text = moving
              ? yield* recordText(session, 0, {
                  from: `${carrierLabel(from)} on ${here === "" ? identity.name : here}`,
                  by,
                  interrupted: live && before.openExecution !== null,
                  resumed: false,
                  moved: here === "" ? identity.name : here,
                })
              : undefined

            return yield* sessionStore.switchCarrier(
              id,
              { ...carrier, machine: target, ...(start !== undefined && { start }), by },
              text === undefined ? undefined : { text },
              `handed off to ${target}`,
            )
          }),
        )

        if (switched === undefined)
          return yield* new NoSuchSession({ id, message: `${id} was archived during the handoff` })

        if (!moving) return { id, ...carrier, message: `${id} now runs on ${target} (${label})` }

        const answer = yield* Effect.result(
          remotePort.push(target, id, { wait: true }).pipe(Effect.timeoutOption(START_TIMEOUT)),
        )

        const notStarted = Result.isFailure(answer)
          ? answer.failure.message
          : Option.isNone(answer.success)
            ? "it did not answer in time"
            : answer.success.value.refused

        if (notStarted !== undefined) return yield* rollback(session, target, switched.input, by, notStarted)

        const retirement =
          here === ""
            ? keptNote(
                yield* locks.withLock(id)(
                  Effect.flatMap(sessionStore.getSession(id), (now) =>
                    now === undefined ? Effect.succeed(undefined) : retireLive(id, now, `handed off to ${target}`),
                  ),
                ),
              )
            : yield* retiredThere(here, id)

        return {
          id,
          ...carrier,
          message: `${id} now runs on ${target} (${label})${missed(here, released)}${retirement}`,
        }
      })

    const toHere = (session: SessionRow, input: HandoffInput, by: Sender, requested: Requested) =>
      Effect.gen(function* () {
        const { id } = session
        const from = session.choice
        const here = from.machine
        const moved = here === "" ? undefined : here
        const placement = moved === undefined ? undefined : (input.placement ?? (yield* placementOf(session)))

        const root =
          placement?.root ?? (yield* launcher.locate(session).pipe(Effect.orElseSucceed(() => ({ root: "" })))).root

        const task = (yield* sessionStore.sessionRecord(id, Number.MAX_SAFE_INTEGER)).task

        const decision = yield* plugins.start({
          project: root,
          agent: session.agent,
          parentSessionId: session.parentId ?? undefined,
          prompt: secrets.redact(task === undefined ? "" : unwrapped(task)),
          harness: requested.harness,
          provider: requested.provider,
          model: requested.model,
          harnesses: yield* harnessOptions.pipe(
            Effect.provideService(Harness.Service, harness),
            Effect.provideService(Harnesses.Service, harnesses),
          ),
          machine: { id: "local" },
          runtime: from.runtime || undefined,
          parentRuntime: undefined,
          machines: yield* machinesListing,
          issues: yield* issuesOf(session),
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

        if (moved === undefined && live && session.process?.placedAt === null)
          return yield* new HandoffRefused({ id, message: `${id} is starting; hand it off once it runs` })

        const owned = yield* Ref.make(false)

        const cwd =
          placement === undefined
            ? undefined
            : yield* prepare(placement.root, { commit: placement.commit, folders: placement.folders }, owned)

        const start = yield* startOf({ ...session, choice }, routing)
        const earlier = yield* sessionStore.conversationOf(id, choice.harness, choice.provider)
        const resumed = earlier !== undefined && start.resume === earlier.conversation

        const candidate = live ? yield* sessionStore.startCandidate(id, start) : undefined
        const opened = yield* Ref.make<Terminal | undefined>(undefined)

        if (candidate !== undefined) {
          const view = (yield* sessionStore.getSession(id, candidate))!
          const old = terminalOf(session)

          yield* launcher
            .candidate(rt, { ...view, choice }, candidate, old?.runtime === rt.id ? old.target : undefined, cwd)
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

        const coordinated = moved !== undefined && input.placement === undefined

        const released = coordinated ? yield* Effect.result(remotePort.push(moved, id, { release: true })) : undefined

        const switched = yield* locks.withLock(id)(
          Effect.gen(function* () {
            const before = yield* sessionStore.getSession(id)

            const text =
              input.input ??
              ({
                text: yield* recordText(session, resumed ? earlier.lastExecution : 0, {
                  from: moved === undefined ? carrierLabel(from) : `${carrierLabel(from)} on ${moved}`,
                  by,
                  interrupted: candidate !== undefined && before?.openExecution != null,
                  resumed,
                  moved,
                }),
              } as const)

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
              cwd,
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

        yield* Ref.set(owned, true)
        yield* launcher.recount(rt.id, session.projectId).pipe(Effect.ignore)

        const retirement = coordinated ? yield* retiredThere(moved, id) : keptNote(switched.failed)

        return {
          id,
          ...carrier,
          message: live
            ? `${id} now runs on ${carrierLabel(choice)}${resumed ? ", resuming its earlier conversation there" : ""}${missed(moved, released)}${retirement}`
            : `${id} will run on ${carrierLabel(choice)} when its next input starts it`,
        }
      }).pipe(Effect.scoped)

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

      const moving = Effect.gen(function* () {
        const from = session.choice
        const here = from.machine
        const target = input.machine === undefined ? here : isHere(input.machine) ? "" : input.machine
        const provider = input.provider ?? (input.harness === undefined ? (from.provider ?? undefined) : undefined)

        const model =
          input.model ??
          (input.harness === undefined && input.provider === undefined ? (from.model ?? undefined) : undefined)

        const requested = { harness: input.harness ?? from.harness, provider, model }

        if (target !== "") return yield* toMachine(session, target, requested, by)

        return yield* toHere(session, input, by, requested)
      }).pipe(Effect.ensuring(sessionLive.endHandoff(id)))

      return yield* Fiber.join(yield* Effect.forkIn(moving, scope))
    }, provided)

    return { handoff, release, retire, resume }
  })
