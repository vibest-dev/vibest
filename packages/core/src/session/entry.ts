import type { Entry } from "@vibest/schema/entry"
import { entryLabel } from "@vibest/schema/id"
import { Layout, VibestCommand } from "@vibest/schema/layout"
import type { Project } from "@vibest/schema/project"
import {
  addPluginHint,
  describeRun,
  routedBy,
  SessionLaunchFailed,
  NoRuntime,
  SessionNotFound,
  HarnessUnavailable,
  type Session,
} from "@vibest/schema/session"
import { canonicalTarget, type TerminalTarget } from "@vibest/schema/terminal"
import { KeyedMutex } from "@vibest/util/keyed-mutex"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Duration, Effect, Exit, FileSystem, Layer, Option, Path, Schema } from "effect"

import * as Launch from "../agent/launch.ts"
import { Agents, agentNotFound } from "../agent/registry.ts"
import { Bus } from "../bus.ts"
import { archived, executionStateOf, harnessIdOf, pidOf, placedTerminal, type SessionRow } from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { Harness, harnessList, startable } from "../harness.ts"
import { Harnesses } from "../harness/registry.ts"
import { Identity } from "../identity.ts"
import { terminalPresence } from "../inbox.ts"
import type { Said } from "../inbox/sql.ts"
import { Plugins } from "../plugin.ts"
import type { HarnessDefinition } from "../plugin/domains.ts"
import { ProjectStore } from "../project/store.ts"
import { Processes } from "../runtime/processes.ts"
import { formatTerminal, type Runtime, Runtimes, type Terminal } from "../runtime/registry.ts"
import { type Attachment, Attachments, withFiles } from "./attachments.ts"
import { HANDOFF_ARGUMENT_LIMIT } from "./handoff-input.ts"
import { Launcher, runtimeEnv } from "./launcher.ts"
import { SessionLocks, terminalLock } from "./locks.ts"
import { defaultSessionName } from "./name.ts"
import { stopAgent } from "./release.ts"
import { SessionStore } from "./store.ts"
import { ROOT_FIRST_INPUT } from "./system-prompt.ts"

export * as SessionLaunch from "./entry.ts"

export const PRESENT_TIMEOUT = Duration.seconds(5)

const present = (
  rt: Pick<Runtime, "present">,
  terminal: Parameters<NonNullable<Runtime["present"]>>[0],
  info: Readonly<Record<string, string>>,
) =>
  rt.present === undefined
    ? Effect.void
    : rt.present(terminal, info).pipe(Effect.timeout(PRESENT_TIMEOUT), Effect.ignore)

const routingSummaryOf = (decision: Omit<Parameters<typeof describeRun>[0], "harness">, harness: string) =>
  routedBy(decision.decisions).length === 0
    ? undefined
    : describeRun({ harness, provider: decision.provider, model: decision.model, decisions: decision.decisions })

export class SessionRunning extends Schema.TaggedError<SessionRunning>()("SessionRunning", {
  sessionId: Schema.String,
  harness: Schema.String,
  location: Schema.String,
}) {}

const locationOf = (runtime: Pick<Runtime, "id" | "name" | "format">, target: TerminalTarget) => {
  const name = runtime.name ?? runtime.id

  return `${name} ${formatTerminal(runtime, target)}`
}

export const sameTerminal = (current: SessionRow | undefined, runtime: string, target: TerminalTarget) => {
  const place = current === undefined ? undefined : placedTerminal(current)

  return place !== undefined && place.runtime === runtime && canonicalTarget(place.target) === canonicalTarget(target)
}

const firstTexts = (
  existing: SessionRow | undefined,
  decided: Said,
  message: Said | undefined,
  systemPromptInPrompt: boolean,
) => {
  const bootstrap = systemPromptInPrompt ? ROOT_FIRST_INPUT : undefined

  return existing === undefined
    ? { firstInput: decided === "" ? bootstrap : decided }
    : { firstInput: bootstrap, message }
}

const titleOf = (given: string | undefined, task = "", directory: string) =>
  given || (task.trim() === "" ? entryLabel(directory) : defaultSessionName(task))

const firstStart = new SessionLaunchFailed({
  message:
    "no harness was chosen: pass --harness, for example `vibest --harness claude`, or save a default with `vibest config set defaultVibestHarness <harness>`",
})

const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const self = yield* Identity.Service
  const projectStore = yield* ProjectStore.Service
  const bus = yield* Bus.Service
  const runtimes = yield* Runtimes.Service
  const plugins = yield* Plugins.Service
  const agents = yield* Agents.Service
  const harness = yield* Harness.Service
  const harnesses = yield* Harnesses.Service
  const processes = yield* Processes.Service
  const layout = yield* Layout
  const vibestCommand = yield* VibestCommand
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const projectLocked = yield* KeyedMutex.make<Project.Id>()
  const locks = yield* SessionLocks.Service
  const launcher = yield* Launcher.Service
  const attachments = yield* Attachments.Service

  const sessionCwd = (
    existing: SessionRow | undefined,
    { root, newSessionDirectory = root }: { readonly root: string; readonly newSessionDirectory?: string | undefined },
  ) =>
    existing === undefined
      ? Effect.succeed(newSessionDirectory)
      : sessionStore.sessionDirectory(existing.id).pipe(Effect.map((dir) => (dir && dir !== "" ? dir : root)))

  const withHarness = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(Harness.Service, harness),
      Effect.provideService(Harnesses.Service, harnesses),
      Effect.provideService(Layout, layout),
      Effect.provideService(VibestCommand, vibestCommand),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    )

  const harnessIds = () => harnesses.all.map((definition) => definition.id)

  const notInProject = (sessionId: string) =>
    new SessionNotFound({
      sessionId,
      message: `no session ${sessionId} in this project; vibest ls --stopped lists its sessions`,
      action: "",
    })

  const resumable = (projectId: Project.Id, sessionId: string) =>
    Effect.gen(function* () {
      const id = yield* sessionStore.resolveSession(sessionId).pipe(
        Effect.catchTags({
          AmbiguousSession: (e) =>
            Effect.fail(
              new SessionNotFound({
                sessionId,
                message: `${sessionId} matches more than one session (${e.matches.join(", ")}); give more of its id`,
                action: "",
              }),
            ),
          SessionNotFound: () => Effect.fail(notInProject(sessionId)),
        }),
      )

      const row = yield* sessionStore.getSession(id)

      if (row === undefined) return yield* notInProject(sessionId)

      if (row.projectId !== projectId) {
        const elsewhere = yield* projectStore.projectDirectory(row.projectId)

        return yield* new SessionNotFound({
          sessionId: id,
          message: `${id} belongs to the project in ${elsewhere ?? row.projectId}; run vibest --resume ${id} there`,
          action: "",
        })
      }

      if (archived(row)) return yield* new SessionNotFound({ sessionId: id, message: `${id} was archived`, action: "" })

      return row
    })

  const targetSession = (projectId: Project.Id, sessionId: string | undefined, harnessSession: Entry.HarnessSession) =>
    Effect.gen(function* () {
      if (sessionId !== undefined) return yield* resumable(projectId, sessionId)

      if (harnessSession === "new") return undefined
      const last = yield* sessionStore.lastOpenedRoot(projectId)

      if (last === undefined)
        return yield* new SessionNotFound({
          sessionId: "",
          message: "No conversation to continue in this project",
          action: "Run vibest to start one.",
        })

      return last
    })

  const rootAgent = (current: { readonly agent: string } | undefined, requested: string | undefined) => {
    if (current !== undefined && requested !== undefined && requested !== current.agent)
      return Effect.fail(
        new SessionLaunchFailed({
          message: `this session runs as ${current.agent}; run vibest --agent ${requested} to start a new session as ${requested}`,
        }),
      )
    const id = current === undefined ? requested : current.agent

    return id === undefined || agents.find(id) !== undefined
      ? Effect.succeed(id)
      : Effect.fail(agentNotFound(id, agents))
  }

  const decide = (input: {
    readonly root: string
    readonly agent: string | undefined
    readonly current: SessionRow | undefined
    readonly harness: string | undefined
    readonly provider: string | undefined
    readonly model: string | undefined
    readonly runtime: string | undefined
    readonly prompt: string | undefined
    readonly files: ReadonlyArray<string>
  }) =>
    Effect.gen(function* () {
      const { root: directory, prompt = "", files } = input
      const facts = { directory, parentSessionId: undefined, prompt, files }
      const agent = input.agent ?? (yield* plugins.agent(facts, true))

      const stored = input.current?.process

      const decision = yield* plugins.start(
        {
          ...facts,
          agent,
          harness: input.harness,
          provider: input.provider,
          model: input.model,
          harnesses: yield* withHarness(harnessList),
          environmentId: self.id,
          runtime: input.runtime,
          parentRuntime: input.current === undefined ? undefined : placedTerminal(input.current)?.runtime,
        },
        stored
          ? {
              type: "stored",
              stored: {
                harness: stored.harness,
                provider: stored.provider ?? undefined,
                model: stored.model ?? undefined,
              },
            }
          : { type: "new", entry: true },
      )

      if (decision.harness !== undefined && harnesses.find(decision.harness) !== undefined)
        yield* withHarness(startable(decision.harness, decision.provider ?? null))

      return { ...decision, agent }
    })

  const runningOf = (session: SessionRow | undefined, terminal: TerminalTarget | undefined) =>
    Effect.gen(function* () {
      const place = session === undefined ? undefined : placedTerminal(session)

      if (
        session === undefined ||
        place === undefined ||
        (terminal !== undefined && canonicalTarget(place.target) === canonicalTarget(terminal))
      )
        return null
      const found = runtimes.find(place.runtime)

      if (found === undefined) return null
      const presence = yield* terminalPresence(found, place.target).pipe(Effect.option)

      if (Option.isNone(presence) || (presence.value !== "idle" && presence.value !== "busy")) return null

      return {
        sessionId: session.id,
        harness: harnessIdOf(session),
        location: locationOf(found, place.target),
        runtime: place.runtime,
        terminal: place.target,
      }
    })

  const running = Effect.fn("SessionLaunch.running")(function* (
    projectId: Project.Id,
    terminal: TerminalTarget | undefined,
    sessionId: string | undefined,
    harnessSession: Entry.HarnessSession,
  ) {
    const target = yield* targetSession(projectId, sessionId, harnessSession)

    return yield* runningOf(target, terminal)
  })

  const onlyRuntime = Effect.map(runtimes.all, (all) => (all.length === 1 ? all[0]?.id : undefined))

  const stopSession = (session: SessionRow, runtime: string, target: TerminalTarget) =>
    Effect.gen(function* () {
      const place = placedTerminal(session)

      if (place === undefined || !sameTerminal(session, runtime, target)) return { result: "moved" as const }

      const h = yield* runtimes.route(runtime)

      return yield* stopAgent(h, place.target, {
        pid: pidOf(session),
        detach: sessionStore.detachSession(session.id, runtime, place.target),
        reattach: sessionStore.reattachSession(session.id),
      }).pipe(Effect.provideService(Bus.Service, bus), Effect.provideService(Processes.Service, processes))
    })

  const givenUpOnlyBeforeTheStop =
    (move: boolean) =>
    <A, E, R>(start: Effect.Effect<A, E, R>) =>
      move ? Effect.uninterruptible(start) : start

  const ensureNotRunning = (existing: SessionRow | undefined, terminal: TerminalTarget | undefined, move: boolean) =>
    Effect.gen(function* () {
      if (existing === undefined) return
      const live = yield* Effect.interruptible(runningOf(existing, terminal))

      if (live === null) return

      if (!move)
        return yield* new SessionRunning({
          sessionId: live.sessionId,
          harness: live.harness,
          location: live.location,
        })
      const stopped = yield* stopSession(existing, live.runtime, live.terminal)

      if (stopped.result === "moved")
        return yield* new SessionLaunchFailed({
          message: "not starting: the session moved meanwhile; run vibest again",
        })

      if (stopped.result === "unsupported")
        return yield* new SessionLaunchFailed({
          message: `not starting: the session (${live.harness}) runs in ${live.location} and cannot be moved from here: ${stopped.reason}. Exit it there first`,
        })

      if (stopped.result === "running")
        return yield* new SessionLaunchFailed({
          message: `not starting: the session (${live.harness}) runs in ${live.location} and did not exit; nothing changed. Exit it there first`,
        })
    })

  const handoffTo = (existing: SessionRow | undefined, definition: HarnessDefinition, provider: string | undefined) =>
    Effect.gen(function* () {
      if (
        existing === undefined ||
        existing.process === null ||
        harnessIdOf(existing) === definition.id ||
        executionStateOf(existing) === "none"
      )
        return undefined
      const earlier = yield* sessionStore.conversationOf(existing.id, definition.id, provider || null)

      const resumed =
        earlier !== undefined && (yield* sessionStore.canResumeConversation(existing.id, earlier.conversation))
          ? earlier
          : undefined

      const atLaunch = definition.delivery === "typed"

      const text = yield* launcher.handoffNotice(existing, {
        actor: { type: "user" },
        interrupted: existing.openExecution !== null,
        resumedAfter: resumed?.lastExecution,
        limit: atLaunch ? HANDOFF_ARGUMENT_LIMIT : undefined,
      })

      return text === undefined ? undefined : { text, resume: resumed?.conversation, atLaunch }
    })

  const launch = Effect.fn("SessionLaunch.launch")(function* (input: {
    readonly projectId: Project.Id
    readonly root: string
    readonly newSessionDirectory?: string | undefined
    readonly runtimeTarget?: string | undefined
    readonly sessionId: string | undefined
    readonly harnessSession: Entry.HarnessSession
    readonly harness: string | undefined
    readonly provider: string | undefined
    readonly model: string | undefined
    readonly focus: boolean
    readonly runtime: string | undefined
    readonly agent: string | undefined
    readonly title?: string | undefined
    readonly prompt?: string | undefined
    readonly files?: ReadonlyArray<Attachment> | undefined
  }) {
    const { projectId: id, root, runtimeTarget, files = [] } = input
    const current = yield* targetSession(id, input.sessionId, input.harnessSession)
    const chosenAgent = yield* rootAgent(current, input.agent)

    const decision = yield* decide({
      root,
      agent: chosenAgent,
      current,
      harness: input.harness,
      provider: input.provider,
      model: input.model,
      runtime: input.runtime,
      prompt: current === undefined ? input.prompt : undefined,
      files: current === undefined ? files.map(({ name }) => name) : [],
    }).pipe(
      Effect.catchTag("HarnessUnavailable", (error) =>
        Effect.fail(new SessionLaunchFailed({ message: error.message })),
      ),
    )

    const { agent } = decision

    if (decision.runtime === undefined) {
      const loaded = (yield* runtimes.all).map((h) => h.id)

      return yield* new NoRuntime({
        message: `no terminal runtime was chosen${loaded.length === 0 ? "" : `; loaded: ${loaded.join(", ")}`}`,
      })
    }

    if (decision.harness === undefined) return yield* firstStart

    const definition = harnesses.find(decision.harness)

    if (definition === undefined)
      return yield* new SessionLaunchFailed({
        message: `unknown harness ${decision.harness}; loaded: ${harnessIds().join(", ")}; ${addPluginHint}`,
      })
    const chosen = definition.id
    const rt = yield* runtimes.route(decision.runtime)
    yield* runtimes.online(rt)
    const run = rt.run

    if (run === undefined)
      return yield* new SessionLaunchFailed({ message: "this runtime cannot type a command into the pane it opened" })
    let opened: Terminal | undefined
    let claimedId: Session.Id | undefined

    const closeLaunched = Effect.suspend(() =>
      opened === undefined
        ? Effect.void
        : rt
            .close(opened)
            .pipe(
              Effect.ignore,
              Effect.andThen(
                claimedId === undefined ? Effect.void : sessionStore.endProcess(claimedId, "launch_failed"),
              ),
            ),
    )

    const existingPrompt = current === undefined ? undefined : yield* launcher.systemPromptOf(current)

    return yield* Effect.gen(function* () {
      const command = yield* withHarness(
        Launch.sessionCommand({
          harness: chosen,
          agent,
          projectId: id,
          folder: yield* launcher.plainFolder(root),
          ...(existingPrompt !== undefined && { systemPrompt: existingPrompt }),
          provider: decision.provider ?? null,
          model: decision.model ?? null,
          session: projectLocked.withLock(id)(
            Effect.gen(function* () {
              const existing = current === undefined ? undefined : yield* resumable(id, current.id)
              yield* ensureNotRunning(existing, undefined, input.harnessSession === "move")
              const handoff = yield* handoffTo(existing, definition, decision.provider)

              const sessionId = existing === undefined ? yield* sessionStore.newSessionId : existing.id

              const openCwd = yield* sessionCwd(existing, input)
              const title = titleOf(existing?.title || input.title, input.prompt, root)
              const said = withFiles(attachments, { projectId: id, id: sessionId }, files)

              const message = input.prompt === undefined && files.length === 0 ? undefined : said(input.prompt ?? "")

              const near =
                runtimeTarget === undefined || runtimeTarget === ""
                  ? yield* sessionStore.lastProjectTerminal(id, rt.id)
                  : undefined

              const pane = yield* Launch.openInParentWorkspace(rt, runtimeTarget, {
                projectId: id,
                sessionId,
                root,
                cwd: openCwd,
                label: title,
                home: layout.home,
                focus: input.focus,
                near,
              }).pipe(
                Effect.tap((pane) =>
                  Effect.sync(() => {
                    opened = pane
                  }),
                ),
                Effect.uninterruptible,
                Effect.provideService(Harness.Service, harness),
              )

              const claimed = yield* sessionStore
                .startRoot(
                  id,
                  chosen,
                  { runtime: rt.id, target: pane },
                  {
                    provider: decision.provider,
                    model: decision.model,
                    routing: { decisions: decision.decisions, trace: decision.trace },
                    directory: openCwd,
                    agent,
                    title,
                    ...firstTexts(existing, said(decision.prompt), message, definition.systemPromptInPrompt),
                    ...(existing === undefined ? { sessionId } : { targetSessionId: existing.id }),
                    handoff,
                  },
                )
                .pipe(
                  Effect.tap((claimed) =>
                    Effect.sync(() => {
                      claimedId = claimed.sessionId
                    }),
                  ),
                  Effect.uninterruptible,
                )

              yield* present(rt, pane, { session: claimed.sessionId, projectId: id, title })

              return { ...claimed, directory: openCwd }
            }),
          ),
        }),
      ).pipe(
        Effect.catchTag("HarnessUnavailable", (error) =>
          Effect.fail(new SessionLaunchFailed({ message: error.message })),
        ),
        Effect.catchTag("LaunchDirUnsafe", (error) => Effect.fail(new SessionLaunchFailed({ message: error.message }))),
      )

      if (opened === undefined || claimedId === undefined) return yield* Effect.die("launch opened no terminal")
      const pane = opened
      const sessionId = claimedId
      yield* run(pane, command).pipe(Effect.mapError((error) => new SessionLaunchFailed({ message: error.message })))

      if (command.typed !== undefined) yield* launcher.typeFirst(rt, sessionId, pane, command.typed)

      const routingSummary = routingSummaryOf(decision, chosen)

      return {
        sessionId,
        projectId: id,
        runtime: rt.id,
        terminal: pane,
        location: locationOf(rt, pane),
        attach: rt.attach?.(runtimeTarget, pane) ?? null,
        ...(routingSummary !== undefined && { routingSummary }),
      }
    }).pipe(
      Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : closeLaunched)),
      givenUpOnlyBeforeTheStop(input.harnessSession === "move"),
    )
  })

  const claim = Effect.fn("SessionLaunch.claim")(function* (input: {
    readonly projectId: Project.Id
    readonly root: string
    readonly newSessionDirectory?: string | undefined
    readonly sessionId: string | undefined
    readonly harness: string | undefined
    readonly harnessSession: Entry.HarnessSession
    readonly terminal: TerminalTarget
    readonly runtime: string | undefined
    readonly provider: string | undefined
    readonly model: string | undefined
    readonly pid: number | undefined
    readonly agent: string | undefined
    readonly prompt?: string | undefined
  }) {
    const { projectId, root, terminal } = input
    const initial = yield* targetSession(projectId, input.sessionId, input.harnessSession)
    const chosenAgent = yield* rootAgent(initial, input.agent)

    const decision = yield* decide({
      root,
      agent: chosenAgent,
      current: initial,
      harness: input.harness,
      provider: input.provider,
      model: input.model,
      runtime: input.runtime,
      prompt: initial === undefined ? input.prompt : undefined,
      files: [],
    })

    if (decision.harness === undefined) return yield* firstStart

    const definition = harnesses.find(decision.harness)

    if (definition === undefined)
      return yield* new HarnessUnavailable({
        harness: decision.harness,
        message: `unknown harness ${decision.harness}; loaded: ${harnessIds().join(", ")}; ${addPluginHint} (routed: ${describeRun({ ...decision, harness: decision.harness })})`,
      })

    const kind = decision.runtime ?? input.runtime ?? (yield* onlyRuntime)

    if (kind === undefined) return yield* new NoRuntime({ message: "the session's runtime is not named" })
    const rt = yield* runtimes.route(kind)
    yield* runtimes.online(rt)
    const chosenHarness = definition.id
    const { agent } = decision
    const routingSummary = routingSummaryOf(decision, chosenHarness)

    return yield* projectLocked.withLock(projectId)(
      Effect.gen(function* () {
        const existing = initial === undefined ? undefined : yield* resumable(projectId, initial.id)
        yield* ensureNotRunning(existing, terminal, input.harnessSession === "move")

        const cwd = yield* sessionCwd(existing, input)
        const existingPrompt = existing === undefined ? undefined : yield* launcher.systemPromptOf(existing)
        const handoff = yield* handoffTo(existing, definition, decision.provider)
        const title = titleOf(existing?.title, input.prompt, root)

        let claimed:
          | (Effect.Success<ReturnType<typeof sessionStore.startRoot>> & { readonly runtime: string })
          | undefined

        const command = yield* withHarness(
          Launch.sessionCommand({
            harness: chosenHarness,
            agent,
            projectId,
            folder: yield* launcher.plainFolder(root),
            ...(existingPrompt !== undefined && { systemPrompt: existingPrompt }),
            provider: decision.provider ?? null,
            model: decision.model ?? null,
            session: Effect.gen(function* () {
              const saved = yield* locks.withLock(terminalLock(rt.id, terminal))(
                sessionStore.startRoot(
                  projectId,
                  chosenHarness,
                  { runtime: rt.id, target: terminal },
                  {
                    provider: decision.provider,
                    model: decision.model,
                    routing: { decisions: decision.decisions, trace: decision.trace },
                    pid: input.pid,
                    directory: cwd,
                    agent,
                    title,
                    ...firstTexts(existing, decision.prompt, input.prompt, definition.systemPromptInPrompt),
                    ...(existing !== undefined && { targetSessionId: existing.id }),
                    handoff,
                  },
                ),
              )

              claimed = { ...saved, runtime: runtimeEnv(rt.id, terminal) }

              return { ...claimed, directory: cwd }
            }),
          }),
        ).pipe(
          Effect.catchTag("LaunchDirUnsafe", (error) =>
            Effect.fail(new SessionLaunchFailed({ message: error.message })),
          ),
        )

        if (claimed === undefined) return yield* Effect.die("launch command returned without a session")

        yield* present(rt, terminal, { session: claimed.sessionId, projectId, title })

        const [file, ...args] = yield* Launch.launchLine(command).pipe(
          Effect.mapError((e) => new SessionLaunchFailed({ message: e.message })),
        )

        if (command.typed !== undefined) yield* launcher.typeFirst(rt, claimed.sessionId, terminal, command.typed)

        return {
          sessionId: claimed.sessionId,
          directory: cwd,
          harnessSessionId: claimed.harnessSessionId,
          projectId: claimed.projectId,
          runtime: claimed.runtime,
          ...(routingSummary !== undefined && { routingSummary }),
          command: { file: file!, args, env: command.env },
        }
      }).pipe(givenUpOnlyBeforeTheStop(input.harnessSession === "move")),
    )
  })

  const checkAgent = Effect.fn("SessionLaunch.checkAgent")(function* (
    projectId: Project.Id,
    sessionId: string | undefined,
    harnessSession: Entry.HarnessSession,
    agent: string | undefined,
  ) {
    const current = yield* targetSession(projectId, sessionId, harnessSession)
    yield* rootAgent(current, agent)
  })

  return { running, checkAgent, launch, claim }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/SessionLaunch") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Agents.node,
    Attachments.node,
    Bus.node,
    SessionStore.node,
    Identity.node,
    Harness.node,
    Harnesses.node,
    Launcher.node,
    ProjectStore.node,
    Plugins.node,
    Processes.node,
    Runtimes.node,
    SessionLocks.node,
    PlatformNode.fileSystem,
    PlatformNode.layout,
    PlatformNode.path,
  ],
})
