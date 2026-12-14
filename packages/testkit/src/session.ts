import { compile as compileUi } from "@vibest/a2ui/compile"
import { CodeModeRuntime } from "@vibest/codemode/service"
import { Agents } from "@vibest/core/agent/registry"
import { App } from "@vibest/core/app"
import { AttentionStore } from "@vibest/core/attention/store"
import { AttentionUi } from "@vibest/core/attention/ui"
import { Bus } from "@vibest/core/bus"
import { CodeMode } from "@vibest/core/codemode"
import { Database } from "@vibest/core/database/database"
import { PlatformNode } from "@vibest/core/effect/platform"
import { Link } from "@vibest/core/environment/link"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { FakeProcesses } from "@vibest/core/fakes/fake-processes"
import { harnessLayer, harnessesLayer, noHostEnv } from "@vibest/core/fakes/harnesses"
import { until } from "@vibest/core/fakes/observe"
import { Harness } from "@vibest/core/harness"
import { Harnesses } from "@vibest/core/harness/registry"
import { Subscriptions } from "@vibest/core/harness/subscriptions"
import { Identity } from "@vibest/core/identity"
import { Inbox } from "@vibest/core/inbox"
import { InboxStore } from "@vibest/core/inbox/store"
import { IssueStore } from "@vibest/core/issue/store"
import { Mcp as CoreMcp } from "@vibest/core/mcp"
import { type Candidate, makeHost, Plugins } from "@vibest/core/plugin"
import type { HarnessDefinition, RuntimeDefinition } from "@vibest/core/plugin/domains"
import { Hooks } from "@vibest/core/plugin/hooks"
import * as PluginContexts from "@vibest/core/plugin/host"
import { RepositoryUrl } from "@vibest/core/project/repository-url"
import { ProjectStore } from "@vibest/core/project/store"
import { RemoteStore } from "@vibest/core/remote/store"
import { Drain } from "@vibest/core/runtime/drain"
import { Processes } from "@vibest/core/runtime/processes"
import { Runtimes, make as makeRuntimes } from "@vibest/core/runtime/registry"
import { Secret } from "@vibest/core/secret/secret"
import { Session } from "@vibest/core/session"
import { Archive } from "@vibest/core/session/archive"
import { Infos } from "@vibest/core/session/infos"
import { SessionLive } from "@vibest/core/session/live"
import { SessionLocks } from "@vibest/core/session/locks"
import { Reconcile } from "@vibest/core/session/reconcile"
import { Sends } from "@vibest/core/session/sends"
import { SessionStore } from "@vibest/core/session/store"
import { Git } from "@vibest/core/worktree/git"
import { Mcp } from "@vibest/mcp/index"
import { agentPlugin } from "@vibest/plugin-builtins/agent"
import { guardPlugin } from "@vibest/plugin-builtins/guard"
import { runtimeChoicePlugin } from "@vibest/plugin-builtins/runtime-choice"
import * as VibestPlugin from "@vibest/plugin/builtin"
import { FakeRuntime, type FakeRuntimeOptions } from "@vibest/plugin/fakes/fake-runtime"
import { Environment, type EnvironmentKind } from "@vibest/schema/environment"
import { Layout } from "@vibest/schema/layout"
import { Server } from "@vibest/schema/server"
import { VibestApiTools } from "@vibest/server/codemode/vibest-api-tools"
import { Kind } from "@vibest/server/environment/kind"
import { Line } from "@vibest/server/environment/line"
import { Load } from "@vibest/server/environment/load"
import { ServerHandlers } from "@vibest/server/handlers/server"
import { HeapDump } from "@vibest/server/heap-dump"
import { services } from "@vibest/server/services"
import { UpdateCheck } from "@vibest/server/update-check"
import { LayerNode } from "@vibest/util/layer-node"
import {
  Clock,
  ConfigProvider,
  Context,
  Deferred,
  type Duration,
  Effect,
  FileSystem,
  Layer,
  Path,
  Ref,
  type Schema,
  Stream,
} from "effect"
import { SecureRandom } from "effect/crypto"
import { ChildProcessSpawner } from "effect/process"

import { services as platformServices } from "./bun.ts"
import { newUuid } from "./ids.ts"
import { compile, fakeGit, fakeProcesses, fakeRuntime, platform } from "./layers.ts"

export const runtimeNode = fakeRuntime()

const home = LayerNode.make({
  service: Layout,
  layer: Layer.effect(Layout, tempDirectory("vibest-home-").pipe(Effect.flatMap(Layout.make))),
  deps: [platform],
})

const ownTmpdir = LayerNode.make({
  name: "test/Tmpdir",
  layer: Layer.unwrap(
    tempDirectory("vibest-tmp-").pipe(
      Effect.map((dir) =>
        ConfigProvider.layerAdd(ConfigProvider.fromEnv({ env: { TMPDIR: dir } }), { asPrimary: true }),
      ),
    ),
  ),
  deps: [platform],
})

const runtimesFrom = (definitions: ReadonlyArray<RuntimeDefinition>) =>
  Effect.tap(makeRuntimes, (runtimes) =>
    runtimes.transform((editor) => definitions.forEach((definition) => editor.add(definition))),
  )

const runtimes = LayerNode.make({
  service: Runtimes.Service,
  layer: Layer.effect(
    Runtimes.Service,
    Effect.flatMap(FakeRuntime, (fake) => runtimesFrom([fake.runtime])),
  ),
  deps: [runtimeNode, Bus.node, Runtimes.hostEnvNode, Runtimes.terminalProcessesNode, Identity.node],
})

const subscriptions = LayerNode.make({
  service: Subscriptions.Service,
  layer: Subscriptions.testLayer,
  deps: [Harness.node, Harnesses.node],
})

export type PluginEntry =
  | VibestPlugin.Plugin.Plugin
  | { readonly plugin: VibestPlugin.Plugin.Plugin; readonly options?: Schema.JsonObject }

const candidateOf = (entry: PluginEntry): Candidate => {
  const plugin = "plugin" in entry ? entry.plugin : entry
  const pluginOptions = "plugin" in entry ? (entry.options ?? {}) : {}

  return { source: `test:${plugin.id}`, revision: "-", options: pluginOptions, plugin }
}

export class PluginHost extends Context.Service<
  PluginHost,
  { readonly load: (added: ReadonlyArray<PluginEntry>) => Effect.Effect<void> }
>()("test/PluginHost") {}

export const pluginsHost = (
  added: ReadonlyArray<PluginEntry> = [],
  options: { readonly timeout?: Duration.Input; readonly activateLate?: boolean } = {},
) => {
  const loaded: ReadonlyArray<Candidate> = [
    { source: "test:agent", revision: "-", options: {}, plugin: agentPlugin },
    { source: "test:guard", revision: "-", options: {}, plugin: guardPlugin },
    { source: "test:vibest.runtime-choice", revision: "-", options: {}, plugin: runtimeChoicePlugin() },
    ...added.map(candidateOf),
  ]

  const activation = LayerNode.make({
    name: "test/PluginActivation",
    layer: Layer.effect(
      Plugins.Activation,
      Effect.map(makeHost(options.timeout === undefined ? {} : { timeout: options.timeout }), (host) => ({
        host,
        opened: host.holdNow(),
      })),
    ),
    deps: [Agents.node, Hooks.node, Subscriptions.node],
  })

  const host = LayerNode.make({
    name: "test/Plugins",
    layer: Layer.effect(
      PluginHost,
      Effect.gen(function* () {
        const { host, opened } = yield* Plugins.Activation
        const bound = yield* PluginContexts.withContexts(host)

        if (options.activateLate) yield* bound.activate(loaded).pipe(Effect.andThen(opened), Effect.forkScoped)
        else yield* bound.activate(loaded).pipe(Effect.andThen(opened))

        return { load: (added) => bound.activate([...loaded, ...added.map(candidateOf)]) }
      }),
    ),
    deps: [
      activation,
      Agents.node,
      Archive.node,
      Bus.node,
      Database.node,
      ProjectStore.node,
      SessionStore.node,
      InboxStore.node,
      RemoteStore.node,
      Harnesses.node,
      Hooks.node,
      Runtimes.node,
      Sends.node,
      SessionLive.node,
      Subscriptions.node,
      Infos.node,
      platform,
      home,
    ],
  })

  return { activation, host, late: options.activateLate === true }
}

export const makePlugins = (candidates: ReadonlyArray<Candidate>) =>
  makeHost().pipe(
    Effect.flatMap(PluginContexts.withContexts),
    Effect.tap((host) => host.activate(candidates)),
    Effect.map((host) => host.service),
    Effect.provide(Hooks.layer),
  )

const readyOnStart = LayerNode.make({
  name: "test/IntegrationReadyOnStart",
  layer: Layer.effectDiscard(
    Effect.gen(function* () {
      const fake = yield* FakeRuntime
      const processes = yield* FakeProcesses
      const sessionStore = yield* SessionStore.Service
      let pid = 50_000
      const pidsBySession = new Map<string, number>()
      yield* Ref.set(fake.onStarted, (session, launch) =>
        Effect.gen(function* () {
          const at = yield* Clock.currentTimeMillis
          const previous = pidsBySession.get(session)

          if (previous !== undefined) yield* processes.untrackRunning(previous)
          pid += 10
          const startedPid = pid
          pidsBySession.set(session, startedPid)
          yield* processes.trackRunning(startedPid)
          const process = yield* sessionStore.patchLive(session, { ready: at, pid: startedPid })

          const execution =
            launch?.working && process !== undefined ? yield* sessionStore.launchExecution(session, process) : undefined

          if (execution !== undefined)
            if (yield* sessionStore.acceptExecution(session, execution))
              yield* sessionStore.setStatus(session, "working")
        }),
      )
      yield* Ref.set(fake.onPrompted, (session, text) =>
        Effect.flatMap(Clock.currentTimeMillis, (at) => Effect.asVoid(sessionStore.startObserved(session, text, at))),
      )
      yield* Ref.set(fake.onKilled, (sessions) =>
        Effect.forEach(
          sessions,
          (session) => {
            const tracked = pidsBySession.get(session)

            return tracked === undefined ? Effect.void : processes.untrackRunning(tracked)
          },
          { discard: true },
        ),
      )
    }),
  ),
  deps: [runtimeNode, fakeProcesses, SessionStore.node],
})

const startupReconciled = LayerNode.make({
  name: "test/StartupReconciled",
  layer: Layer.effectDiscard(
    Effect.gen(function* () {
      const reconcile = yield* Reconcile.Service
      yield* until(reconcile.reconciles, (n) => n >= 1).pipe(Effect.orDie)
    }),
  ),
  deps: [Reconcile.node],
})

const noTransport: Line.EnvironmentTransport["Service"] = () =>
  Effect.fail(new Error("no machine transport in this test"))

const defaultSsh = Layer.succeed(RepositoryUrl.Service, { hostName: (alias) => Effect.succeed(alias) })

const defaultTransport = Layer.succeed(Line.EnvironmentTransport, noTransport)

const sessionsDecorated = (
  decorate: (
    sessions: Session.Interface,
    sessionStore: SessionStore.Interface,
    bus: Bus.Interface,
  ) => Session.Interface,
) =>
  Session.node.replace(
    LayerNode.make({
      service: Session.Service,
      layer: Layer.effect(
        Session.Service,
        Effect.gen(function* () {
          return decorate(yield* Session.make, yield* SessionStore.Service, yield* Bus.Service)
        }),
      ),
      deps: [...Session.deps, Bus.node],
    }),
  )

export const sessionStoreReplacement = (decorate: (store: SessionStore.Interface) => SessionStore.Interface) =>
  SessionStore.node.replace(
    SessionStore.node.mapLayer((layer) =>
      Layer.effect(SessionStore.Service, Effect.map(SessionStore.Service, decorate)).pipe(Layer.provide(layer)),
    ),
  )

export const sessionLocksReplacement = (decorate: (locks: SessionLocks.Interface) => SessionLocks.Interface) =>
  SessionLocks.node.replace(
    SessionLocks.node.mapLayer((layer) =>
      Layer.effect(SessionLocks.Service, Effect.map(SessionLocks.Service, decorate)).pipe(Layer.provide(layer)),
    ),
  )

export const inboxStoreReplacement = (decorate: (store: InboxStore.Interface) => InboxStore.Interface) =>
  InboxStore.node.replace(
    InboxStore.node.mapLayer((layer) =>
      Layer.effect(InboxStore.Service, Effect.map(InboxStore.Service, decorate)).pipe(Layer.provide(layer)),
    ),
  )

export const remoteStoreReplacement = (decorate: (store: RemoteStore.Interface) => RemoteStore.Interface) =>
  RemoteStore.node.replace(
    RemoteStore.node.mapLayer((layer) =>
      Layer.effect(RemoteStore.Service, Effect.map(RemoteStore.Service, decorate)).pipe(Layer.provide(layer)),
    ),
  )

export const projectStoreReplacement = (decorate: (store: ProjectStore.Interface) => ProjectStore.Interface) =>
  ProjectStore.node.replace(
    ProjectStore.node.mapLayer((layer) =>
      Layer.effect(ProjectStore.Service, Effect.map(ProjectStore.Service, decorate)).pipe(Layer.provide(layer)),
    ),
  )

type SecureRandomService = Effect.Success<typeof SecureRandom.SecureRandom>

export const cryptoReplacement = (decorate: (crypto: SecureRandomService) => SecureRandomService) =>
  platform.replace(
    LayerNode.make({
      name: "test/Platform",
      layer: Layer.effect(SecureRandom.SecureRandom, Effect.map(SecureRandom.SecureRandom, decorate)).pipe(
        Layer.provideMerge(platformServices),
      ),
      deps: [],
    }),
  )

export const scriptedLeaves = (leaves: ReadonlyArray<string>) => {
  let drawn = 0

  return (crypto: SecureRandomService): SecureRandomService => ({
    ...crypto,
    randomBytes: (size) =>
      size === 2
        ? Effect.sync(() => {
            const leaf = leaves[drawn++ % leaves.length]!

            return Uint8Array.from([Number.parseInt(leaf.slice(0, 2), 16), Number.parseInt(leaf.slice(2), 16)])
          })
        : crypto.randomBytes(size),
  })
}

export const makeRepository = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* tempDirectory("vibest-repo-")
  yield* fs.writeFileString(path.join(root, "README.md"), "hi\n")
  yield* fs.writeFileString(path.join(root, "CLAUDE.md"), "local rules\n")
  yield* (yield* FakeGit).repository(root, { files: { "README.md": "hi\n" } })

  return root
}).pipe(Effect.orDie)

export const sessionLayer = (replacements: LayerNode.Replacements = [], plugins = pluginsHost()) =>
  compile(
    LayerNode.group([
      ownTmpdir,
      platform,
      home,
      PlatformNode.sqlClient,
      Runtimes.hostEnvNode,
      Identity.node,
      Kind.hostKindNode,
      ServerHandlers.identityNode,
      ServerHandlers.shutdownNode,
      fakeProcesses,
      Processes.node,
      fakeGit,
      runtimeNode,
      services,
      App.node,
      UpdateCheck.node,
      HeapDump.node,
      plugins.host,
      Agents.node,
      readyOnStart,
      ...(plugins.late ? [] : [startupReconciled]),
    ]),
    [
      PlatformNode.layout.replace(home),
      App.node.replace(Layer.succeed(App.Service, { version: "test" })),
      UpdateCheck.node.replace(Layer.succeed(UpdateCheck.Service, Effect.succeed(Server.NOT_CHECKED))),
      HeapDump.snapshotNode.replace(Layer.succeed(HeapDump.Snapshot, () => new Uint8Array())),
      Runtimes.node.replace(runtimes),
      Harness.node.replace(harnessLayer()),
      Harnesses.node.replace(harnessesLayer()),
      Subscriptions.node.replace(subscriptions),
      CoreMcp.node.replace(Mcp.node),
      CodeMode.hostNode.replace(Layer.succeed(CodeMode.Host, () => CodeModeRuntime.make())),
      AttentionUi.compilerNode.replace(
        Layer.succeed(AttentionUi.Compiler, (source) => Effect.sync(() => compileUi(source))),
      ),
      VibestApiTools.httpConnectorNode.replace(platform),
      CodeMode.builtinToolsNode.replace(VibestApiTools.node),
      Plugins.activationNode.replace(plugins.activation),
      PluginContexts.node.replace(plugins.host),
      RepositoryUrl.node.replace(defaultSsh),
      Line.environmentTransportNode.replace(defaultTransport),
      Link.node.replace(Line.node),
      Kind.hostKindNode.replace(Layer.succeed(Kind.HostKind, { kind: "server" })),
      Load.hostSampleNode.replace(
        Layer.succeed(Load.HostSample, {
          read: Effect.succeed({
            cpu: { count: 4, utilization: 0.25 },
            memory: { total: 8_000_000_000, available: 4_000_000_000 },
          }),
        }),
      ),
      Runtimes.hostEnvNode.replace(noHostEnv),
      Identity.node.replace(
        Layer.sync(Identity.Service, () => ({ id: Environment.Id.make(newUuid()), name: "test-host" })),
      ),
      ServerHandlers.identityNode.replace(Layer.succeed(ServerHandlers.Identity, {})),
      ServerHandlers.shutdownNode.replace(Layer.effect(ServerHandlers.Shutdown, Deferred.make<void>())),
      ...replacements,
    ],
  )

export const sshHosts = (hosts: Readonly<Record<string, string>> | undefined) =>
  Layer.succeed(RepositoryUrl.Service, { hostName: (alias: string) => Effect.succeed(hosts?.[alias] ?? alias) })

export const transportLayer = (transport: Line.EnvironmentTransport["Service"] | undefined) =>
  Layer.succeed(Line.EnvironmentTransport, transport ?? noTransport)

export interface TestOptions extends FakeRuntimeOptions {
  readonly hooked?: ReadonlyArray<string>
  readonly unusable?: ReadonlyArray<string>
  readonly models?: ReadonlyArray<string>
  readonly plugins?: ReadonlyArray<
    VibestPlugin.Plugin.Plugin | { readonly plugin: VibestPlugin.Plugin.Plugin; readonly options?: Schema.JsonObject }
  >
  readonly pluginTimeout?: Duration.Input
  readonly activateLate?: boolean
  readonly sessionStore?: (store: SessionStore.Interface) => SessionStore.Interface
  readonly inboxStore?: (store: InboxStore.Interface) => InboxStore.Interface
  readonly sessionLocks?: (locks: SessionLocks.Interface) => SessionLocks.Interface
  readonly remoteStore?: (store: RemoteStore.Interface) => RemoteStore.Interface
  readonly projectStore?: (store: ProjectStore.Interface) => ProjectStore.Interface
  readonly crypto?: (crypto: SecureRandomService) => SecureRandomService
  readonly missingBinary?: ReadonlyArray<string>
  readonly harnesses?: ReadonlyArray<HarnessDefinition>
  readonly sshHosts?: Readonly<Record<string, string>>
  readonly transport?: Line.EnvironmentTransport["Service"]
  readonly sessions?: (
    sessions: Session.Interface,
    sessionStore: SessionStore.Interface,
    bus: Bus.Interface,
  ) => Session.Interface
  readonly identity?: Server.Identity
  readonly version?: string
  readonly kind?: EnvironmentKind
}

const online: VibestPlugin.Runtime.RuntimeEvent = { type: "runtime", status: { status: "online" } }

export const onlineEvents = Stream.make(online).pipe(Stream.concat(Stream.never))

export const unusedRuntime = (
  id: string,
  caller: VibestPlugin.Runtime.RuntimeCaller | undefined,
  overrides: Partial<VibestPlugin.Runtime.RuntimeDefinition> = {},
): VibestPlugin.Runtime.RuntimeDefinition => {
  const unused = () => Effect.die(new Error(`runtime ${id} is only a caller`))

  return {
    id,
    ...(caller !== undefined && { caller }),
    open: unused,
    send: unused,
    read: unused,
    process: unused,
    close: unused,
    events: onlineEvents,
    ...overrides,
  }
}

export const callerPlugin = (id: string, caller: VibestPlugin.Runtime.RuntimeCaller) =>
  VibestPlugin.Plugin.define({
    id: `runtime-${id}-caller`,
    effect: (context) =>
      context.runtime.transform((editor) => editor.add(unusedRuntime(id, caller))).pipe(Effect.asVoid),
  })

const harnessStandIn = (options: TestOptions) => ({
  ...(options.hooked !== undefined && { hooked: options.hooked }),
  ...(options.unusable !== undefined && { unusable: options.unusable }),
  ...(options.models !== undefined && { models: options.models }),
  ...(options.missingBinary !== undefined && { missingBinary: options.missingBinary }),
  ...(options.harnesses !== undefined && { harnesses: options.harnesses }),
})

export const sessionFrom = (options: TestOptions = {}) =>
  sessionLayer(
    [
      runtimeNode.replace(FakeRuntime.layer(options)),
      Harness.node.replace(harnessLayer(harnessStandIn(options))),
      Harnesses.node.replace(harnessesLayer(options.harnesses)),
      ...(options.version === undefined
        ? []
        : [App.node.replace(Layer.succeed(App.Service, { version: options.version }))]),
      ...(options.sessions === undefined ? [] : [sessionsDecorated(options.sessions)]),
      ...(options.sessionStore === undefined ? [] : [sessionStoreReplacement(options.sessionStore)]),
      ...(options.inboxStore === undefined ? [] : [inboxStoreReplacement(options.inboxStore)]),
      ...(options.sessionLocks === undefined ? [] : [sessionLocksReplacement(options.sessionLocks)]),
      ...(options.remoteStore === undefined ? [] : [remoteStoreReplacement(options.remoteStore)]),
      ...(options.projectStore === undefined ? [] : [projectStoreReplacement(options.projectStore)]),
      ...(options.crypto === undefined ? [] : [cryptoReplacement(options.crypto)]),
      RepositoryUrl.node.replace(sshHosts(options.sshHosts)),
      Line.environmentTransportNode.replace(transportLayer(options.transport)),
      ...(options.identity === undefined
        ? []
        : [ServerHandlers.identityNode.replace(Layer.succeed(ServerHandlers.Identity, options.identity))]),
      ...(options.kind === undefined
        ? []
        : [Kind.hostKindNode.replace(Layer.succeed(Kind.HostKind, { kind: options.kind }))]),
    ],
    pluginsHost(options.plugins ?? [], {
      ...(options.pluginTimeout !== undefined && { timeout: options.pluginTimeout }),
      ...(options.activateLate !== undefined && { activateLate: options.activateLate }),
    }),
  )

export type TestServices = Layer.Success<ReturnType<typeof sessionFrom>> | FakeRuntime

export { sessionFrom as testLayer }

const heldServices = Effect.gen(function* () {
  return [
    Agents.node.replace(Layer.succeed(Agents.Service, yield* Agents.Service)),
    Bus.node.replace(Layer.succeed(Bus.Service, yield* Bus.Service)),
    Database.node.replace(Layer.succeed(Database.Service, yield* Database.Service)),
    ProjectStore.node.replace(Layer.succeed(ProjectStore.Service, yield* ProjectStore.Service)),
    SessionStore.node.replace(Layer.succeed(SessionStore.Service, yield* SessionStore.Service)),
    InboxStore.node.replace(Layer.succeed(InboxStore.Service, yield* InboxStore.Service)),
    RemoteStore.node.replace(Layer.succeed(RemoteStore.Service, yield* RemoteStore.Service)),
    Identity.node.replace(Layer.succeed(Identity.Service, yield* Identity.Service)),
    IssueStore.node.replace(Layer.succeed(IssueStore.Service, yield* IssueStore.Service)),
    AttentionStore.node.replace(Layer.succeed(AttentionStore.Service, yield* AttentionStore.Service)),
    Drain.node.replace(Layer.succeed(Drain.Service, yield* Drain.Service)),
    Git.node.replace(Layer.succeed(Git.Service, yield* Git.Service)),
    Harness.node.replace(Layer.succeed(Harness.Service, yield* Harness.Service)),
    Harnesses.node.replace(Layer.succeed(Harnesses.Service, yield* Harnesses.Service)),
    Inbox.node.replace(Layer.succeed(Inbox.Service, yield* Inbox.Service)),
    Processes.node.replace(Layer.succeed(Processes.Service, yield* Processes.Service)),
    Secret.node.replace(Layer.succeed(Secret.Service, yield* Secret.Service)),
    Subscriptions.node.replace(Layer.succeed(Subscriptions.Service, yield* Subscriptions.Service)),
    PlatformNode.childProcessSpawner.replace(
      Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, yield* ChildProcessSpawner.ChildProcessSpawner),
    ),
    PlatformNode.secureRandom.replace(Layer.succeed(SecureRandom.SecureRandom, yield* SecureRandom.SecureRandom)),
    PlatformNode.fileSystem.replace(Layer.succeed(FileSystem.FileSystem, yield* FileSystem.FileSystem)),
    PlatformNode.layout.replace(Layer.succeed(Layout, yield* Layout)),
    App.node.replace(Layer.succeed(App.Service, yield* App.Service)),
    PlatformNode.path.replace(Layer.succeed(Path.Path, yield* Path.Path)),
  ]
})

export const restartSessions = Effect.gen(function* () {
  const held = [
    ...(yield* heldServices),
    Plugins.node.replace(Layer.succeed(Plugins.Service, yield* Plugins.Service)),
    Runtimes.node.replace(Layer.succeed(Runtimes.Service, yield* Runtimes.Service)),
  ]

  const fresh = yield* Layer.build(
    Layer.fresh(LayerNode.compile(LayerNode.group([Session.node]), { replacements: held })),
  )

  return Context.get(fresh, Session.Service)
})

export const restartWithRuntimePlugin = (activates: Effect.Effect<void>) =>
  Effect.gen(function* () {
    const fake = yield* FakeRuntime

    const runtimePlugin = VibestPlugin.Plugin.define({
      id: "test-runtime",
      effect: (context) => context.runtime.transform((editor) => editor.add(fake.runtime)).pipe(Effect.asVoid),
    })

    const activation = LayerNode.make({
      name: "test/PluginActivation",
      layer: Layer.effect(
        Plugins.Activation,
        Effect.map(makeHost(), (host) => ({ host, opened: host.holdNow() })),
      ),
      deps: [Agents.node, Hooks.node, Subscriptions.node],
    })

    const host = LayerNode.make({
      name: "test/SlowPlugins",
      layer: Layer.effectDiscard(
        Effect.gen(function* () {
          const { host, opened } = yield* Plugins.Activation
          const bound = yield* PluginContexts.withContexts(host)
          const candidates = [{ source: "test:runtime", revision: "-", options: {}, plugin: runtimePlugin }]
          yield* activates.pipe(Effect.andThen(bound.activate(candidates)), Effect.andThen(opened), Effect.forkScoped)
        }),
      ),
      deps: [
        activation,
        Runtimes.node,
        Harnesses.node,
        Hooks.node,
        Subscriptions.node,
        Agents.node,
        Bus.node,
        Sends.node,
        Archive.node,
        Infos.node,
      ],
    })

    const emptyRuntimes = LayerNode.make({
      service: Runtimes.Service,
      layer: Layer.effect(Runtimes.Service, makeRuntimes),
      deps: [Bus.node, Runtimes.hostEnvNode, Runtimes.terminalProcessesNode, Identity.node],
    })

    const held = [
      ...(yield* heldServices),
      runtimeNode.replace(Layer.succeed(FakeRuntime, fake)),
      Runtimes.hostEnvNode.replace(noHostEnv),
      Runtimes.node.replace(emptyRuntimes),
      Plugins.activationNode.replace(activation),
      PluginContexts.node.replace(host),
    ]

    const fresh = yield* Layer.build(
      Layer.fresh(LayerNode.compile(LayerNode.group([Session.node, PluginContexts.node]), { replacements: held })),
    )

    return Context.get(fresh, Session.Service)
  })
