import { Forbidden, messageOf } from "@vibest/schema/error"
import { sessionLabel } from "@vibest/schema/id"
import { ProcessEvent } from "@vibest/schema/process-event"
import { Project } from "@vibest/schema/project"
import {
  ExecutionAllocationFailed,
  describeRun,
  routedBy,
  NoCallingSession,
  NoHarnessChosen,
  Session,
  SessionNotFound,
  runnableNote,
  HarnessUnavailable,
  type HarnessId,
} from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { LayerNode } from "@vibest/util/layer-node"
import {
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  FileSystem,
  Layer,
  Option,
  Ref,
  Schema,
  Semaphore,
  Stream,
} from "effect"

import { Bus } from "../bus.ts"
import {
  type NewSession,
  type SessionRow,
  harnessIdOf,
  limitText,
  GOES_ON,
  goesOnAt,
  localSessionOf,
  runtimeOf,
  archived,
  sessionEnded,
} from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { harnessList, Harness, preflight } from "../harness.ts"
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
import { Drain } from "../runtime/drain.ts"
import { Runtimes } from "../runtime/registry.ts"
import { Secret } from "../secret/secret.ts"
import { type Attachment, Attachments } from "../session/attachments.ts"
import { Delivery } from "../session/delivery.ts"
import { Executions } from "../session/executions.ts"
import { Launcher, type StartNow } from "../session/launcher.ts"
import { SessionLive } from "../session/live.ts"
import { directoryLock, SessionLocks } from "../session/locks.ts"
import { sessionEnvelope } from "../session/replies.ts"
import { SessionStore } from "../session/store.ts"
import { copyIncluded, mainCheckout } from "../worktree.ts"
import { Git } from "../worktree/git.ts"
import { WorktreeLocation } from "../worktree/location.ts"
import { WorktreeSetup } from "../worktree/setup.ts"
import { Admission } from "./admission.ts"
import * as HandoffFlow from "./handoff.ts"
import * as Start from "./start.ts"

export * as Dispatch from "./dispatch.ts"

export class LinkRefused extends Schema.TaggedError<LinkRefused>()("LinkRefused", { message: Schema.String }) {}

const isSessionId = Schema.is(Session.Id)

export const resolveLiveTarget = (sessionStore: SessionStore.Interface, projectId: string) => (ref: string) =>
  Effect.gen(function* () {
    const id = yield* sessionStore.resolveSession(ref)
    const row = yield* sessionStore.getSession(id)

    if (row === undefined) return yield* new SessionNotFound({ sessionId: id, message: `No session ${id} here` })

    if (row.projectId !== projectId) return yield* new LinkRefused({ message: `${id} belongs to another project` })

    if (archived(row)) return yield* new SessionNotFound({ sessionId: id, message: `${id} was archived` })

    return id
  })

export interface RunInput {
  readonly runtimeTarget?: string | undefined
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
  readonly worktreeBase?: string | undefined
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

export interface Accepted extends Routing {
  readonly sessionId: Session.Id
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
  const plugins = yield* Plugins.Service
  const drain = yield* Drain.Service
  const fs = yield* FileSystem.FileSystem
  const scope = yield* Effect.scope
  const locks = yield* SessionLocks.Service
  const launcher = yield* Launcher.Service
  const delivery = yield* Delivery.Service
  const admission = yield* Admission.Service
  const issueStore = yield* IssueStore.Service
  const { transaction } = yield* Bus.Service
  const self = yield* Identity.Service
  const secrets = yield* Secret.Service
  const setup = yield* WorktreeSetup.Service
  const reactor = yield* Reactor.make
  const lock = yield* Semaphore.make(1)
  const { worktreeOf } = launcher
  const placing = new Map<Session.Id, Deferred.Deferred<void>>()

  const start = yield* Start.make
  const { startOf, provided, chosenRuntime, attach, allocating, prepare } = start

  const failStart = (id: Session.Id, process: number | undefined, cause: Cause.Cause<unknown>) =>
    Effect.gen(function* () {
      const session = yield* sessionStore.getSession(id)

      if (Cause.hasInterruptsOnly(cause) || session === undefined) return
      const error = messageOf(Cause.squash(cause))
      const limit = yield* launcher.limitOf(session, error)
      const execution = yield* sessionStore.openExecution(id)

      if (execution !== undefined)
        yield* sessionStore.closeExecution(id, execution, "failed", { failure: limit?.failure })

      const text = `${sessionLabel(session)} failed to start ${session.choice.harness}: ${limit === undefined ? error : limitText(limit.failure, limit.about)}`
      const goesOn = goesOnAt(limit?.failure.resetAt, yield* Clock.currentTimeMillis) === undefined ? "" : GOES_ON

      if ((yield* inboxStore.untakenTask(id)) !== undefined)
        yield* sessionStore.endUnstarted(id, text + goesOn, undefined, error || undefined)
      else {
        const handed = process === undefined ? [] : yield* inboxStore.handedTo(id, process)
        const rows = [...handed, ...(yield* inboxStore.pendingInbox(id))].filter((row) => !row.handoff)
        yield* launcher.notice(session, `${text}${yield* inbox.lost(session, rows, error)}${goesOn}`)
      }

      if (process !== undefined) yield* sessionStore.endProcess(id, "launch_failed", process)
    })

  const endUnplaced = (id: Session.Id, process: number) =>
    sessionStore
      .getSession(id)
      .pipe(
        Effect.flatMap((now) =>
          now?.process?.id === process && now.process.placedAt === null && now.process.endedAt === null
            ? sessionStore.endProcess(id, "launch_failed", process)
            : Effect.void,
        ),
      )

  const setUp = (id: Session.Id) =>
    Effect.gen(function* () {
      const session = yield* sessionStore.getSession(id)

      if (
        session === undefined ||
        (yield* sessionStore.isRoot(id)) ||
        (yield* inboxStore.untakenTask(id)) === undefined ||
        (yield* sessionStore.earlierInDirectory(id)) !== undefined
      )
        return
      const { root, cwd } = yield* launcher.locate(session)
      yield* setup.run({ sessionId: id, projectId: session.projectId, checkout: root, directory: cwd })
    })

  const creatorPlaced = (id: Session.Id) =>
    Effect.gen(function* () {
      const creator = yield* sessionStore.creatorOf(id)
      const placed = creator !== undefined && "local" in creator ? placing.get(creator.local) : undefined

      if (placed !== undefined) yield* Deferred.await(placed)
    })

  const launch = (id: Session.Id, process: number, now: StartNow, withoutInput: boolean) =>
    Effect.suspend(() => {
      const leave = drain.track(`start ${id}`)

      const start = Effect.gen(function* () {
        const session = yield* sessionStore.getSession(id)

        if (session === undefined || archived(session) || session.process?.id !== process) return
        const h = yield* runtimes.route(session.choice.runtime)
        yield* runtimes.online(h)

        if (withoutInput) yield* launcher.start(h, session, undefined, now)
        else
          yield* delivery.deliverQueued(h, session, undefined, (text, onHandover) =>
            launcher.start(h, session, { text, onHandover }, now),
          )
      })

      const failed = (cause: Cause.Cause<unknown>) => failStart(id, process, cause)

      return creatorPlaced(id).pipe(
        Effect.andThen(setUp(id)),
        Effect.onError(failed),
        Effect.andThen(locks.withLock(id)(start.pipe(Effect.onError(failed)))),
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
    harnesses.find(session.choice.harness)?.ownHarnessSessionId !== true
      ? sessionStore.hasStartedOnHarness(session.id, session.choice.harness, session.choice.provider)
      : Effect.succeed(false)

  type Now = { readonly id: Session.Id; readonly routing: Routing; readonly start: StartNow }

  const admit = (id: Session.Id, max: number | undefined, now: Now | undefined, withoutInput: boolean) =>
    Effect.gen(function* () {
      const session = yield* sessionStore.getSession(id)

      if (session === undefined) return "gone" as const
      const start = yield* startOf(session, now?.id === id ? now.routing : undefined)

      if (yield* unresumable(session, start.resume)) {
        yield* failStart(
          id,
          undefined,
          Cause.fail(
            new SessionNotFound({
              sessionId: id,
              message: `${id} exited before the runtime reported its session id; run a new session`,
            }),
          ),
        )

        return "gone" as const
      }

      const admitted = yield* sessionStore.admitProcess(id, start, max)

      if (admitted === "full" || admitted === "gone") return admitted

      const placed = yield* Deferred.make<void>()
      const onPlaced = Effect.asVoid(Deferred.succeed(placed, undefined))
      placing.set(id, placed)

      yield* launch(id, admitted, { ...(now?.id === id && now.start), onPlaced }, withoutInput).pipe(
        Effect.ensuring(
          Effect.suspend(() => {
            if (placing.get(id) === placed) placing.delete(id)

            return onPlaced
          }),
        ),
        Effect.forkIn(scope),
      )

      return "started" as const
    })

  const admitWaiting = (now?: Now) =>
    Effect.gen(function* () {
      const max = yield* admission.limit

      for (const id of yield* sessionStore.waitQueue()) if ((yield* admit(id, max, now, false)) === "full") return
    })

  const roomNow = Effect.gen(function* () {
    if ((yield* sessionStore.waitQueue()).length > 0) return false

    return yield* sessionStore.hasRoom(yield* admission.limit)
  })

  const walk = lock.withPermits(1)(admitWaiting())

  const reopen = Effect.fn("Dispatch.reopen")(function* (id: Session.Id) {
    yield* plugins.settled
    yield* Effect.gen(function* () {
      yield* admitWaiting()

      if (yield* roomNow) yield* admit(id, yield* admission.limit, undefined, true)
    }).pipe(lock.withPermits(1), Reactor.logFailure(`reopen ${id}`))
  })

  const directoryOf = (input: RunInput, id: string) =>
    Effect.gen(function* () {
      const refuse = (why: string) =>
        new SessionNotFound({
          sessionId: id,
          message: `--worktree ${id}: ${why}`,
          action: "Run vibest ls --stopped and use a listed session id.",
        })

      const p = isSessionId(id) ? yield* sessionStore.getSession(id) : undefined

      if (!p) return yield* refuse(`no session ${id}`)

      if (p.projectId !== input.projectId) return yield* refuse("it belongs to another project")

      if (archived(p)) return yield* refuse("it was archived")

      const worktree = yield* worktreeOf(p).pipe(Effect.mapError((e) => refuse(e.message)))

      if (!(yield* fs.exists(worktree).pipe(Effect.orDie)))
        return yield* refuse(`ineligible: its worktree ${worktree} is gone`)

      if (
        worktree !== input.root &&
        !(yield* listProjectRepositories(worktree).pipe(Effect.mapError((e) => refuse(e.message)))) &&
        !Option.contains(yield* mainCheckout(worktree).pipe(Effect.option), input.root)
      )
        return yield* refuse(`ineligible: its worktree is not in ${input.root}`)

      return worktree
    })

  const run = Effect.fn("Dispatch.run")(
    function* (input: RunInput) {
      const senderId = input.parentSessionId ?? input.origin?.sessionId

      if (senderId === undefined) return yield* new NoCallingSession({})
      const root = input.root

      const parent = isSessionId(input.parentSessionId)
        ? yield* sessionStore.getSession(input.parentSessionId)
        : undefined

      const parentRuntime = parent === undefined ? undefined : runtimeOf(parent) || undefined

      const parentGroup =
        parent === undefined
          ? undefined
          : {
              harness: harnessIdOf(parent),
              provider: parent.process?.provider ?? undefined,
              model: parent.process?.model ?? undefined,
            }

      const splitId = input.split

      const refuseSplit = (why: string) =>
        new SessionNotFound({
          sessionId: splitId ?? "",
          message: `--split ${splitId}: ${why}`,
          action: "Run vibest ls --stopped and use a listed session id.",
        })

      const splitFrom = isSessionId(splitId) ? yield* sessionStore.getSession(splitId) : undefined

      if (splitId !== undefined) {
        if (splitFrom === undefined) return yield* refuseSplit(`no session ${splitId}`)

        if (splitFrom.projectId !== input.projectId) return yield* refuseSplit("it belongs to another project")

        if (archived(splitFrom)) return yield* refuseSplit("it was archived")
      }

      const projectId = Project.Id.make(input.projectId)
      const boundIssue = input.issue === undefined ? undefined : yield* issueStore.get(projectId, input.issue)
      const resolveLink = resolveLiveTarget(sessionStore, projectId)

      const fromLinks = yield* Effect.forEach(input.from ?? [], resolveLink)
      const toLinks = yield* Effect.forEach(input.to ?? [], resolveLink)
      const withLinks = yield* Effect.forEach(input.with ?? [], resolveLink)

      const id = input.id === undefined ? yield* sessionStore.newSessionId : Session.Id.make(input.id)
      const { files, owned: attachmentsOwned } = yield* attach(projectId, id, input.files ?? [])

      const issues = boundIssue && [{ ref: `I-${boundIssue.number}`, title: boundIssue.title }]
      const prompt = secrets.redact(input.prompt)
      const facts = { directory: root, parentSessionId: input.parentSessionId, prompt, files, issues }

      const agent = input.agent ?? (yield* plugins.agent(facts))

      const decision = yield* plugins.start(
        {
          ...facts,
          agent,
          harness: input.harness,
          provider: input.provider,
          model: input.model,
          harnesses: yield* harnessList.pipe(
            Effect.provideService(Harness.Service, harness),
            Effect.provideService(Harnesses.Service, harnesses),
          ),
          environmentId: self.id,
          runtime: input.runtime ?? (splitFrom === undefined ? undefined : runtimeOf(splitFrom)),
          parentRuntime,
        },
        { type: "new", parent: parentGroup },
      )

      const { provider, model } = decision

      const runnableHere = harnessList.pipe(
        Effect.provideService(Harness.Service, harness),
        Effect.provideService(Harnesses.Service, harnesses),
        Effect.map((rows) => rows.filter((row) => row.status.type === "available").map((row) => row.harnessId)),
      )

      if (decision.harness === undefined) return yield* new NoHarnessChosen({ known: yield* runnableHere })
      const rt = yield* chosenRuntime(decision)
      const target = self.id === decision.environmentId ? input.runtimeTarget : undefined
      const runtimeKind = rt.id

      if (splitFrom !== undefined) {
        if (runtimeOf(splitFrom) !== runtimeKind)
          return yield* refuseSplit(`it runs in ${runtimeOf(splitFrom)}, not ${runtimeKind}`)

        if (rt.splits !== true)
          return yield* new Forbidden({
            method: "session.run",
            message: `--split ${splitId}: ${rt.id} has no split; leave --split out, or use --worktree ${splitId} to share its directory`,
          })
      }

      const inheritedFrom = decision.decisions.harness === "parent" ? parent?.id : undefined

      const routed = (e: HarnessUnavailable) =>
        Effect.gen(function* () {
          const origin =
            inheritedFrom !== undefined
              ? ` (inherited from ${inheritedFrom})`
              : routedBy(decision.decisions).length > 0
                ? ` (routed: ${describeRun({ ...decision, harness: e.harness })})`
                : ""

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

      const task = sessionEnvelope(senderId, decision.prompt, {
        environmentId: input.origin?.environmentId,
        attachments: files,
      })

      const routing: Routing = { decisions: decision.decisions, trace: decision.trace }
      const now = yield* Clock.currentTimeMillis

      const accept = (shared: string | undefined) =>
        Effect.scoped(
          Effect.gen(function* () {
            const handedOver = yield* Ref.make(false)

            const cwd =
              shared === undefined
                ? yield* prepare(
                    root,
                    {
                      base: input.worktreeBase,
                      commit: input.commit,
                      folders: input.folders,
                      creator: input.parentSessionId,
                    },
                    handedOver,
                  )
                : shared

            if (
              shared !== undefined &&
              !(yield* listProjectRepositories(root).pipe(
                Effect.mapError((e) => new ExecutionAllocationFailed({ message: `${root}: ${e.message}` })),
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
              lastActiveAt: now,
            }

            return yield* lock.withPermits(1)(
              Effect.uninterruptible(
                Effect.gen(function* () {
                  const retried =
                    input.request === undefined
                      ? undefined
                      : yield* sessionStore.runByRequest(
                          input.projectId,
                          input.request,
                          input.parentSessionId,
                          input.origin,
                        )

                  if (retried !== undefined) return { before: retried }

                  if (input.env !== undefined && !(yield* roomNow))
                    return yield* new ExecutionAllocationFailed({
                      message: "no free slot; --env cannot be kept for a later start",
                    })

                  const inserted = yield* transaction(
                    Effect.gen(function* () {
                      const inserted = yield* sessionStore.insertSession(draft, projectId, {
                        cwd,
                        task,
                        parentSessionId: parent?.id,
                        request: input.request,
                        origin: input.origin,
                        links: { from: fromLinks, to: toLinks, with: withLinks },
                      })

                      if (inserted === true && boundIssue !== undefined)
                        yield* issueStore
                          .update(
                            projectId,
                            boundIssue.issueId,
                            { addSessions: [{ environmentId: self.id, sessionId: id }] },
                            input.parentSessionId === undefined
                              ? { type: "vibest" }
                              : {
                                  type: "session",
                                  environmentId: self.id,
                                  sessionId: Session.Id.make(input.parentSessionId),
                                },
                          )
                          .pipe(Effect.orDie)

                      return inserted
                    }),
                  ).pipe(Effect.catchTag("SqlError", Effect.die))

                  if (inserted === "parent-ended")
                    return yield* new SessionNotFound({
                      sessionId: input.parentSessionId!,
                      message: `${input.parentSessionId} has ended and can no longer start sessions`,
                    })

                  if (inserted !== true) return { before: inserted }

                  yield* Ref.set(handedOver, true)
                  yield* Ref.set(attachmentsOwned, true)
                  yield* admitWaiting({ id, routing, start: { splitFrom: splitFrom?.id, env: input.env, target } })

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
          sessionId: before.id,
          harness: before.harness || harnessId,
          provider: before.harness === "" ? provider : before.provider,
          model: before.harness === "" ? model : before.model,
          runtime: before.runtime || runtimeKind,
          decisions: before.routing?.decisions ?? {},
          trace: before.routing?.trace ?? [],
        }
      }

      return { sessionId: id, harness: harnessId, provider, model, runtime: runtimeKind, ...routing }
    },
    Effect.scoped,
    provided,
  )

  const handoff = yield* HandoffFlow.make(start)

  const failQueuedBeforeExit = Effect.gen(function* () {
    for (const id of yield* sessionStore.waitQueue()) {
      const session = yield* sessionStore.getSession(id)
      const exited = session?.process?.endReason === "exited" ? session.process.endedAt : null

      if (session === undefined || exited === null) continue
      const queued = yield* inboxStore.pendingBefore(id, exited)

      const told = yield* Effect.filter(queued, (row) => {
        const sender = localSessionOf(row.sender, self.id)

        return !isSessionId(sender)
          ? Effect.succeed(false)
          : Effect.map(sessionStore.getSession(sender), (s) => s?.process?.endedAt === null && !sessionEnded(s))
      })

      yield* inboxStore.setInboxStatus(
        id,
        queued.filter((row) => !told.includes(row)).map((row) => row.id),
        "failed",
        undefined,
        undefined,
        "it exited",
      )

      if (told.length > 0) yield* inbox.undelivered(session, told, "it exited")
    }
  })

  yield* Effect.forkIn(
    Effect.gen(function* () {
      yield* plugins.settled
      yield* failQueuedBeforeExit
      yield* reactor.on([ProcessEvent.Ended, SessionEvent.InboxEnqueued], () => walk)
      yield* admission.limits.pipe(
        Stream.runForEach(() => walk),
        Effect.forkScoped,
      )
      yield* walk
    }).pipe(Reactor.logFailure("dispatch")),
    scope,
  )

  return { run, handoff, reopen }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Dispatch") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Bus.node,
    Admission.node,
    Attachments.node,
    Secret.node,
    SessionStore.node,
    InboxStore.node,
    Inbox.node,
    Delivery.node,
    Executions.node,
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
    WorktreeLocation.node,
    WorktreeSetup.node,
    PlatformNode.secureRandom,
    PlatformNode.fileSystem,
    PlatformNode.layout,
    PlatformNode.path,
  ],
})
