import { messageOf } from "@vibest/schema/error"
import { sessionLabel } from "@vibest/schema/id"
import { ProcessEvent } from "@vibest/schema/process-event"
import {
  AllocationFailed,
  describeRun,
  NoCallingSession,
  NoHarnessChosen,
  NoSuchSession,
  runnableNote,
  type RuntimeMachine,
  HarnessUnavailable,
  type HarnessId,
} from "@vibest/schema/session"
import { SessionEvent, type SessionStart } from "@vibest/schema/session-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Clock, Context, Effect, FileSystem, Layer, Option, Ref, Schema, Semaphore, Stream } from "effect"

import { definitionLaunch } from "../agent/launch.ts"
import { Agents, unknownAgent } from "../agent/registry.ts"
import { Bus } from "../bus.ts"
import { type NewSession, type SessionRow, harnessIdOf, limitText, runtimeOf, archived } from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { harnessCatalog, harnessOptions, Harness, preflight } from "../harness.ts"
import { Harnesses, unprovided } from "../harness/registry.ts"
import { Identity } from "../identity.ts"
import { Inbox } from "../inbox.ts"
import { InboxStore } from "../inbox/store.ts"
import { IssueStore } from "../issue/store.ts"
import { Plugins, type Routing } from "../plugin.ts"
import { listProjectRepositories, type PinnedFolder } from "../project/create.ts"
import { ProjectStore } from "../project/store.ts"
import * as Reactor from "../reactor.ts"
import type { RemoteStart } from "../remote/sql.ts"
import { RemoteStore } from "../remote/store.ts"
import { Drain } from "../runtime/drain.ts"
import { Runtimes } from "../runtime/registry.ts"
import { Secret } from "../secret/secret.ts"
import { Delivery } from "../session/delivery.ts"
import { Executions } from "../session/executions.ts"
import { Launcher, type StartNow } from "../session/launcher.ts"
import { SessionLive } from "../session/live.ts"
import { directoryLock, SessionLocks } from "../session/locks.ts"
import { sessionEnvelope } from "../session/replies.ts"
import { SessionStore } from "../session/store.ts"
import { copyIncluded, mainCheckout } from "../worktree.ts"
import { Git } from "../worktree/git.ts"
import { Admission } from "./admission.ts"
import { HandoffPort } from "./handoff-port.ts"
import * as HandoffFlow from "./handoff.ts"
import { RemotePort } from "./remote-port.ts"
import * as Start from "./start.ts"
import type { Attachment } from "./start.ts"

export * as Dispatch from "./dispatch.ts"

export class LinkRefused extends Schema.TaggedError<LinkRefused>()("LinkRefused", { message: Schema.String }) {}

export const defaultSessionName = (prompt: string) => (prompt.trim().split("\n")[0] ?? "").slice(0, 40) || "task"

export const resolveLiveTarget = (sessionStore: SessionStore.Interface, projectId: string) => (ref: string) =>
  Effect.gen(function* () {
    const id = yield* sessionStore.resolveSession(ref)
    const row = yield* sessionStore.getSession(id)

    if (row === undefined) return yield* new NoSuchSession({ id, message: `no session ${id}` })

    if (row.projectId !== projectId) return yield* new LinkRefused({ message: `${id} belongs to another project` })

    if (archived(row)) return yield* new NoSuchSession({ id, message: `${id} was archived` })

    return id
  })

export interface RunInput {
  readonly machine: RuntimeMachine
  readonly root: string
  readonly projectId: string
  readonly name: string
  readonly prompt: string
  readonly harness?: HarnessId | undefined
  readonly provider?: string | undefined
  readonly model?: string | undefined
  readonly env?: Record<string, string> | undefined
  readonly agent?: string | undefined
  readonly worktree?: string | undefined
  readonly split?: string | undefined
  readonly runtime?: string | undefined
  readonly parentSessionId?: string | undefined
  readonly request?: string | undefined
  readonly commit?: string | undefined
  readonly folders?: ReadonlyArray<PinnedFolder> | undefined
  readonly origin?: RemoteStart | undefined
  readonly files?: ReadonlyArray<Attachment> | undefined
  readonly from?: ReadonlyArray<string> | undefined
  readonly to?: ReadonlyArray<string> | undefined
  readonly with?: ReadonlyArray<string> | undefined
  readonly issue?: string | undefined
  readonly id?: string | undefined
}

export interface AwayInput {
  readonly machine: string
  readonly remote: string
  readonly start: SessionStart
  readonly projectId: string
  readonly name: string
  readonly prompt: string
  readonly agent?: string | undefined
  readonly harness?: string | undefined
  readonly provider?: string | undefined
  readonly model?: string | undefined
  readonly runtime: string
  readonly parentSessionId: string
  readonly request?: string | undefined
  readonly files?: ReadonlyArray<Attachment> | undefined
  readonly from?: ReadonlyArray<string> | undefined
  readonly to?: ReadonlyArray<string> | undefined
  readonly with?: ReadonlyArray<string> | undefined
  readonly issue?: string | undefined
}

export interface Accepted extends Routing {
  readonly id: string
  readonly harness: HarnessId
  readonly provider: string | undefined
  readonly model: string | undefined
  readonly runtime: string
}

export const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const inboxStore = yield* InboxStore.Service
  const inbox = yield* Inbox.Service
  const runtimes = yield* Runtimes.Service
  const harness = yield* Harness.Service
  const harnesses = yield* Harnesses.Service
  const agents = yield* Agents.Service
  const plugins = yield* Plugins.Service
  const drain = yield* Drain.Service
  const fs = yield* FileSystem.FileSystem
  const scope = yield* Effect.scope
  const locks = yield* SessionLocks.Service
  const launcher = yield* Launcher.Service
  const delivery = yield* Delivery.Service
  const admission = yield* Admission.Service
  const handoffPort = yield* HandoffPort.Service
  const issueStore = yield* IssueStore.Service
  const { transaction } = yield* Bus.Service
  const remoteStore = yield* RemoteStore.Service
  const secrets = yield* Secret.Service
  const reactor = yield* Reactor.make
  const lock = yield* Semaphore.make(1)
  const { worktreeOf } = launcher

  const start = yield* Start.make
  const { startOf, provided, machinesListing, chosenRuntime, attach, allocating, prepare } = start

  const failStart = (id: string, process: number | undefined, cause: Cause.Cause<unknown>) =>
    Effect.gen(function* () {
      const session = yield* sessionStore.getSession(id)

      if (Cause.hasInterruptsOnly(cause) || session === undefined) return
      const error = messageOf(Cause.squash(cause))
      const limit = yield* launcher.limitOf(session, error)
      const execution = yield* sessionStore.openExecution(id)

      if (execution !== undefined)
        yield* sessionStore.closeExecution(id, execution, "failed", { failure: limit?.failure })

      const text = `${sessionLabel(session)} failed to start ${session.choice.harness}: ${limit === undefined ? error : limitText(limit.failure, limit.about)}`

      if ((yield* inboxStore.untakenTask(id)) !== undefined) yield* sessionStore.endUnstarted(id, text)
      else {
        const pending = yield* inboxStore.pendingInbox(id)

        if (pending.length > 0) yield* inbox.undelivered(session, pending, error)
        yield* launcher.notice(session, text)
      }

      if (process !== undefined) yield* sessionStore.endProcess(id, "launch_failed", process)
    })

  const endUnplaced = (id: string, process: number) =>
    sessionStore
      .getSession(id)
      .pipe(
        Effect.flatMap((now) =>
          now?.process?.id === process && now.process.placedAt === null && now.process.endedAt === null
            ? sessionStore.endProcess(id, "launch_failed", process)
            : Effect.void,
        ),
      )

  const launch = (id: string, process: number, now: StartNow | undefined) =>
    Effect.suspend(() => {
      const leave = drain.track(`start ${id}`)

      return locks
        .withLock(id)(
          Effect.gen(function* () {
            const session = yield* sessionStore.getSession(id)

            if (session === undefined || archived(session) || session.process?.id !== process) return
            const h = yield* runtimes.route(session.choice.runtime)
            yield* runtimes.online(h)
            yield* delivery.deliverQueued(h, session, undefined, (text, onHandover) =>
              launcher.start(h, session, { text, onHandover }, now),
            )
          }),
        )
        .pipe(
          Effect.onError((cause) => failStart(id, process, cause)),
          Effect.ensuring(endUnplaced(id, process)),
          Effect.ensuring(leave),
          Reactor.logFailure(`start ${id}`),
        )
    })

  const unresumable = (session: SessionRow, resume: string | undefined) =>
    resume === undefined &&
    session.process !== null &&
    session.process.placedAt !== null &&
    session.process.harness === session.choice.harness &&
    harnesses.find(session.choice.harness)?.ownSessionId !== true

  const admitWaiting = (now?: { readonly id: string; readonly routing: Routing; readonly start: StartNow }) =>
    Effect.gen(function* () {
      const max = yield* admission.limit

      for (const id of yield* sessionStore.waitQueue()) {
        const session = yield* sessionStore.getSession(id)

        if (session === undefined) continue
        const start = yield* startOf(session, now?.id === id ? now.routing : undefined)

        if (unresumable(session, start.resume)) {
          yield* failStart(
            id,
            undefined,
            Cause.fail(
              new NoSuchSession({
                id,
                message: `${id} exited before the runtime reported its session id; run a new session`,
              }),
            ),
          )
          continue
        }

        const admitted = yield* sessionStore.admitProcess(id, start, max)

        if (admitted === "full") return

        if (admitted !== "gone")
          yield* Effect.forkIn(launch(id, admitted, now?.id === id ? now.start : undefined), scope)
      }
    })

  const roomNow = Effect.gen(function* () {
    if ((yield* sessionStore.waitQueue()).length > 0) return false

    return yield* sessionStore.hasRoom(yield* admission.limit)
  })

  const walk = lock.withPermits(1)(admitWaiting())

  const directoryOf = (input: RunInput, id: string) =>
    Effect.gen(function* () {
      const refuse = (why: string) => new NoSuchSession({ id, message: `--worktree ${id}: ${why}` })
      const p = yield* sessionStore.getSession(id)

      if (!p) return yield* refuse(`no session ${id}`)

      if (p.projectId !== input.projectId) return yield* refuse("it belongs to another project")

      if (archived(p)) return yield* refuse("it was archived")

      const worktree = yield* worktreeOf(p).pipe(Effect.mapError((e) => refuse(e.message)))

      if (!(yield* fs.exists(worktree).pipe(Effect.orDie)))
        return yield* refuse(`ineligible: its worktree ${worktree} is gone`)

      if (
        !(yield* listProjectRepositories(worktree).pipe(Effect.mapError((e) => refuse(e.message)))) &&
        !Option.contains(yield* mainCheckout(worktree).pipe(Effect.option), input.root)
      )
        return yield* refuse(`ineligible: its worktree is not in ${input.root}`)

      return worktree
    })

  const run = Effect.fn("Dispatch.run")(
    function* (input: RunInput) {
      const senderId = input.parentSessionId ?? input.origin?.reportTo

      if (senderId === undefined) return yield* new NoCallingSession()
      const root = input.root
      const namedAgent = input.agent
      const namedDefinition = namedAgent === undefined ? undefined : agents.find(namedAgent)

      if (namedAgent !== undefined && namedDefinition === undefined) return yield* unknownAgent(namedAgent, agents)

      const ownLaunch = namedDefinition === undefined ? undefined : definitionLaunch(namedDefinition, input)

      const parent =
        input.parentSessionId === undefined ? undefined : yield* sessionStore.getSession(input.parentSessionId)

      const parentRuntime = parent === undefined ? undefined : runtimeOf(parent) || undefined

      const from =
        namedAgent === undefined || input.harness !== undefined || ownLaunch !== undefined ? undefined : parent

      const inherit =
        namedAgent === undefined && input.harness === undefined && parent !== undefined
          ? {
              harness: harnessIdOf(parent),
              provider: parent.process?.provider ?? undefined,
              model: parent.process?.model ?? undefined,
            }
          : undefined

      const splitId = input.split

      const refuseSplit = (why: string) =>
        new NoSuchSession({ id: splitId ?? "", message: `--split ${splitId}: ${why}` })

      const splitFrom = splitId === undefined ? undefined : yield* sessionStore.getSession(splitId)

      if (splitId !== undefined) {
        if (splitFrom === undefined) return yield* refuseSplit(`no session ${splitId}`)

        if (splitFrom.projectId !== input.projectId) return yield* refuseSplit("it belongs to another project")

        if (archived(splitFrom)) return yield* refuseSplit("it was archived")
      }

      const boundIssue = input.issue === undefined ? undefined : yield* issueStore.get(input.projectId, input.issue)
      const resolveLink = resolveLiveTarget(sessionStore, input.projectId)

      const fromLinks = yield* Effect.forEach(input.from ?? [], resolveLink)
      const toLinks = yield* Effect.forEach(input.to ?? [], resolveLink)
      const withLinks = yield* Effect.forEach(input.with ?? [], resolveLink)

      const id = input.id ?? (yield* sessionStore.newSessionId)
      const { files, owned: attachmentsOwned } = yield* attach(input.projectId, id, input.files ?? [])

      const decision = yield* plugins.start(
        {
          project: root,
          agent: namedAgent,
          parentSessionId: input.parentSessionId ?? input.origin?.reportTo,
          prompt: secrets.redact(input.prompt),
          files,
          harness: ownLaunch?.choice.harness ?? input.harness ?? (from === undefined ? undefined : harnessIdOf(from)),
          provider: ownLaunch?.choice.provider ?? input.provider ?? from?.process?.provider ?? undefined,
          model: ownLaunch?.choice.model ?? input.model ?? from?.process?.model ?? undefined,
          harnesses: yield* harnessOptions.pipe(
            Effect.provideService(Harness.Service, harness),
            Effect.provideService(Harnesses.Service, harnesses),
          ),
          machine: { id: input.machine.id },
          runtime: input.runtime ?? (splitFrom === undefined ? undefined : runtimeOf(splitFrom)),
          parentRuntime,
          machines: yield* machinesListing,
          ...(boundIssue !== undefined && { issues: [{ ref: `I-${boundIssue.number}`, title: boundIssue.title }] }),
        },
        ownLaunch?.decidedBy,
        inherit,
      )

      const agent = decision.agent ?? namedAgent

      if (agent === undefined || agents.find(agent) === undefined) return yield* unknownAgent(agent ?? "", agents)

      const { provider, model } = decision

      const runnableHere = harnessCatalog.pipe(
        Effect.provideService(Harness.Service, harness),
        Effect.provideService(Harnesses.Service, harnesses),
        Effect.map((choices) => choices.filter((choice) => choice.problem === null).map((choice) => choice.harness)),
      )

      if (decision.harness === undefined) return yield* new NoHarnessChosen({ runnable: yield* runnableHere })
      const rt = yield* chosenRuntime(decision)
      const target = input.machine.id === decision.machine.id ? input.machine.target : undefined
      const runtimeKind = rt.id

      if (splitFrom !== undefined) {
        if (runtimeOf(splitFrom) !== runtimeKind)
          return yield* refuseSplit(`it runs in ${runtimeOf(splitFrom)}, not ${runtimeKind}`)

        if (rt.splits !== true) return yield* refuseSplit(`${rt.id} has no split`)
      }

      const inheritedSource = from ?? (inherit === undefined ? undefined : parent)

      const inheritedFrom =
        inheritedSource !== undefined &&
        Object.keys(decision.decidedBy).length === 0 &&
        decision.harness === harnessIdOf(inheritedSource)
          ? inheritedSource.id
          : undefined

      const routed = (e: HarnessUnavailable) =>
        Effect.gen(function* () {
          const origin =
            Object.keys(decision.decidedBy).length > 0
              ? ` (routed: ${describeRun({ ...decision, harness: e.harness })})`
              : inheritedFrom === undefined
                ? ""
                : ` (inherited from ${inheritedFrom})`

          return yield* new HarnessUnavailable({
            harness: e.harness,
            message: `${e.message}${origin}${runnableNote(yield* runnableHere)}`,
          })
        })

      const harnessId = decision.harness

      if (harnesses.find(harnessId) === undefined) return yield* routed(unprovided(harnessId, harnesses.all))
      yield* preflight(harnessId, provider ?? null, model ?? null, input.env).pipe(
        Effect.provideService(Harness.Service, harness),
        Effect.provideService(Harnesses.Service, harnesses),
        Effect.catchTag("HarnessUnavailable", routed),
      )

      const senderMachine =
        input.parentSessionId === undefined && input.origin !== undefined
          ? ((yield* remoteStore.nameForRemote(input.origin.remote)) ?? input.origin.remote)
          : undefined

      const task = sessionEnvelope(senderId, decision.prompt, { machine: senderMachine, attachments: files })

      const routing: Routing = { decidedBy: decision.decidedBy, trace: decision.trace }
      const now = yield* Clock.currentTimeMillis

      const accept = (shared: string | undefined) =>
        Effect.scoped(
          Effect.gen(function* () {
            const handedOver = yield* Ref.make(false)

            const cwd =
              shared === undefined
                ? yield* prepare(root, { commit: input.commit, folders: input.folders }, handedOver)
                : shared

            if (
              shared !== undefined &&
              !(yield* listProjectRepositories(root).pipe(
                Effect.mapError((e) => new AllocationFailed({ message: `${root}: ${e.message}` })),
              ))
            )
              yield* copyIncluded(root, cwd).pipe(Effect.mapError(allocating))

            const draft: Omit<NewSession, "projectId"> = {
              id,
              agent,
              name: input.name,
              harnessId,
              provider: provider ?? null,
              model: model ?? null,
              harnessSessionId: null,
              runtime: runtimeKind,
              terminal: null,
              status: "unknown",
              startedAt: null,
              exitedAt: null,
              executionState: "none",
              executionPromptedAt: 0,
              routing,
              createdAt: now,
              lastActive: now,
            }

            return yield* lock.withPermits(1)(
              Effect.uninterruptible(
                Effect.gen(function* () {
                  const retried =
                    input.request === undefined
                      ? undefined
                      : yield* sessionStore.runByRequest(input.projectId, input.request)

                  if (retried !== undefined) return { before: retried }

                  if (input.env !== undefined && !(yield* roomNow))
                    return yield* new AllocationFailed({
                      message: "no free slot; --env cannot be kept for a later start",
                    })

                  const inserted = yield* transaction(
                    Effect.gen(function* () {
                      const inserted = yield* sessionStore.insertSession(draft, input.projectId, {
                        cwd,
                        task,
                        parentSessionId: input.parentSessionId,
                        request: input.request,
                        origin: input.origin,
                        links: { from: fromLinks, to: toLinks, with: withLinks },
                      })

                      if (inserted === true && boundIssue !== undefined)
                        yield* issueStore
                          .update(
                            input.projectId,
                            boundIssue.id,
                            { addSessions: [id] },
                            input.parentSessionId === undefined
                              ? { type: "vibest" }
                              : { type: "agent", session: input.parentSessionId },
                          )
                          .pipe(Effect.orDie)

                      return inserted
                    }),
                  ).pipe(Effect.catchTag("SqlError", Effect.die))

                  if (inserted === "parent-ended")
                    return yield* new NoSuchSession({
                      id: input.parentSessionId!,
                      message: `${input.parentSessionId} has ended and can no longer start sessions`,
                    })

                  if (inserted !== true) return { before: inserted }

                  yield* Ref.set(handedOver, true)
                  yield* Ref.set(attachmentsOwned, true)
                  yield* admitWaiting({ id, routing, start: { splitFrom: input.split, env: input.env, target } })

                  return { before: undefined }
                }),
              ),
            )
          }),
        )

      const accepted =
        input.worktree === undefined
          ? yield* accept(undefined)
          : yield* locks.withLock(directoryLock((yield* sessionStore.sessionDirectory(input.worktree)) ?? ""))(
              Effect.gen(function* () {
                const directory = yield* directoryOf(input, input.worktree!)

                return yield* accept(directory)
              }),
            )

      if (accepted.before !== undefined) {
        const { before } = accepted

        return {
          id: before.id,
          harness: before.harness || harnessId,
          provider: before.harness === "" ? provider : before.provider,
          model: before.harness === "" ? model : before.model,
          runtime: before.runtime || runtimeKind,
          decidedBy: before.routing?.decidedBy ?? {},
          trace: before.routing?.trace ?? [],
        }
      }

      return { id, harness: harnessId, provider, model, runtime: runtimeKind, ...routing }
    },
    Effect.scoped,
    provided,
  )

  const runAway = Effect.fn("Dispatch.runAway")(
    function* (input: AwayInput) {
      const boundIssue = input.issue === undefined ? undefined : yield* issueStore.get(input.projectId, input.issue)
      const resolveLink = resolveLiveTarget(sessionStore, input.projectId)
      const fromLinks = yield* Effect.forEach(input.from ?? [], resolveLink)
      const toLinks = yield* Effect.forEach(input.to ?? [], resolveLink)
      const withLinks = yield* Effect.forEach(input.with ?? [], resolveLink)

      const retried =
        input.request === undefined ? undefined : yield* sessionStore.runByRequest(input.projectId, input.request)

      if (retried !== undefined) return retried.id

      const named = input.agent

      const agent =
        named ??
        (yield* plugins.start({
          project: input.projectId,
          agent: undefined,
          parentSessionId: input.parentSessionId,
          prompt: input.prompt,
          harness: input.harness,
          provider: input.provider,
          model: input.model,
          harnesses: [],
          machine: { id: "local" },
          runtime: input.runtime,
          parentRuntime: undefined,
          machines: [],
        })).agent

      if (agent === undefined) return yield* unknownAgent("", agents)

      const id = yield* sessionStore.newSessionId
      const { owned } = yield* attach(input.projectId, id, input.files ?? [])
      const now = yield* Clock.currentTimeMillis

      const draft: Omit<NewSession, "projectId"> = {
        id,
        agent,
        name: input.name,
        harnessId: input.harness ?? "",
        provider: input.provider ?? null,
        model: input.model ?? null,
        harnessSessionId: null,
        runtime: input.runtime,
        terminal: null,
        status: "unknown",
        startedAt: null,
        exitedAt: null,
        executionState: "none",
        executionPromptedAt: 0,
        createdAt: now,
        lastActive: now,
      }

      const inserted = yield* transaction(
        Effect.gen(function* () {
          const inserted = yield* sessionStore.insertSession(draft, input.projectId, {
            task: input.prompt,
            parentSessionId: input.parentSessionId,
            request: input.request,
            links: { from: fromLinks, to: toLinks, with: withLinks },
            away: { machine: input.machine, remote: input.remote, start: input.start },
          })

          if (inserted === true && boundIssue !== undefined)
            yield* issueStore
              .update(
                input.projectId,
                boundIssue.id,
                { addSessions: [id] },
                { type: "agent", session: input.parentSessionId },
              )
              .pipe(Effect.orDie)

          return inserted
        }),
      ).pipe(Effect.catchTag("SqlError", Effect.die))

      if (inserted === "parent-ended")
        return yield* new NoSuchSession({
          id: input.parentSessionId,
          message: `${input.parentSessionId} has ended and can no longer start sessions`,
        })

      if (inserted !== true) return inserted.id
      yield* Ref.set(owned, true)

      return id
    },
    Effect.scoped,
    provided,
  )

  const handoff = yield* HandoffFlow.make(start)

  yield* reactor.on([ProcessEvent.Ended, SessionEvent.InboxEnqueued], () => walk)
  yield* admission.limits.pipe(
    Stream.runForEach(() => walk),
    Effect.forkScoped,
  )
  yield* Effect.forkIn(walk.pipe(Reactor.logFailure("dispatch")), scope)

  yield* handoffPort.bind(handoff)

  return { run, runAway, handoff }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/Dispatch") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Bus.node,
    Admission.node,
    Secret.node,
    Agents.node,
    SessionStore.node,
    InboxStore.node,
    Inbox.node,
    Delivery.node,
    Executions.node,
    HandoffPort.node,
    RemotePort.node,
    ProjectStore.node,
    Identity.node,
    Drain.node,
    Git.node,
    Harness.node,
    Harnesses.node,
    Launcher.node,
    Plugins.node,
    Runtimes.node,
    SessionLocks.node,
    SessionLive.node,
    IssueStore.node,
    RemoteStore.node,
    PlatformNode.secureRandom,
    PlatformNode.fileSystem,
    PlatformNode.layout,
    PlatformNode.path,
  ],
})
