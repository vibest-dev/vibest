import { messageOf } from "@vibest/schema/error"
import type { Sender } from "@vibest/schema/event"
import { randomId, sessionLabel } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { ProcessEvent } from "@vibest/schema/process-event"
import {
  AllocationFailed,
  describeSpawn,
  NoCallingSession,
  NoHarnessChosen,
  NoRuntime,
  NoSuchSession,
  runnableNote,
  type RuntimeMachine,
  HarnessUnavailable,
  type HarnessId,
  HandoffRefused,
  LaunchFailed,
  SessionBusy,
} from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { LayerNode } from "@vibest/util/layer-node"
import {
  Cause,
  Clock,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Predicate,
  Ref,
  Schema,
  Semaphore,
  Stream,
} from "effect"
import { SecureRandom } from "effect/crypto"
import { Hex } from "effect/encoding"

import { definitionLaunch } from "../agent/launch.ts"
import { Agents, unknownAgent } from "../agent/registry.ts"
import { Bus } from "../bus.ts"
import {
  type NewSession,
  type ProcessStart,
  type SessionRow,
  harnessIdOf,
  limitText,
  runtimeOf,
  archived,
  exitedAt,
  terminalOf,
} from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { harnessCatalog, harnessOptions, Harness, preflight } from "../harness.ts"
import { Harnesses, unprovided } from "../harness/registry.ts"
import { Inbox } from "../inbox.ts"
import { InboxStore } from "../inbox/store.ts"
import { IssueStore } from "../issue/store.ts"
import { ALLOCATION_LEAF, ALLOCATION_NAME_ATTEMPTS, safeRepositoryDirectory } from "../paths.ts"
import { Plugins, type Routing } from "../plugin.ts"
import {
  createIsolatedWorktrees,
  discardIsolatedWorktrees,
  listProjectRepositories,
  type PinnedFolder,
} from "../project/create.ts"
import * as Reactor from "../reactor.ts"
import type { RemoteStart } from "../remote/sql.ts"
import { RemoteStore } from "../remote/store.ts"
import { Drain } from "../runtime/drain.ts"
import { machinesListing as machines, Runtimes, type Terminal } from "../runtime/registry.ts"
import { Secret } from "../secret/secret.ts"
import { Delivery } from "../session/delivery.ts"
import { Executions } from "../session/executions.ts"
import { Launcher, type StartNow } from "../session/launcher.ts"
import { directoryLock, SessionLocks } from "../session/locks.ts"
import { sessionEnvelope, unwrapped } from "../session/replies.ts"
import { senderLabel } from "../session/sql-reads.ts"
import { SessionStore } from "../session/store.ts"
import {
  addWorktree,
  allocationParentBlocked,
  copyIncluded,
  mainCheckout,
  removeWorktree,
  repositoryDirectoryName,
} from "../worktree.ts"
import { Git } from "../worktree/git.ts"
import { Admission } from "./admission.ts"
import { carrierLabel, handoffInput } from "./handoff-input.ts"
import { type Handoff, type HandoffInput, HandoffPort } from "./handoff-port.ts"

export * as Dispatch from "./dispatch.ts"

export class LinkRefused extends Schema.TaggedError<LinkRefused>()("LinkRefused", { message: Schema.String }) {}

export const defaultSessionName = (prompt: string) => (prompt.trim().split("\n")[0] ?? "").slice(0, 40) || "task"

export interface Attachment {
  readonly name: string
  readonly content: Uint8Array
}

const UNNAMED = new Set(["", ".", ".."])

export const attachmentNames = (names: ReadonlyArray<string>) => {
  const taken = new Set<string>()

  return names.map((given) => {
    const name = UNNAMED.has(given) ? "file" : given.replace(/\p{Cc}/gu, "_")
    const dot = name.lastIndexOf(".")
    const stem = dot > 0 ? name.slice(0, dot) : name
    const extension = dot > 0 ? name.slice(dot) : ""
    let unique = name

    for (let n = 2; taken.has(unique); n++) unique = `${stem}-${n}${extension}`
    taken.add(unique)

    return unique
  })
}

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
  readonly agent: string
  readonly share?: string | undefined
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
  const layout = yield* Layout
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const secureRandom = yield* SecureRandom.SecureRandom
  const git = yield* Git.Service
  const scope = yield* Effect.scope
  const locks = yield* SessionLocks.Service
  const launcher = yield* Launcher.Service
  const delivery = yield* Delivery.Service
  const admission = yield* Admission.Service
  const executions = yield* Executions.Service
  const handoffPort = yield* HandoffPort.Service
  const issueStore = yield* IssueStore.Service
  const { transaction } = yield* Bus.Service
  const remoteStore = yield* RemoteStore.Service
  const secrets = yield* Secret.Service
  const reactor = yield* Reactor.make
  const lock = yield* Semaphore.make(1)
  const { worktreeOf } = launcher

  const startOf = (session: SessionRow, routing: Routing | undefined) =>
    Effect.gen(function* () {
      const { harness, provider, model, runtime } = session.choice
      const conversation = (yield* sessionStore.conversationOf(session.id, harness, provider))?.conversation
      const resume = conversation ?? (harnesses.find(harness)?.ownSessionId === true ? randomId() : undefined)

      return {
        harness,
        ...(provider !== null && { provider }),
        ...(model !== null && { model }),
        ...(routing !== undefined && { routing }),
        runtime,
        ...(resume !== undefined && { resume }),
      } satisfies ProcessStart
    })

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

      if ((yield* inboxStore.untakenTask(id)) !== undefined) yield* sessionStore.endUnstarted(id, "not_started", text)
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

      for (const id of yield* sessionStore.waitingToStart()) {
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
    if ((yield* sessionStore.waitingToStart()).length > 0) return false

    return yield* sessionStore.hasRoom(yield* admission.limit)
  })

  const walk = lock.withPermits(1)(admitWaiting())

  const provided = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Git.Service>) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(Git.Service, git),
    )

  const machinesListing = machines(
    runtimes,
    harnesses.all.map((adapter) => adapter.id),
  )

  const chosenRuntime = (decision: {
    readonly machine: { readonly id: string }
    readonly runtime: string | undefined
  }) =>
    Effect.gen(function* () {
      if (decision.runtime === undefined) {
        const machines = yield* machinesListing

        const list = machines[0]!.runtimes
          .map((runtime) => `${runtime.kind}: ${runtime.status}${runtime.reason ? ` (${runtime.reason})` : ""}`)
          .join("; ")

        return yield* new NoRuntime({
          message: `no terminal runtime was chosen for this start (${list || "none is loaded"})`,
        })
      }

      const rt = yield* runtimes.route(decision.runtime)
      yield* runtimes.online(rt)

      return rt
    })

  const shareOf = (input: RunInput, id: string, runtime: string) =>
    Effect.gen(function* () {
      const refuse = (why: string) => new NoSuchSession({ id, message: `--share ${id}: ${why}` })
      const p = yield* sessionStore.getSession(id)

      if (!p) return yield* refuse(`no session ${id}`)

      if (p.projectId !== input.projectId) return yield* refuse("it belongs to another project")

      if (archived(p)) return yield* refuse("it was archived")

      if (runtimeOf(p) !== runtime) return yield* refuse(`ineligible: it runs in ${runtimeOf(p)}, not ${runtime}`)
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
      const agent = input.agent
      const definition = agents.find(agent)

      if (definition === undefined) return yield* unknownAgent(agent, agents)
      const ownLaunch = definitionLaunch(definition, input)

      const parent =
        input.parentSessionId === undefined ? undefined : yield* sessionStore.getSession(input.parentSessionId)

      const parentRuntime = parent === undefined ? undefined : runtimeOf(parent) || undefined
      const from = input.harness !== undefined || ownLaunch !== undefined ? undefined : parent

      const namedShare =
        input.runtime === undefined && input.share !== undefined
          ? yield* sessionStore.getSession(input.share)
          : undefined

      const followedShare =
        namedShare !== undefined && namedShare.projectId === input.projectId && !archived(namedShare)
          ? namedShare
          : undefined

      const boundIssue = input.issue === undefined ? undefined : yield* issueStore.get(input.projectId, input.issue)
      const resolveLink = resolveLiveTarget(sessionStore, input.projectId)

      const fromLinks = yield* Effect.forEach(input.from ?? [], resolveLink)
      const toLinks = yield* Effect.forEach(input.to ?? [], resolveLink)
      const withLinks = yield* Effect.forEach(input.with ?? [], resolveLink)

      const id = yield* sessionStore.newSessionId
      const attachments = input.files ?? []
      const sessionFolder = layout.sessionFolder(input.projectId, id)
      const filesFolder = path.join(sessionFolder, "files")

      const files = attachmentNames(attachments.map((file) => path.basename(file.name))).map((name) =>
        path.join(filesFolder, name),
      )

      const dropAttachments =
        attachments.length === 0
          ? Effect.void
          : fs.remove(sessionFolder, { recursive: true, force: true }).pipe(Effect.ignore)

      const writeAttachments =
        attachments.length === 0
          ? Effect.void
          : fs.makeDirectory(filesFolder, { recursive: true }).pipe(
              Effect.andThen(
                Effect.forEach(attachments, (file, i) => fs.writeFile(files[i]!, file.content), { discard: true }),
              ),
              Effect.onError(() => dropAttachments),
              Effect.mapError(
                (e) =>
                  new AllocationFailed({
                    message: `cannot copy the attached files into ${filesFolder}: ${e.message}`,
                  }),
              ),
            )

      const attachmentsOwned = yield* Ref.make(false)
      yield* Effect.acquireRelease(writeAttachments, () =>
        Ref.get(attachmentsOwned).pipe(Effect.flatMap((owned) => (owned ? Effect.void : dropAttachments))),
      )

      const decision = yield* plugins.start(
        {
          project: root,
          agent,
          parentSessionId: input.parentSessionId,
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
          runtime: followedShare === undefined ? input.runtime : runtimeOf(followedShare),
          parentRuntime,
          machines: yield* machinesListing,
        },
        ownLaunch?.decidedBy,
      )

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

      const inheritedFrom =
        from !== undefined && Object.keys(decision.decidedBy).length === 0 && decision.harness === harnessIdOf(from)
          ? from.id
          : undefined

      const routed = (e: HarnessUnavailable) =>
        Effect.gen(function* () {
          const origin =
            Object.keys(decision.decidedBy).length > 0
              ? ` (routed: ${describeSpawn({ ...decision, harness: e.harness })})`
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

      const reserveWorktree = (folders: boolean) =>
        Effect.gen(function* () {
          const refuse = (message: string) => new AllocationFailed({ message })

          const repository = folders
            ? path.basename(root)
            : yield* repositoryDirectoryName(root).pipe(Effect.mapError((e) => refuse(e.message)))

          if (!safeRepositoryDirectory(repository))
            return yield* refuse(
              `repository name ${JSON.stringify(repository)} cannot be a directory under worktrees (empty, unsafe, or a session id)`,
            )
          const parentPath = path.join(layout.worktrees, repository)

          if (
            yield* allocationParentBlocked(parentPath).pipe(
              Effect.mapError((e) => refuse(`${parentPath}: ${e.message}`)),
            )
          )
            return yield* refuse(
              `refusing to allocate inside ${parentPath}: it is an existing worktree or not a directory`,
            )
          yield* fs.makeDirectory(parentPath, { recursive: true }).pipe(Effect.mapError((e) => refuse(e.message)))

          for (let i = 0; i < ALLOCATION_NAME_ATTEMPTS; i++) {
            const candidate = Hex.encode(yield* secureRandom.randomBytes(2))

            if (!ALLOCATION_LEAF.test(candidate)) continue
            const where = layout.allocationWorktree(repository, candidate)

            const made = yield* fs.makeDirectory(where).pipe(
              Effect.as(true),
              Effect.catchTag("PlatformError", (e) =>
                Predicate.isTagged(e.reason, "AlreadyExists")
                  ? Effect.succeed(false)
                  : Effect.fail(refuse(`${where}: ${e.message}`)),
              ),
            )

            if (made) return where
          }

          return yield* refuse(
            `no unused 4-hex worktree name under ${repository} after ${ALLOCATION_NAME_ATTEMPTS} attempts`,
          )
        })

      const allocating = (e: { readonly message: string }) => new AllocationFailed({ message: e.message })

      const undoUnlessOwned = <A, E, R>(
        acquire: Effect.Effect<A, E, R>,
        owned: Ref.Ref<boolean>,
        undo: (a: A) => Effect.Effect<unknown, unknown, FileSystem.FileSystem | Path.Path | Git.Service>,
      ) =>
        Effect.acquireRelease(acquire, (a) =>
          Ref.get(owned).pipe(Effect.flatMap((kept) => (kept ? Effect.void : provided(Effect.ignore(undo(a)))))),
        )

      const accept = (shared: string | undefined) =>
        Effect.scoped(
          Effect.gen(function* () {
            const handedOver = yield* Ref.make(false)

            const listed = yield* listProjectRepositories(root).pipe(
              Effect.mapError((e) => new AllocationFailed({ message: `${root}: ${e.message}` })),
            )

            const folders = input.folders ?? listed

            const cwd =
              shared ??
              (yield* undoUnlessOwned(reserveWorktree(listed !== undefined), handedOver, (reserved) =>
                fs.remove(reserved, { recursive: true }),
              ))

            if (shared === undefined && folders)
              yield* undoUnlessOwned(
                createIsolatedWorktrees(folders, cwd).pipe(Effect.mapError(allocating)),
                handedOver,
                () => discardIsolatedWorktrees(cwd),
              )
            else if (shared === undefined)
              yield* undoUnlessOwned(
                addWorktree(root, cwd, input.commit).pipe(Effect.mapError(allocating)),
                handedOver,
                () => removeWorktree(root, cwd),
              )

            if (!folders) yield* copyIncluded(root, cwd).pipe(Effect.mapError(allocating))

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
                      : yield* sessionStore.spawnedBy(input.projectId, input.request)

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
                  yield* admitWaiting({ id, routing, start: { splitFrom: input.share, env: input.env, target } })

                  return { before: undefined }
                }),
              ),
            )
          }),
        )

      const accepted =
        input.share === undefined
          ? yield* accept(undefined)
          : yield* locks.withLock(directoryLock((yield* sessionStore.sessionDirectory(input.share)) ?? ""))(
              Effect.gen(function* () {
                const shared = yield* shareOf(input, input.share!, runtimeKind)

                return yield* accept(shared)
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

  const handing = new Set<string>()

  const crossMachine = (id: string) =>
    new HandoffRefused({ id, message: "cross-machine handoff comes with remote sync" })

  const handoff: Handoff = Effect.fn("Dispatch.handoff")(function* (id: string, input: HandoffInput, by: Sender) {
    if (input.machine !== undefined && input.machine !== "local") return yield* crossMachine(id)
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

    if (handing.has(id)) return yield* new SessionBusy({ id, message: `${id}: a handoff is in progress` })
    handing.add(id)

    return yield* Effect.gen(function* () {
      const from = session.choice
      const provider = input.provider ?? (input.harness === undefined ? (from.provider ?? undefined) : undefined)

      const model =
        input.model ??
        (input.harness === undefined && input.provider === undefined ? (from.model ?? undefined) : undefined)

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
        harnesses: yield* harnessOptions.pipe(
          Effect.provideService(Harness.Service, harness),
          Effect.provideService(Harnesses.Service, harnesses),
        ),
        machine: { id: "local" },
        runtime: from.runtime || undefined,
        parentRuntime: undefined,
        machines: yield* machinesListing,
        handoff: {
          from: {
            harness: from.harness,
            provider: from.provider ?? undefined,
            model: from.model ?? undefined,
          },
        },
      })

      if (decision.machine.id !== "local") return yield* crossMachine(id)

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

      const next = { ...session, choice }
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

      return {
        id,
        ...carrier,
        message: live
          ? `${id} now runs on ${carrierLabel(choice)}${resumed ? ", resuming its earlier conversation there" : ""}`
          : `${id} will run on ${carrierLabel(choice)} when its next input starts it`,
      }
    }).pipe(Effect.ensuring(Effect.sync(() => handing.delete(id))))
  }, provided)

  yield* reactor.on([ProcessEvent.Ended, SessionEvent.InboxEnqueued], () => walk)
  yield* admission.limits.pipe(
    Stream.runForEach(() => walk),
    Effect.forkScoped,
  )
  yield* Effect.forkIn(walk.pipe(Reactor.logFailure("dispatch")), scope)

  yield* handoffPort.bind(handoff)

  return { run, handoff }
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
    Drain.node,
    Git.node,
    Harness.node,
    Harnesses.node,
    Launcher.node,
    Plugins.node,
    Runtimes.node,
    SessionLocks.node,
    IssueStore.node,
    RemoteStore.node,
    PlatformNode.secureRandom,
    PlatformNode.fileSystem,
    PlatformNode.layout,
    PlatformNode.path,
  ],
})
