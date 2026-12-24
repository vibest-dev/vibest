import { Harness as PluginHarness } from "@vibest/plugin/builtin"
import { SESSION_ID_ENV, SECRETS_KEY_ENV } from "@vibest/schema/caller-env"
import { messageOf } from "@vibest/schema/error"
import type { SessionId } from "@vibest/schema/id"
import { Layout, VibestCommand } from "@vibest/schema/layout"
import { type ExecutionState, SessionBusy, SessionNotFound } from "@vibest/schema/session"
import { Text } from "@vibest/schema/text"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Clock, Context, Duration, Effect, Exit, FileSystem, Layer, Path, Predicate, Ref } from "effect"
import { SecureRandom } from "effect/crypto"
import { ChildProcessSpawner } from "effect/process"

import { definitionIn, withProcess, type Launch } from "../agent/launch.ts"
import { Agents } from "../agent/registry.ts"
import { Bus } from "../bus.ts"
import {
  type SessionRow,
  harnessIdOf,
  runtimeOf,
  terminalOf,
  exitedAt,
  archived,
  limitFailure,
  type ExecutionFailure,
  type LimitAbout,
} from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { cliEnv, Harness, startable } from "../harness.ts"
import { Harnesses } from "../harness/registry.ts"
import { limitSeen, Subscriptions } from "../harness/subscriptions.ts"
import { Identity } from "../identity.ts"
import { Inbox } from "../inbox.ts"
import { InboxStore } from "../inbox/store.ts"
import { IssueStore } from "../issue/store.ts"
import { listProjectRepositories, projectRoot } from "../project/create.ts"
import { ProjectStore } from "../project/store.ts"
import { Processes } from "../runtime/processes.ts"
import { type RuntimeError, Runtimes, type Runtime, type Terminal } from "../runtime/registry.ts"
import { Secret } from "../secret/secret.ts"
import { mainCheckout, repositoryDirectoryName } from "../worktree.ts"
import { Git } from "../worktree/git.ts"
import { WorktreeLocation } from "../worktree/location.ts"
import { Executions } from "./executions.ts"
import { SessionLocks, terminalLock } from "./locks.ts"
import { HARNESS_EXIT_WAIT, stopAgent } from "./release.ts"
import { isUsageLimitError } from "./replies.ts"
import { processKey, SessionStore } from "./store.ts"
import { ownIssues, projectText, type SystemPromptInput, systemPrompt, withTask } from "./system-prompt.ts"
import { Pickup, Typed } from "./typed.ts"

export * as Launcher from "./launcher.ts"

export const runtimeEnv = (runtime: string, target?: Terminal) =>
  JSON.stringify({ runtime, ...(target !== undefined && { target }) })

export interface FirstInput {
  readonly text: string
  readonly onHandover: Effect.Effect<void>
}

export type StartNow = {
  readonly splitFrom?: SessionId | undefined
  readonly env?: Readonly<Record<string, string>> | undefined
  readonly target?: string | undefined
}

const LOG_PAGE = 1000

export const make = Effect.gen(function* () {
  const bus = yield* Bus.Service
  const projectStore = yield* ProjectStore.Service
  const sessionStore = yield* SessionStore.Service
  const inboxStore = yield* InboxStore.Service
  const inheritedProcesses = yield* sessionStore.unendedProcesses
  const subscriptions = yield* Subscriptions.Service
  const processes = yield* Processes.Service
  const runtimes = yield* Runtimes.Service
  const harness = yield* Harness.Service
  const harnesses = yield* Harnesses.Service
  const agents = yield* Agents.Service
  const inbox = yield* Inbox.Service
  const layout = yield* Layout
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const secureRandom = yield* SecureRandom.SecureRandom
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const git = yield* Git.Service
  const location = yield* WorktreeLocation.Service
  const vibest = yield* VibestCommand
  const { launched } = yield* Executions.Service
  const { openFirst } = yield* Typed.Service
  const locks = yield* SessionLocks.Service
  const self = yield* Identity.Service
  const issueStore = yield* IssueStore.Service
  const secrets = yield* Secret.Service

  const provided = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner | Git.Service
    >,
  ) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(Git.Service, git),
    )

  const notice = Effect.fn("Launcher.notice")((session: SessionRow, message: string) =>
    inbox.enqueue({ sessionId: session.id, text: message }),
  )

  const closeWithNotice = Effect.fn("Launcher.closeWithNotice")(
    (
      session: SessionRow,
      execution: number,
      status: Exclude<ExecutionState, "none" | "open">,
      failure: ExecutionFailure,
      message: string,
    ) =>
      bus
        .transaction(
          Effect.gen(function* () {
            const closed = yield* sessionStore.closeExecution(session.id, execution, status, { failure })

            if (closed) yield* notice(session, message)

            return closed
          }),
        )
        .pipe(Effect.orDie),
  )

  const worktreeOf = Effect.fn("Launcher.worktreeOf")((session: SessionRow) =>
    sessionStore.sessionDirectory(session.id).pipe(
      Effect.flatMap((directory) =>
        directory
          ? Effect.succeed(directory)
          : Effect.fail(
              new SessionNotFound({
                sessionId: session.id,
                message: `${session.id} records no directory; nothing was deleted`,
              }),
            ),
      ),
    ),
  )

  const vibestEnv = (session: SessionRow) => ({
    [SESSION_ID_ENV]: session.id,
    VIBEST_HOME: layout.home,
    [SECRETS_KEY_ENV]: "",
  })

  const issuesOf = Effect.fn("Launcher.issuesOf")(function* (session: SessionRow) {
    return ownIssues({ environmentId: self.id, sessionId: session.id }, yield* issueStore.list(session.projectId))
  })

  const promptInputOf = Effect.fn("Launcher.promptInputOf")(function* (session: SessionRow) {
    const creator = yield* sessionStore.creatorLabel(session.id)
    const directory = yield* sessionStore.sessionDirectory(session.id)
    const projectDirectory = yield* projectStore.projectDirectory(session.projectId)

    const checkout =
      directory !== undefined &&
      directory !== "" &&
      projectDirectory !== undefined &&
      directory === projectDirectory &&
      !(yield* location.managed(directory, projectDirectory))

    const creatorLinked = creator !== undefined && (yield* inboxStore.maySend(session.id, creator.id, creator.remote))

    const definition = yield* definitionIn(agents, session.agent)

    return {
      agent: definition.id,
      system: definition.system,
      id: session.id,
      checkout,
      earlier: yield* sessionStore.earlierInDirectory(session.id),
      creator:
        creator === undefined
          ? undefined
          : { id: creator.id, label: creator.label, linked: creatorLinked, environmentId: creator.remote },
      linkedTo: yield* sessionStore.linkedTargets(session.id, creator),
      projectDir: layout.project(session.projectId),
      scratchpadDir: layout.scratchpadDir(session.projectId),
      codemodeDir: layout.codemodeFolder(session.projectId, session.id),
      issues: yield* issuesOf(session),
      ...(yield* projectText(layout.project(session.projectId))),
    } satisfies SystemPromptInput
  }, provided)

  const systemPromptOf = (session: SessionRow) =>
    Effect.map(promptInputOf(session), (input) => secrets.redact(systemPrompt(input)))

  const launchOf = Effect.fn("Launcher.launchOf")(function* (
    session: SessionRow,
    first?: string,
    caller?: Readonly<Record<string, string>>,
  ) {
    yield* startable(harnessIdOf(session), session.process?.provider ?? null).pipe(
      Effect.provideService(Harness.Service, harness),
      Effect.provideService(Harnesses.Service, harnesses),
    )
    const input = yield* promptInputOf(session)
    const system = secrets.redact(systemPrompt(input))
    const adapter = yield* harnesses.get(harnessIdOf(session))
    const pluginDir = yield* harness.plugin(adapter.id)
    const known = session.process?.harnessSessionId ?? null
    const resumeThis = known !== null && (yield* sessionStore.canResumeConversation(session.id, known))
    const relaunched = adapter.ownHarnessSessionId && (session.process?.placedAt ?? null) !== null
    const id = resumeThis || !relaunched ? known : yield* secureRandom.uuidV4()
    const env = { ...vibestEnv(session), ...(yield* cliEnv(vibest, adapter.id)) }

    const scratchpadDir = layout.scratchpadDir(session.projectId)
    yield* fs.makeDirectory(layout.scratchRoot, { recursive: true, mode: 0o700 }).pipe(Effect.ignore)
    yield* fs.makeDirectory(scratchpadDir, { recursive: true, mode: 0o700 }).pipe(Effect.ignore)
    yield* fs.makeDirectory(input.codemodeDir, { recursive: true }).pipe(Effect.ignore)

    const launchInput = {
      projectDir: layout.project(session.projectId),
      scratchpadDir,
      systemPrompt: system,
      provider: session.process?.provider ?? null,
      model: session.process?.model ?? null,
      harnessSessionId: id,
      resume: resumeThis,
      pluginDir,
      env,
    }

    const launch = {
      harness: adapter.id,
      argv: PluginHarness.harnessArgv(adapter, launchInput, first),
      ...(first !== undefined && { prompt: first }),
      ...PluginHarness.harnessEnv(adapter, launchInput, caller),
    } satisfies Launch

    return { launch, conversation: id }
  }, provided)

  const firstText = Effect.fn("Launcher.firstText")(function* (session: SessionRow, task: string) {
    return (yield* harnesses.get(harnessIdOf(session))).systemPromptInPrompt
      ? withTask(yield* systemPromptOf(session), task)
      : task
  }, provided)

  const taskInput = (session: SessionRow, task: string) =>
    Effect.map(firstText(session, task), (text): FirstInput => ({ text, onHandover: inboxStore.linkTask(session.id) }))

  const limitOf = (
    session: SessionRow,
    error: string,
  ): Effect.Effect<{ readonly failure: ExecutionFailure; readonly about: LimitAbout } | undefined> =>
    Effect.gen(function* () {
      if (!isUsageLimitError(error)) return undefined
      const now = yield* Clock.currentTimeMillis
      const seen = limitSeen(yield* subscriptions.list, harnessIdOf(session), session.process?.provider ?? "", now)

      return { failure: limitFailure(error, seen.resetAt), about: seen }
    })

  const launching = Effect.fn("Launcher.launching")(function* (
    session: SessionRow,
    first?: FirstInput,
    caller?: Readonly<Record<string, string>>,
  ) {
    const { launch: base, conversation } = yield* launchOf(session, first?.text, caller)
    const execution = yield* Ref.make<number | undefined>(undefined)
    const launch = (process: number | undefined) => withProcess(base, process)

    const beforeStart =
      first === undefined
        ? Effect.void
        : Effect.flatMap(openFirst(session.id, first.onHandover), (opened) => Ref.set(execution, opened))

    const deliver = (h: Runtime, row: SessionRow, terminal: Terminal) =>
      Effect.flatMap(Ref.get(execution), (opened) =>
        opened === undefined ? Effect.succeed(Pickup.Taken()) : launched(h, row, terminal, opened),
      )

    const abandoned = (cause: Cause.Cause<unknown>): Effect.Effect<void> =>
      Effect.gen(function* () {
        const opened = yield* Ref.get(execution)

        if (opened === undefined || Cause.hasInterruptsOnly(cause)) return
        const failure = (yield* limitOf(session, messageOf(Cause.squash(cause))))?.failure
        yield* sessionStore.closeExecution(session.id, opened, failure === undefined ? "not_started" : "failed", {
          failure,
        })
        yield* inboxStore.dropUnsent(session.id, failure?.message ?? "the session did not start")
      })

    const starting = <A, E, R>(start: Effect.Effect<A, E, R>) => start.pipe(Effect.onError((cause) => abandoned(cause)))

    return { launch, conversation, beforeStart, starting, deliver }
  }, provided)

  const projectName = (root: string) =>
    repositoryDirectoryName(root).pipe(
      Effect.catch(() => Effect.flatMap(Path.Path, (p) => Effect.succeed(p.basename(root)))),
    )

  const liveCount = (projectId: string) =>
    sessionStore.listSessions({ projectId }).pipe(Effect.map((rows) => rows.filter((row) => !archived(row)).length))

  const show = Effect.fn("Launcher.show")(
    function* (h: Runtime, session: SessionRow, terminal: Terminal, root: string) {
      if (h.present === undefined) return
      yield* h.present(terminal, {
        agent: session.agent,
        harness: harnessIdOf(session),
        title: session.title,
        definition: session.agent,
        session: session.id,
        project: yield* projectName(root),
        live: String(yield* liveCount(session.projectId)),
      })
    },
    (effect) => Effect.ignore(effect),
    provided,
  )

  const undoOnFailure = <A, E, R, R2>(
    acquire: Effect.Effect<A, E, R>,
    undo: (a: A) => Effect.Effect<unknown, unknown, R2>,
  ) =>
    Effect.acquireRelease(acquire, (a, exit) =>
      Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause) ? undo(a).pipe(Effect.ignore) : Effect.void,
    )

  const nearCreator = (session: SessionRow, kind: string) =>
    Effect.gen(function* () {
      const creator = yield* sessionStore.creatorOf(session.id)

      const parent =
        creator !== undefined && "local" in creator ? yield* sessionStore.getSession(creator.local) : undefined

      const terminal = parent === undefined ? null : terminalOf(parent)

      return parent !== undefined && runtimeOf(parent) === kind && exitedAt(parent) === null && terminal !== null
        ? terminal.target
        : undefined
    })

  const terminalLocked =
    (session: SessionRow) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) => {
      const recorded = terminalOf(session)

      return recorded === null ? effect : locks.withLock(terminalLock(recorded.runtime, recorded.target))(effect)
    }

  const closeGone = (h: Runtime, terminal: Terminal) =>
    h.close(terminal).pipe(
      Effect.catchIf(
        (e) => e.code === "not_found",
        () => Effect.void,
      ),
    )

  const openTerminal = Effect.fn("Launcher.openTerminal")(function* (
    h: Runtime,
    target: string | undefined,
    session: SessionRow,
    input: {
      readonly directory: string
      readonly cwd: string
      readonly launch: (process: number | undefined) => Launch
      readonly near?: Terminal | undefined
      readonly split?: boolean | undefined
      readonly beforeStart?: Effect.Effect<void>
      readonly candidate?: number
    },
  ) {
    const remote = yield* sessionStore.startedByRemote(session.id)
    const creator = yield* nearCreator(session, h.id)

    const near =
      input.near !== undefined
        ? input.near
        : (creator ??
          (!remote && (target === undefined || target === "")
            ? yield* sessionStore.lastProjectTerminal(session.projectId, h.id)
            : undefined))

    if (input.beforeStart !== undefined) yield* input.beforeStart
    const started = input.candidate ?? (yield* sessionStore.currentProcessId(session.id))
    const launch = input.launch(started)

    const opening = h.open({
      projectId: session.projectId,
      directory: input.directory,
      cwd: input.cwd,
      launch,
      label: Text.cut(session.title, 60, ""),
      ...(creator !== undefined && { parent: creator }),
      ...(near !== undefined && { near }),
      ...(input.split === true && { split: true }),
      ...(remote && { remote: true }),
      ...(target !== undefined && { target }),
    })

    return yield* Effect.tap(opening, (terminal) => sessionStore.placeProcess(session.id, terminal, input.candidate))
  }, provided)

  const typedByPerson = (sessionId: string, process: number, after = 0): Effect.Effect<boolean> =>
    bus.logPage(sessionId, after, LOG_PAGE).pipe(
      Effect.flatMap(({ events, more }) => {
        const typed = events.some(
          (event) =>
            (event.type === "process.started" || event.type === "process.updated") &&
            event.data.processId === process &&
            event.data.terminal !== undefined &&
            event.data.pid !== undefined,
        )

        return typed || !more
          ? Effect.succeed(typed)
          : typedByPerson(sessionId, process, events[events.length - 1]!.durable.seq)
      }),
    )

  const endTerminal = Effect.fn("Launcher.endTerminal")(function* (
    h: Runtime,
    sessionId: string,
    terminal: Terminal,
    close: Effect.Effect<void, RuntimeError> = h.close(terminal),
  ) {
    const there = yield* sessionStore.terminalProcess(sessionId, h.id, terminal)

    if (there === undefined || !(yield* typedByPerson(sessionId, there.id))) {
      yield* close

      return "closed" as const
    }

    if (there.endedAt !== null) {
      if (h.leave !== undefined) yield* h.leave(terminal, sessionId)

      return "left" as const
    }

    const stopped = yield* stopAgent(h, terminal, {
      pid: there.pid ?? undefined,
      detach: Effect.succeed(true),
      reattach: Effect.void,
    }).pipe(Effect.provideService(Bus.Service, bus), Effect.provideService(Processes.Service, processes))

    if (stopped.result !== "stopped")
      return yield* new SessionBusy({
        sessionId,
        message: `${sessionId} was not stopped: ${
          stopped.result === "unsupported"
            ? stopped.reason
            : `its harness did not exit within ${Duration.format(HARNESS_EXIT_WAIT)}; it still runs`
        }`,
      })

    return "left" as const
  })

  const splitRow = (splitFrom: SessionId) =>
    Effect.gen(function* () {
      const beside = yield* sessionStore.getSession(splitFrom)

      if (beside === undefined)
        return yield* new SessionNotFound({
          sessionId: splitFrom,
          message: `--split ${splitFrom}: no session ${splitFrom}`,
        })

      if (terminalOf(beside) === null)
        return yield* new SessionNotFound({
          sessionId: splitFrom,
          message: `--split ${splitFrom}: it has no terminal in the runtime to open beside`,
        })

      return beside
    })

  const storedDirectory = (projectId: string) =>
    projectStore.projectDirectory(projectId).pipe(Effect.map((directory) => directory || undefined))

  const recount = Effect.fn("Launcher.recount")(function* (kind: string, projectId: string) {
    const h = runtimes.find(kind)

    if (h === undefined) return

    const rows = (yield* sessionStore.listSessions({ projectId })).filter(
      (row) => runtimeOf(row) === kind && !archived(row),
    )

    const stored = yield* storedDirectory(projectId)

    for (const session of rows) {
      const terminal = terminalOf(session)

      if (terminal === null) continue
      yield* show(h, session, terminal.target, stored ?? (yield* projectRoot(yield* worktreeOf(session))).root)
    }
  }, provided)

  const locate = Effect.fn("Launcher.locate")(function* (session: SessionRow) {
    const cwd = yield* worktreeOf(session)
    const stored = yield* storedDirectory(session.projectId)

    if (yield* listProjectRepositories(cwd)) return { root: stored ?? (yield* projectRoot(cwd)).root, cwd }

    return { root: stored ?? (yield* mainCheckout(cwd)), cwd }
  }, provided)

  const start = Effect.fn("Launcher.start")(
    function* (h: Runtime, session: SessionRow, first: FirstInput, now: StartNow = {}) {
      const { root, cwd } = yield* locate(session)
      const beside = now.splitFrom === undefined ? undefined : yield* splitRow(now.splitFrom)
      const near = beside === undefined ? undefined : terminalOf(beside)?.target
      yield* fs.makeDirectory(layout.artifacts(session.projectId), { recursive: true })
      const plan = yield* launching(session, first, now.env)

      const terminal = yield* plan.starting(
        undoOnFailure(
          openTerminal(h, now.target, session, {
            directory: root,
            cwd,
            launch: plan.launch,
            beforeStart: plan.beforeStart,
            ...(near !== undefined && { near }),
            ...(beside !== undefined && { split: true }),
          }),
          (terminal) => closeGone(h, terminal).pipe(Effect.ignore),
        ).pipe(Effect.tap((terminal) => show(h, session, terminal, root))),
      )

      const pickup = yield* plan.deliver(h, session, terminal)

      if (Predicate.isTagged(pickup, "NotStarted")) yield* notice(session, pickup.message)

      return pickup
    },
    Effect.scoped,
    provided,
  )

  const candidate = Effect.fn("Launcher.candidate")(
    function* (h: Runtime, session: SessionRow, process: number, near: Terminal | undefined) {
      const { root, cwd } = yield* locate(session)
      const plan = yield* launching(session)

      const terminal = yield* openTerminal(h, undefined, session, {
        directory: root,
        cwd,
        launch: plan.launch,
        candidate: process,
        ...(near !== undefined && { near }),
      })

      yield* show(h, session, terminal, root)

      return terminal
    },
    Effect.scoped,
    provided,
  )

  const republish = Effect.fn("Launcher.republish")(function* () {
    const rows = (yield* sessionStore.listSessions()).filter((row) => !archived(row) && terminalOf(row) !== null)

    const labelled = yield* Effect.forEach(rows, (session) =>
      Effect.gen(function* () {
        const terminal = terminalOf(session)

        if (terminal === null) return 0
        const h = runtimes.find(terminal.runtime)

        if (h === undefined) return 0
        const stored = yield* storedDirectory(session.projectId)
        const root = stored ?? (yield* projectRoot(yield* worktreeOf(session))).root
        yield* show(h, session, terminal.target, root)

        return 1
      }).pipe(Effect.orElseSucceed(() => 0)),
    )

    return labelled.reduce((sum, n) => sum + n, 0)
  }, provided)

  const inherited = (sessionId: string, process: number) => inheritedProcesses.has(processKey(sessionId, process))

  return {
    notice,
    closeWithNotice,
    inherited,
    worktreeOf,
    systemPromptOf,
    launching,
    taskInput,
    limitOf,
    start,
    candidate,
    republish,
    recount,
    openTerminal,
    endTerminal,
    terminalLocked,
    show,
    locate,
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Launcher") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Bus.node,
    Secret.node,
    Agents.node,
    ProjectStore.node,
    SessionStore.node,
    InboxStore.node,
    Executions.node,
    Typed.node,
    Git.node,
    WorktreeLocation.node,
    Harness.node,
    Harnesses.node,
    Inbox.node,
    Processes.node,
    Runtimes.node,
    SessionLocks.node,
    Subscriptions.node,
    IssueStore.node,
    Identity.node,
    PlatformNode.childProcessSpawner,
    PlatformNode.fileSystem,
    PlatformNode.layout,
    PlatformNode.path,
    PlatformNode.secureRandom,
  ],
})
