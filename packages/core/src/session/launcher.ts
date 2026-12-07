import { Harness as PluginHarness } from "@vibest/plugin/effect"
import { messageOf } from "@vibest/schema/error"
import { randomId } from "@vibest/schema/id"
import { Layout, VibestCommand } from "@vibest/schema/layout"
import { LaunchFailed, NoSuchSession } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Clock, Context, Effect, Exit, FileSystem, Layer, Path, Ref } from "effect"
import { ChildProcessSpawner } from "effect/process"

import { definitionIn, withExecution, withProcess, type Launch } from "../agent/launch.ts"
import { Agents } from "../agent/registry.ts"
import { AttentionStore } from "../attention/store.ts"
import {
  type SessionRow,
  harnessIdOf,
  runtimeOf,
  terminalOf,
  exitedAt,
  archived,
  isRoot,
  limitFailure,
  type ExecutionFailure,
  type LimitAbout,
} from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { cliEnv, Harness } from "../harness.ts"
import { Harnesses } from "../harness/registry.ts"
import { limitSeen, Subscriptions } from "../harness/subscriptions.ts"
import { Inbox } from "../inbox.ts"
import { InboxStore } from "../inbox/store.ts"
import { IssueStore } from "../issue/store.ts"
import { listProjectRepositories, projectRoot } from "../project/create.ts"
import { memoryFolderConflict } from "../project/memory-folder.ts"
import { ProjectStore } from "../project/store.ts"
import { Runtimes, type Runtime, type RuntimeError, type Terminal } from "../runtime/registry.ts"
import { Secret } from "../secret/secret.ts"
import { KEY_ENV } from "../secret/store.ts"
import { mainCheckout, repositoryDirectoryName } from "../worktree.ts"
import { Git } from "../worktree/git.ts"
import { Executions, notStartedMessage, Pickup } from "./executions.ts"
import { SessionLocks, terminalLock } from "./locks.ts"
import { isUsageLimitError } from "./replies.ts"
import { processKey, SessionStore } from "./store.ts"
import {
  boardOf,
  configuredMcpServers,
  projectText,
  promptRevision,
  type SystemPromptInput,
  systemPrompt,
  withTask,
  writeSystemPrompt,
} from "./system-prompt.ts"

export * as Launcher from "./launcher.ts"

export const runtimeEnv = (runtime: string, target?: Terminal) =>
  JSON.stringify({ runtime, ...(target !== undefined && { target }) })

export interface FirstInput {
  readonly text: string
  readonly onHandover: Effect.Effect<void>
}

export type StartNow = {
  readonly splitFrom?: string | undefined
  readonly env?: Readonly<Record<string, string>> | undefined
  readonly target?: string | undefined
}

export const make = Effect.gen(function* () {
  const projectStore = yield* ProjectStore.Service
  const sessionStore = yield* SessionStore.Service
  const inboxStore = yield* InboxStore.Service
  const inheritedProcesses = yield* sessionStore.unendedProcesses
  const subscriptions = yield* Subscriptions.Service
  const runtimes = yield* Runtimes.Service
  const harness = yield* Harness.Service
  const harnesses = yield* Harnesses.Service
  const agents = yield* Agents.Service
  const inbox = yield* Inbox.Service
  const layout = yield* Layout
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const git = yield* Git.Service
  const vibest = yield* VibestCommand
  const { openFirst, launched } = yield* Executions.Service
  const locks = yield* SessionLocks.Service
  const issueStore = yield* IssueStore.Service
  const secrets = yield* Secret.Service
  const attentionStore = yield* AttentionStore.Service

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
    inbox.enqueue({ sessionId: session.id, message }),
  )

  const worktreeOf = Effect.fn("Launcher.worktreeOf")((session: SessionRow) =>
    sessionStore.sessionDirectory(session.id).pipe(
      Effect.flatMap((directory) =>
        directory
          ? Effect.succeed(directory)
          : Effect.fail(
              new NoSuchSession({
                id: session.id,
                message: `${session.id} records no directory; nothing was deleted`,
              }),
            ),
      ),
    ),
  )

  const vibestEnv = (session: SessionRow, issueId: string | undefined) => ({
    ...(issueId !== undefined && { VIBEST_ISSUE_ID: issueId }),
    VIBEST_SESSION_ID: session.id,
    VIBEST_PROJECT_ID: session.projectId,
    VIBEST_PROJECT_DIR: layout.project(session.projectId),
    VIBEST_SCRATCHPAD_DIR: layout.scratchpadDir(session.projectId),
    VIBEST_HARNESS: harnessIdOf(session),
    VIBEST_RUNTIME: runtimeEnv(runtimeOf(session)),
    VIBEST_HOME: layout.home,
    [KEY_ENV]: "",
  })

  const boardFor = Effect.fn("Launcher.boardFor")(function* (session: SessionRow) {
    const issues = yield* issueStore.list(session.projectId)
    const attention = yield* attentionStore.list(session.projectId, false)

    return boardOf(session.id, issues, attention.length)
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
      !directory.startsWith(`${layout.worktrees}/`)

    const creatorLinked =
      creator !== undefined && (yield* inboxStore.maySend(session.id, creator.id, creator.remote ?? ""))

    const definition = yield* definitionIn(agents, session.agent)

    return {
      system: definition.system,
      id: session.id,
      checkout,
      earlier: yield* sessionStore.earlierInDirectory(session.id),
      creator: creator === undefined ? undefined : { id: creator.id, label: creator.label, linked: creatorLinked },
      linkedTo: yield* sessionStore.linkedTargets(session.id, creator?.id),
      projectDir: layout.project(session.projectId),
      scratchpadDir: layout.scratchpadDir(session.projectId),
      agents: agents.all,
      mcpServers: yield* configuredMcpServers(
        layout.home,
        directory || projectDirectory || undefined,
        definition.mcpServers,
      ),
      board: yield* boardFor(session),
      ...(yield* projectText(layout.project(session.projectId))),
    } satisfies SystemPromptInput
  }, provided)

  const systemPromptOf = (session: SessionRow) =>
    Effect.map(promptInputOf(session), (input) => secrets.redact(systemPrompt(input)))

  const revisionFile = (promptFile: string) => path.join(path.dirname(promptFile), "system-prompt.revision")

  const promptChanged = Effect.fn("Launcher.promptChanged")(function* (promptFile: string, revision: string) {
    const file = revisionFile(promptFile)
    const previous = yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => undefined))
    yield* fs.writeFileString(file, revision).pipe(Effect.ignore)

    return previous !== revision
  })

  const promptChangedNotice = (promptFile: string) =>
    `Your system prompt changed since this conversation began (for example after vibest update). Read ${promptFile} before you continue: it holds your current instructions and session facts.`

  const launchOf = Effect.fn("Launcher.launchOf")(function* (
    session: SessionRow,
    first?: string,
    caller?: Readonly<Record<string, string>>,
  ) {
    const input = yield* promptInputOf(session)
    const system = secrets.redact(systemPrompt(input))
    const adapter = yield* harnesses.get(harnessIdOf(session))
    const pluginDir = yield* harness.plugin(adapter.id)
    const known = session.process?.harnessSessionId ?? null
    const resumeThis = known !== null && (yield* sessionStore.canResumeConversation(session.id, known))
    const relaunched = adapter.ownSessionId && (session.process?.placedAt ?? null) !== null
    const id = resumeThis || !relaunched ? known : randomId()
    const env = { ...vibestEnv(session, input.board.own[0]?.id), ...(yield* cliEnv(vibest, adapter.id)) }

    const worktree = yield* worktreeOf(session).pipe(
      Effect.catchTag("NoSuchSession", (error) =>
        projectStore
          .projectDirectory(session.projectId)
          .pipe(Effect.flatMap((dir) => (dir ? Effect.succeed(dir) : Effect.fail(error)))),
      ),
    )

    const scratchpadDir = layout.scratchpadDir(session.projectId)
    yield* fs.makeDirectory(layout.scratchRoot, { recursive: true, mode: 0o700 }).pipe(Effect.ignore)
    yield* fs.makeDirectory(scratchpadDir, { recursive: true, mode: 0o700 }).pipe(Effect.ignore)
    const systemPromptFile = yield* writeSystemPrompt(session.id, system)

    if ((yield* promptChanged(systemPromptFile, promptRevision(input))) && resumeThis && adapter.systemPromptInPrompt)
      yield* inboxStore.insertNoticeTo(session.id, promptChangedNotice(systemPromptFile))

    const launchInput = {
      worktree,
      projectDir: layout.project(session.projectId),
      scratchpadDir,
      systemPromptFile,
      provider: session.process?.provider ?? null,
      model: session.process?.model ?? null,
      sessionId: id,
      resume: resumeThis,
      pluginDir,
      vibest,
      env,
    }

    const launch = {
      harness: adapter.id,
      argv: PluginHarness.harnessArgv(adapter, launchInput, first),
      ...(first !== undefined && { prompt: first }),
      system,
      env: PluginHarness.harnessEnv(adapter, launchInput, caller),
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
    let openedId: number | undefined
    const launch = (process: number | undefined) => withExecution(withProcess(base, process), openedId)

    const beforeStart =
      first === undefined
        ? Effect.void
        : Effect.flatMap(openFirst(session.id, first.onHandover), (opened) =>
            Effect.sync(() => {
              openedId = opened
            }).pipe(Effect.andThen(Ref.set(execution, opened))),
          )

    const deliver = (h: Runtime, row: SessionRow, terminal: Terminal) =>
      Effect.flatMap(Ref.get(execution), (opened) =>
        opened === undefined ? Effect.succeed(Pickup.Taken()) : launched(h, row, terminal, opened),
      )

    const abandoned = (cause: Cause.Cause<unknown>): Effect.Effect<void> =>
      Effect.gen(function* () {
        const opened = yield* Ref.get(execution)

        if (opened === undefined) return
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
        title: session.name,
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
  ) => Effect.acquireRelease(acquire, (a, exit) => (Exit.isFailure(exit) ? undo(a).pipe(Effect.ignore) : Effect.void))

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

  const ownTerminal = Effect.fn("Launcher.ownTerminal")(function* (session: SessionRow) {
    const recorded = yield* sessionStore.lastTerminal(session.id)

    if (recorded === undefined) return undefined

    return (yield* sessionStore.lastSessionAt(recorded.runtime, recorded.target)) === session.id
      ? recorded.target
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

  const ownTerminalLocked =
    (h: Runtime, terminal: Terminal) =>
    <A, E, R>(session: SessionRow, owned: Effect.Effect<A, E, R>, other: Effect.Effect<A, E, R>) =>
      locks.withLock(terminalLock(h.id, terminal))(
        Effect.flatMap(sessionStore.lastSessionAt(h.id, terminal), (last) => (last === session.id ? owned : other)),
      )

  const closeOwn = (h: Runtime, session: SessionRow, terminal: Terminal) =>
    ownTerminalLocked(h, terminal)(session, closeGone(h, terminal), Effect.void)

  const placing = Effect.fnUntraced(function* (
    h: Runtime,
    session: SessionRow,
    reuse: boolean,
    launch: Launch,
    opening: Effect.Effect<Terminal, RuntimeError>,
    candidate: number | undefined,
  ) {
    const place = (terminal: Terminal) =>
      Effect.as(sessionStore.placeProcess(session.id, terminal, candidate), terminal)

    const fresh = Effect.flatMap(opening, place)
    const left = reuse ? yield* sessionStore.lastTerminal(session.id) : undefined

    if (left === undefined || left.runtime !== h.id) return yield* fresh
    const target = left.target

    const inPlace =
      h.run === undefined
        ? Effect.andThen(closeGone(h, target), fresh)
        : h.run(target, launch).pipe(
            Effect.andThen(place(target)),
            Effect.catchIf(
              (e) => e.code === "not_found",
              () => fresh,
            ),
          )

    return yield* ownTerminalLocked(h, target)(session, inPlace, fresh)
  })

  const openTerminal = Effect.fn("Launcher.openTerminal")(function* (
    h: Runtime,
    target: string | undefined,
    session: SessionRow,
    input: {
      readonly project: string
      readonly cwd: string
      readonly launch: (process: number | undefined) => Launch
      readonly near?: Terminal | undefined
      readonly split?: boolean | undefined
      readonly beforeStart?: Effect.Effect<void>
      readonly reuse?: boolean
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
      project: input.project,
      cwd: input.cwd,
      launch,
      label: session.name.slice(0, 60),
      ...(creator !== undefined && { parent: creator }),
      ...(near !== undefined && { near }),
      ...(input.split === true && { split: true }),
      ...(remote && { remote: true }),
      ...(target !== undefined && { target }),
    })

    return yield* placing(h, session, input.reuse === true, launch, opening, input.candidate)
  }, provided)

  const splitRow = (splitFrom: string) =>
    Effect.gen(function* () {
      const beside = yield* sessionStore.getSession(splitFrom)

      if (beside === undefined)
        return yield* new NoSuchSession({ id: splitFrom, message: `--split ${splitFrom}: no session ${splitFrom}` })

      if (terminalOf(beside) === null)
        return yield* new NoSuchSession({
          id: splitFrom,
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
      const conflict = yield* memoryFolderConflict(fs, layout.project(session.projectId))

      if (conflict !== undefined) return yield* new LaunchFailed({ message: conflict })

      const { root, cwd } = yield* locate(session)
      const beside = now.splitFrom === undefined ? undefined : yield* splitRow(now.splitFrom)
      const near = beside === undefined ? undefined : terminalOf(beside)?.target
      yield* fs.makeDirectory(layout.artifacts(session.projectId), { recursive: true })
      const plan = yield* launching(session, first, now.env)

      const terminal = yield* plan.starting(
        undoOnFailure(
          openTerminal(h, now.target, session, {
            project: root,
            cwd,
            launch: plan.launch,
            beforeStart: plan.beforeStart,
            ...(near !== undefined && { near }),
            ...(beside !== undefined && { split: true }),
            reuse: true,
          }),
          (terminal) => (isRoot(session) ? Effect.void : closeOwn(h, session, terminal).pipe(Effect.ignore)),
        ).pipe(Effect.tap((terminal) => show(h, session, terminal, root))),
      )

      return notStartedMessage(yield* plan.deliver(h, session, terminal))
    },
    Effect.scoped,
    provided,
  )

  const candidate = Effect.fn("Launcher.candidate")(
    function* (h: Runtime, session: SessionRow, process: number, near: Terminal | undefined) {
      const { root, cwd } = yield* locate(session)
      const plan = yield* launching(session)

      const terminal = yield* openTerminal(h, undefined, session, {
        project: root,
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
    ownTerminal,
    terminalLocked,
    show,
    locate,
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/Launcher") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Secret.node,
    Agents.node,
    AttentionStore.node,
    ProjectStore.node,
    SessionStore.node,
    InboxStore.node,
    Executions.node,
    Git.node,
    Harness.node,
    Harnesses.node,
    Inbox.node,
    Runtimes.node,
    SessionLocks.node,
    Subscriptions.node,
    IssueStore.node,
    PlatformNode.childProcessSpawner,
    PlatformNode.fileSystem,
    PlatformNode.layout,
    PlatformNode.path,
  ],
})
