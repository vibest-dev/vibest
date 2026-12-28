import { compile as compileUi } from "@vibest/a2ui/compile"
import { Agents } from "@vibest/core/agent/registry"
import { App } from "@vibest/core/app"
import { AttentionStore } from "@vibest/core/attention/store"
import { AttentionUi } from "@vibest/core/attention/ui"
import { AutomationService } from "@vibest/core/automation/service"
import { Bus } from "@vibest/core/bus"
import { CodeMode } from "@vibest/core/codemode"
import { Database } from "@vibest/core/database/database"
import { PlatformNode } from "@vibest/core/effect/platform"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { FakeProcesses } from "@vibest/core/fakes/fake-processes"
import { harnessLayer, harnessesLayer, noHostEnv } from "@vibest/core/fakes/harnesses"
import { newUuid } from "@vibest/core/fakes/ids"
import { until } from "@vibest/core/fakes/observe"
import { unusedRuntime } from "@vibest/core/fakes/runtime"
import { Harness } from "@vibest/core/harness"
import { Harnesses } from "@vibest/core/harness/registry"
import { Subscriptions } from "@vibest/core/harness/subscriptions"
import { Identity } from "@vibest/core/identity"
import { Inbox } from "@vibest/core/inbox"
import { InboxStore } from "@vibest/core/inbox/store"
import { IssueStore } from "@vibest/core/issue/store"
import { Mcp } from "@vibest/core/mcp"
import { type Candidate, makeHost, Plugins } from "@vibest/core/plugin"
import type { HarnessDefinition, RuntimeDefinition } from "@vibest/core/plugin/domains"
import { Hooks } from "@vibest/core/plugin/hooks"
import * as PluginContexts from "@vibest/core/plugin/host"
import { RepositoryUrl } from "@vibest/core/project/repository-url"
import { ProjectStore } from "@vibest/core/project/store"
import { Generate } from "@vibest/core/provider/generate"
import { RemoteStore } from "@vibest/core/remote/store"
import { Drain } from "@vibest/core/runtime/drain"
import { Processes } from "@vibest/core/runtime/processes"
import { Runtimes, make as makeRuntimes } from "@vibest/core/runtime/registry"
import { Secret } from "@vibest/core/secret/secret"
import { Session } from "@vibest/core/session"
import { Archive } from "@vibest/core/session/archive"
import { Delivery } from "@vibest/core/session/delivery"
import { HarnessStates } from "@vibest/core/session/harness-state"
import { Infos } from "@vibest/core/session/infos"
import { SessionLive } from "@vibest/core/session/live"
import { SessionLocks } from "@vibest/core/session/locks"
import { Reconcile } from "@vibest/core/session/reconcile"
import { Sends } from "@vibest/core/session/sends"
import { SessionStore } from "@vibest/core/session/store"
import { ToolOutput } from "@vibest/core/tool-output"
import { Git } from "@vibest/core/worktree/git"
import { WorktreeLocation } from "@vibest/core/worktree/location"
import { WorktreeSetup } from "@vibest/core/worktree/setup"
import { agentPlugin } from "@vibest/plugin-builtins/agent"
import { guardPlugin } from "@vibest/plugin-builtins/guard"
import { runtimeChoicePlugin } from "@vibest/plugin-builtins/runtime-choice"
import * as VibestPlugin from "@vibest/plugin/builtin"
import { FakeRuntime, type FakeRuntimeOptions } from "@vibest/plugin/fakes/fake-runtime"
import { TailscaleUnavailable } from "@vibest/schema/device"
import { Environment, type EnvironmentKind } from "@vibest/schema/environment"
import { Layout } from "@vibest/schema/layout"
import { Server } from "@vibest/schema/server"
import { Devices } from "@vibest/server/devices"
import { Iroh } from "@vibest/server/environment/iroh"
import { Kind } from "@vibest/server/environment/kind"
import { Load } from "@vibest/server/environment/load"
import { Ssh } from "@vibest/server/environment/ssh"
import { ServerHandlers } from "@vibest/server/handlers/server"
import { HeapDump } from "@vibest/server/heap-dump"
import { services } from "@vibest/server/services"
import { Stop } from "@vibest/server/stop"
import { Tailscale } from "@vibest/server/tailscale"
import { UpdateCheck } from "@vibest/server/update-check"
import { Upgrade } from "@vibest/server/upgrade"
import { WebLogin } from "@vibest/server/web-login"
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
} from "effect"
import { SecureRandom } from "effect/crypto"
import { ChildProcessSpawner } from "effect/process"

import { platformNode } from "../src/vibestd/bun.ts"
import { services as platformServices } from "../src/vibestd/platform.bun.ts"
import { compile, fakeGit, fakeProcesses, fakeRuntime } from "./layers.ts"
import { noDecisions } from "./plugin-host.ts"

export const runtimeNode = fakeRuntime()

const home = LayerNode.make({
  service: Layout,
  layer: Layer.effect(Layout, tempDirectory("vibest-home-").pipe(Effect.flatMap(Layout.make))),
  deps: [platformNode],
})

const ownTmpdir = LayerNode.make({
  name: "@vibest/cli/Tmpdir",
  layer: Layer.unwrap(
    tempDirectory("vibest-tmp-").pipe(
      Effect.map((dir) =>
        ConfigProvider.layerAdd(ConfigProvider.fromEnv({ env: { TMPDIR: dir } }), { asPrimary: true }),
      ),
    ),
  ),
  deps: [platformNode],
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
>()("@vibest/cli/PluginHost") {}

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
    name: "@vibest/cli/PluginActivation",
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
    name: "@vibest/cli/Plugins",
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
      Generate.node,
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
      platformNode,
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
  name: "@vibest/cli/IntegrationReadyOnStart",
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

          const reportsPromptText = launch?.harness === "grok"

          const taken =
            execution === undefined
              ? false
              : reportsPromptText
                ? (yield* sessionStore.startObserved(session, "the launch prompt", at)) !== undefined
                : yield* sessionStore.acceptExecution(session, execution)

          if (taken) yield* sessionStore.setStatus(session, "working")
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
  name: "@vibest/cli/StartupReconciled",
  layer: Layer.effectDiscard(
    Effect.gen(function* () {
      const reconcile = yield* Reconcile.Service
      yield* until(reconcile.reconciles, (n) => n >= 1).pipe(Effect.orDie)
    }),
  ),
  deps: [Reconcile.node],
})

const noTransport: Ssh.Spawn["Service"] = () => Effect.fail(new Error("no machine transport in this test"))

const defaultSsh = Layer.succeed(RepositoryUrl.Service, { hostName: (alias) => Effect.succeed(alias) })

const defaultTransport = Layer.succeed(Ssh.Spawn, noTransport)

const noIroh: Iroh.Bind["Service"] = () => Effect.fail(new Iroh.IrohFailed({ message: "no iroh in this test" }))

const noTailscale: Tailscale.Interface = {
  name: Effect.fail(new TailscaleUnavailable({ reason: "not_installed" })),
  served: () => Effect.succeed(undefined),
  serve: () => Effect.void,
  off: () => Effect.void,
}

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
  platformNode.replace(
    LayerNode.make({
      name: "@vibest/cli/TestPlatform",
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

export const noUpgrade = Layer.succeed(Upgrade.Service, () => Effect.die(new Error("this test upgrades nothing")))

export const sessionLayer = (replacements: LayerNode.Replacements = [], plugins = pluginsHost()) =>
  compile(
    LayerNode.group([
      ownTmpdir,
      platformNode,
      home,
      PlatformNode.sqlClient,
      Runtimes.hostEnvNode,
      Identity.node,
      Kind.hostKindNode,
      ServerHandlers.identityNode,
      Stop.shutdownNode,
      fakeProcesses,
      Processes.node,
      fakeGit,
      runtimeNode,
      services,
      App.node,
      UpdateCheck.node,
      Upgrade.node,
      HeapDump.node,
      WebLogin.node,
      Devices.node,
      WorktreeLocation.node,
      plugins.host,
      Agents.node,
      readyOnStart,
      ...(plugins.late ? [] : [startupReconciled]),
    ]),
    [
      PlatformNode.layout.replace(home),
      App.node.replace(Layer.succeed(App.Service, { version: "test" })),
      UpdateCheck.node.replace(Layer.succeed(UpdateCheck.Service, Effect.succeed(Server.NOT_CHECKED))),
      Upgrade.node.replace(noUpgrade),
      HeapDump.snapshotNode.replace(Layer.succeed(HeapDump.Snapshot, () => new Uint8Array())),
      Runtimes.node.replace(runtimes),
      Harness.node.replace(harnessLayer()),
      Harnesses.node.replace(harnessesLayer()),
      Subscriptions.node.replace(subscriptions),
      AttentionUi.compilerNode.replace(
        Layer.succeed(AttentionUi.Compiler, (source) => Effect.sync(() => compileUi(source))),
      ),
      Plugins.activationNode.replace(plugins.activation),
      PluginContexts.node.replace(plugins.host),
      RepositoryUrl.node.replace(defaultSsh),
      Ssh.spawnNode.replace(defaultTransport),
      Iroh.bindNode.replace(Layer.succeed(Iroh.Bind, noIroh)),
      Tailscale.node.replace(Layer.succeed(Tailscale.Service, noTailscale)),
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
      Stop.shutdownNode.replace(Layer.effect(Stop.Shutdown, Deferred.make<void>())),
      ...replacements,
    ],
  )

export const sshHosts = (hosts: Readonly<Record<string, string>> | undefined) =>
  Layer.succeed(RepositoryUrl.Service, { hostName: (alias: string) => Effect.succeed(hosts?.[alias] ?? alias) })

export const transportLayer = (transport: Ssh.Spawn["Service"] | undefined) =>
  Layer.succeed(Ssh.Spawn, transport ?? noTransport)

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
  readonly versions?: Readonly<Record<string, string>>
  readonly harnesses?: ReadonlyArray<HarnessDefinition>
  readonly sshHosts?: Readonly<Record<string, string>>
  readonly transport?: Ssh.Spawn["Service"]
  readonly iroh?: Iroh.Bind["Service"]
  readonly tailscale?: Tailscale.Interface
  readonly sessions?: (
    sessions: Session.Interface,
    sessionStore: SessionStore.Interface,
    bus: Bus.Interface,
  ) => Session.Interface
  readonly worktreeSetup?: WorktreeSetup.Interface["run"]
  readonly identity?: Server.Identity
  readonly upgrade?: Upgrade.Interface
  readonly version?: string
  readonly kind?: EnvironmentKind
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
  ...(options.versions !== undefined && { versions: options.versions }),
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
      ...(options.upgrade === undefined ? [] : [Upgrade.node.replace(Layer.succeed(Upgrade.Service, options.upgrade))]),
      ...(options.sessions === undefined ? [] : [sessionsDecorated(options.sessions)]),
      ...(options.sessionStore === undefined ? [] : [sessionStoreReplacement(options.sessionStore)]),
      ...(options.inboxStore === undefined ? [] : [inboxStoreReplacement(options.inboxStore)]),
      ...(options.sessionLocks === undefined ? [] : [sessionLocksReplacement(options.sessionLocks)]),
      ...(options.remoteStore === undefined ? [] : [remoteStoreReplacement(options.remoteStore)]),
      ...(options.projectStore === undefined ? [] : [projectStoreReplacement(options.projectStore)]),
      ...(options.crypto === undefined ? [] : [cryptoReplacement(options.crypto)]),
      RepositoryUrl.node.replace(sshHosts(options.sshHosts)),
      Ssh.spawnNode.replace(transportLayer(options.transport)),
      Iroh.bindNode.replace(Layer.succeed(Iroh.Bind, options.iroh ?? noIroh)),
      Tailscale.node.replace(Layer.succeed(Tailscale.Service, options.tailscale ?? noTailscale)),
      ...(options.worktreeSetup === undefined
        ? []
        : [WorktreeSetup.node.replace(Layer.succeed(WorktreeSetup.Service, { run: options.worktreeSetup }))]),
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
    Drain.node.replace(Layer.succeed(Drain.Service, yield* Drain.Service)),
    Git.node.replace(Layer.succeed(Git.Service, yield* Git.Service)),
    Harness.node.replace(Layer.succeed(Harness.Service, yield* Harness.Service)),
    HarnessStates.node.replace(Layer.succeed(HarnessStates.Service, yield* HarnessStates.Service)),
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

const heldWithPlugins = Effect.gen(function* () {
  return [
    ...(yield* heldServices),
    Plugins.node.replace(Layer.succeed(Plugins.Service, yield* Plugins.Service)),
    Runtimes.node.replace(Layer.succeed(Runtimes.Service, yield* Runtimes.Service)),
  ]
})

const restartContext = Effect.gen(function* () {
  const held = yield* heldWithPlugins

  return yield* Layer.build(
    Layer.fresh(LayerNode.compile(LayerNode.group([Session.node, Delivery.node]), { replacements: held })),
  )
})

export const restartSessions = Effect.map(restartContext, (fresh) => Context.get(fresh, Session.Service))

export const restartAutomations = Effect.gen(function* () {
  const held = [
    ...(yield* heldWithPlugins),
    AttentionStore.node.replace(Layer.succeed(AttentionStore.Service, yield* AttentionStore.Service)),
    CodeMode.node.replace(Layer.succeed(CodeMode.Service, yield* CodeMode.Service)),
    Mcp.node.replace(Layer.succeed(Mcp.Service, yield* Mcp.Service)),
    ToolOutput.node.replace(Layer.succeed(ToolOutput.Service, yield* ToolOutput.Service)),
  ]

  const fresh = yield* Layer.build(Layer.fresh(LayerNode.compile(AutomationService.node, { replacements: held })))

  return Context.get(fresh, AutomationService.Service)
})

export const restartDelivery = Effect.map(restartContext, (fresh) => Context.get(fresh, Delivery.Service))

export const restartWithRuntimePlugin = (activates: Effect.Effect<void>) =>
  Effect.gen(function* () {
    const fake = yield* FakeRuntime

    const runtimePlugin = VibestPlugin.Plugin.define({
      id: "test-runtime",
      effect: (context) => context.runtime.transform((editor) => editor.add(fake.runtime)).pipe(Effect.asVoid),
    })

    const activation = LayerNode.make({
      name: "@vibest/cli/PluginActivation",
      layer: Layer.effect(
        Plugins.Activation,
        Effect.map(makeHost(), (host) => ({ host, opened: host.holdNow() })),
      ),
      deps: [Agents.node, Hooks.node, Subscriptions.node],
    })

    const host = LayerNode.make({
      name: "@vibest/cli/SlowPlugins",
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
        Generate.node,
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
      Generate.node.replace(noDecisions),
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
