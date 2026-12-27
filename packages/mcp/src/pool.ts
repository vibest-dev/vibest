import type { AuthProvider, FetchLike, Implementation } from "@modelcontextprotocol/client"
import { App } from "@vibest/core/app"
import { PlatformNode } from "@vibest/core/effect/platform"
import { Processes } from "@vibest/core/runtime/processes"
import { Secret } from "@vibest/core/secret/secret"
import type { Mcp } from "@vibest/schema/mcp"
import { KeyedMutex } from "@vibest/util/keyed-mutex"
import { LayerNode } from "@vibest/util/layer-node"
import {
  Cause,
  Context,
  Deferred,
  Duration,
  Effect,
  Equal,
  Exit,
  FiberSet,
  FileSystem,
  Hash,
  Layer,
  Path,
  RcMap,
  Scope,
  Semaphore,
} from "effect"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"
import { ChildProcessSpawner } from "effect/process"

import type { McpClient } from "./client.ts"
import { ConnectError, NeedsAuthError, SessionExpiredError } from "./errors.ts"
import { McpMetadataCache } from "./metadata-cache.ts"
import { McpSecrets } from "./secrets.ts"

export * as McpPool from "./pool.ts"

export const DEFAULT_GLOBAL_IDLE_TIMEOUT_MS = 180_000
export const DEFAULT_WORKSPACE_IDLE_TIMEOUT_MS = 60_000

export type Failure = Extract<Mcp.Status, { readonly type: "failed" | "needs_auth" }>

export type Kind = "tools" | "resources"

export interface Events {
  readonly connecting: Effect.Effect<void>
  readonly connected: Effect.Effect<void>
  readonly failed: (failure: Failure, answered: boolean) => Effect.Effect<void>
  readonly settled: Effect.Effect<void>
  readonly closed: (reason: string) => Effect.Effect<void>
  readonly changed: (kind: Kind) => Effect.Effect<void>
}

export interface Selection {
  readonly key: string
  readonly authProvider: Effect.Effect<AuthProvider | undefined, never, Scope.Scope>
}

export interface Input {
  readonly name: string
  readonly config: Mcp.ServerConfig
  readonly directory: string
  readonly clientInfo?: Implementation | undefined
  readonly mcpEvents?: boolean | undefined
  readonly select: Effect.Effect<Selection>
  readonly lock: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<A, E>
  readonly events: Events
}

interface DirectConnection {
  readonly client: McpClient.Connection | undefined
  readonly tools: ReadonlyArray<McpClient.Tool> | undefined
  readonly toolsMeta: McpClient.ToolListMeta | undefined
  readonly start: Effect.Effect<void>
  readonly stop: Effect.Effect<void>
  readonly close: Effect.Effect<void>
  readonly recovering: <A, E extends Error>(
    client: McpClient.Connection,
    run: (client: McpClient.Connection) => Effect.Effect<A, E>,
  ) => Effect.Effect<A, E>
}

export interface PooledConnection extends DirectConnection {
  readonly pinStream: () => Effect.Effect<void, never, Scope.Scope>
}

export interface Interface {
  readonly connection: (input: Input) => PooledConnection
  readonly activeSlotCount: Effect.Effect<number>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/mcp/McpPool") {}

export const key = (input: {
  readonly config: Mcp.ServerConfig
  readonly cwd?: string | undefined
  readonly credentialId?: string | undefined
  readonly clientInfo?: Implementation | undefined
  readonly mcpEvents?: boolean | undefined
}): string => {
  const { config } = input

  return JSON.stringify([
    McpMetadataCache.serverIdentity({ config, resolvedCwd: input.cwd, credentialId: input.credentialId }),
    ...(config.type === "remote"
      ? [
          config.oauth
            ? { ...config.oauth, clientSecret: McpSecrets.fingerprintSecret(config.oauth.clientSecret) }
            : (config.oauth ?? null),
          config.codemode !== false,
        ]
      : []),
    config.protocol ?? "auto",
    config.timeout ?? null,
    input.clientInfo ?? null,
    input.mcpEvents === true,
  ])
}

export const defaultIdleTimeoutMs = (config: Mcp.ServerConfig): number => {
  if (config.idleTimeoutMs !== undefined) return config.idleTimeoutMs

  if (config.type === "local" && config.directory === undefined) return DEFAULT_WORKSPACE_IDLE_TIMEOUT_MS

  return DEFAULT_GLOBAL_IDLE_TIMEOUT_MS
}

type DirectServices =
  | App.Service
  | ChildProcessSpawner.ChildProcessSpawner
  | FileSystem.FileSystem
  | Path.Path
  | Processes.Service
  | Secret.Service
  | SecureRandom.SecureRandom

interface DirectEvents extends Events {
  readonly legacy?: ((version: string | undefined) => Effect.Effect<void>) | undefined
}

interface DirectInput {
  readonly name: string
  readonly config: Mcp.ServerConfig
  readonly directory: string
  readonly shared: boolean
  readonly clientInfo?: Implementation | undefined
  readonly mcpEvents?: boolean | undefined
  readonly authProvider: Effect.Effect<AuthProvider | undefined, never, Scope.Scope>
  readonly lock: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<A, E>
  readonly events: DirectEvents
}

interface DirectState {
  scope: Scope.Closeable | undefined
  client: McpClient.Connection | undefined
  tools: ReadonlyArray<McpClient.Tool> | undefined
  toolsMeta: McpClient.ToolListMeta | undefined
}

interface Holder {
  readonly authProvider: Effect.Effect<AuthProvider | undefined, never, Scope.Scope>
  readonly closed: (reason: string) => void
  readonly changed: (kind: Kind) => void
}

type Outcome = "connected" | "private" | Failure

class SlotKey implements Equal.Equal {
  constructor(
    readonly key: string,
    readonly input: Input,
    readonly authProvider: Effect.Effect<AuthProvider | undefined, never, Scope.Scope>,
  ) {}

  [Equal.symbol](that: Equal.Equal): boolean {
    return that instanceof SlotKey && that.key === this.key
  }

  [Hash.symbol](): number {
    return Hash.string(this.key)
  }
}

interface Slot {
  readonly connection: DirectConnection
  readonly holders: Set<Holder>
  readonly lock: Semaphore.Semaphore
  readonly outcome: Deferred.Deferred<Outcome>
  readonly state: { connected: boolean }
}

interface PooledConnectionState {
  claim: Scope.Closeable | undefined
  holder: Holder | undefined
  shared: DirectConnection | undefined
  sharedKey: SlotKey | undefined
  own: DirectConnection | undefined
  selected: Selection | undefined
}

const idleTimeToLive = (slotKey: SlotKey) => Duration.millis(Math.max(0, defaultIdleTimeoutMs(slotKey.input.config)))

export const make = Effect.fn("McpPool.make")(function* (options?: { readonly baseFetch?: FetchLike }) {
  const poolScope = yield* Effect.scope
  const run = yield* FiberSet.makeRuntime<never, void, never>()
  const random = yield* SecureRandom.SecureRandom

  const services = Context.pick(
    App.Service,
    ChildProcessSpawner.ChildProcessSpawner,
    FileSystem.FileSystem,
    Path.Path,
    FetchHttpClient.Fetch,
    Processes.Service,
    Secret.Service,
    SecureRandom.SecureRandom,
  )(yield* Effect.context<DirectServices>())

  const endpointLocks = KeyedMutex.makeUnsafe<string>()
  const unpoolable = new Set<string>()
  const legacy = new Set<string>()

  const makeDirect = (input: DirectInput): Effect.Effect<DirectConnection, never, Scope.Scope> =>
    Effect.gen(function* () {
      const parentScope = yield* Effect.scope

      const state: DirectState = {
        scope: undefined,
        client: undefined,
        tools: undefined,
        toolsMeta: undefined,
      }

      const whenLive =
        (client: McpClient.Connection) =>
        <E>(effect: Effect.Effect<void, E>) =>
          run(Effect.suspend(() => (state.client === client ? effect : Effect.void)).pipe(input.lock, Effect.ignore))

      const refreshToolsFor = (client: McpClient.Connection) =>
        client.tools().pipe(
          Effect.map((listed) => {
            state.tools = listed.tools
            state.toolsMeta = {
              ...(listed.cacheScope !== undefined && { cacheScope: listed.cacheScope }),
              ...(listed.ttlMs !== undefined && { ttlMs: listed.ttlMs }),
            }
          }),
        )

      const closeScope = Effect.suspend(() => {
        const scope = state.scope

        if (!scope) return Effect.succeed(false)
        state.scope = undefined
        state.client = undefined
        state.tools = undefined
        state.toolsMeta = undefined

        return Scope.close(scope, Exit.void).pipe(Effect.as(true))
      })

      const close: Effect.Effect<void> = Effect.asVoid(closeScope)

      const stop: Effect.Effect<void> = Effect.flatMap(closeScope, (closed) =>
        closed ? input.events.changed("tools").pipe(Effect.andThen(input.events.changed("resources"))) : Effect.void,
      )

      const recover = (client: McpClient.Connection) =>
        Effect.gen(function* () {
          if (state.client !== client) return
          yield* Effect.logInfo("mcp session expired, reconnecting", { server: input.name })
          yield* stop
          yield* start
        }).pipe(input.lock)

      const recovering = <A, E extends Error>(
        client: McpClient.Connection,
        call: (client: McpClient.Connection) => Effect.Effect<A, E>,
      ) =>
        call(client).pipe(
          Effect.catchIf(
            (error) => error instanceof SessionExpiredError,
            (error) =>
              recover(client).pipe(Effect.flatMap(() => (state.client ? call(state.client) : Effect.fail(error)))),
          ),
        )

      const watch = (client: McpClient.Connection) => {
        const live = whenLive(client)
        client.onClose((reason) => live(input.events.closed(reason)))
        client.onSessionExpired(() => run(recover(client)))
        client.onToolsChanged(() => live(refreshToolsFor(client).pipe(Effect.andThen(input.events.changed("tools")))))
        client.onResourcesChanged(() => live(input.events.changed("resources")))
      }

      const start: Effect.Effect<void> = Effect.flatMap(random.uuidV4(), (connectionID) =>
        Effect.gen(function* () {
          yield* input.events.connecting

          if (input.config.type === "remote" && !URL.canParse(input.config.url)) {
            return yield* input.events.failed(
              { type: "failed", error: `Invalid MCP server URL: ${input.config.url}` },
              false,
            )
          }

          const scope = yield* Scope.fork(parentScope)
          state.scope = scope
          const authProvider = yield* input.authProvider.pipe(Scope.provide(scope))
          const config = input.config

          const result = yield* Effect.promise(() => import("./client.ts")).pipe(
            Effect.flatMap(({ McpClient }) =>
              McpClient.connect({
                server: input.name,
                config,
                directory: input.directory,
                authProvider,
                baseFetch: options?.baseFetch,
                clientInfo: input.clientInfo,
                roots: !input.shared,
                events: input.mcpEvents,
              }),
            ),
            Effect.flatMap(
              (
                client,
              ): Effect.Effect<
                {
                  readonly client: McpClient.Connection
                  readonly listed?: McpClient.ToolListResult
                },
                Error
              > =>
                input.shared && !client.modern
                  ? Effect.succeed({ client })
                  : client.tools().pipe(Effect.map((listed) => ({ client, listed }))),
            ),
            Effect.provide(services),
            Scope.provide(scope),
            (effect) =>
              config.type === "remote" && !input.shared ? endpointLocks.withLock(config.url)(effect) : effect,
            Effect.exit,
          )

          if (Exit.isSuccess(result) && !result.value.listed) {
            yield* Scope.close(scope, Exit.void)
            state.scope = undefined

            return yield* input.events.legacy?.(result.value.client.protocolVersion) ?? Effect.void
          }

          if (Exit.isSuccess(result)) {
            state.client = result.value.client
            state.tools = result.value.listed?.tools
            state.toolsMeta = result.value.listed
              ? {
                  ...(result.value.listed.cacheScope !== undefined && { cacheScope: result.value.listed.cacheScope }),
                  ...(result.value.listed.ttlMs !== undefined && { ttlMs: result.value.listed.ttlMs }),
                }
              : undefined
            watch(result.value.client)
            yield* input.events.connected

            return
          }

          yield* Scope.close(scope, Exit.void)
          state.scope = undefined
          const error = Cause.squash(result.cause)

          yield* input.events.failed(
            error instanceof NeedsAuthError
              ? {
                  type: "needs_auth",
                  error: error.message,
                  ...(error.requiredScope !== undefined && { requiredScope: error.requiredScope }),
                }
              : { type: "failed", error: error instanceof Error ? error.message : String(error) },
            error instanceof ConnectError && error.answered === true,
          )
        }).pipe(
          Effect.ensuring(input.events.settled),
          Effect.annotateLogs({ server: input.name, directory: input.directory, connectionID }),
        ),
      )

      return {
        get client() {
          return state.client
        },
        get tools() {
          return state.tools
        },
        get toolsMeta() {
          return state.toolsMeta
        },
        start,
        stop,
        close,
        recovering,
      }
    })

  const connect = (slot: Slot, forget: Effect.Effect<void>) =>
    Effect.gen(function* () {
      yield* slot.connection.start

      if (!slot.connection.client) return
      slot.state.connected = true
      yield* Deferred.succeed(slot.outcome, "connected")
    }).pipe(
      slot.lock.withPermit,
      Effect.onError((cause) =>
        forget.pipe(
          Effect.andThen(Deferred.succeed(slot.outcome, { type: "failed", error: String(Cause.squash(cause)) })),
        ),
      ),
    )

  const open = Effect.fnUntraced(function* (slotKey: SlotKey) {
    const input = slotKey.input
    const retirement = { retired: false }

    const retire = Effect.sync(() => {
      retirement.retired = true
    })

    const forget = Effect.sync(() => {
      run(
        Effect.suspend(() =>
          retirement.retired ? Effect.void : retire.pipe(Effect.andThen(RcMap.invalidate(slots, slotKey))),
        ),
      )
    })

    const holders = new Set<Holder>()
    const lock = Semaphore.makeUnsafe(1)
    const outcome = Deferred.makeUnsafe<Outcome>()
    const slotState = { connected: false }

    const connection: DirectConnection = yield* makeDirect({
      name: input.name,
      config: input.config,
      directory: input.directory,
      shared: true,
      clientInfo: input.clientInfo,
      mcpEvents: input.mcpEvents,
      authProvider: Effect.suspend(() => (holders.values().next().value ?? slotKey).authProvider),
      lock: (effect) => lock.withPermit(effect),
      events: {
        connecting: Effect.void,
        connected: Effect.void,
        failed: (failure, answered) =>
          Effect.gen(function* () {
            yield* forget

            if (answered) unpoolable.add(slotKey.key)
            yield* Deferred.succeed(outcome, answered ? "private" : failure)
          }),
        legacy: () =>
          Effect.gen(function* () {
            yield* forget
            unpoolable.add(slotKey.key)
            legacy.add(slotKey.key)
            yield* Deferred.succeed(outcome, "private")
          }),
        settled: Effect.void,
        closed: (reason) =>
          Effect.gen(function* () {
            yield* forget
            const current = Array.from(holders)
            holders.clear()
            yield* connection.stop

            for (const holder of current) holder.closed(reason)
          }),
        changed: (kind) =>
          Effect.sync(() => {
            if (slotState.connected) {
              for (const holder of holders) holder.changed(kind)
            }
          }),
      },
    })

    const slot: Slot = { connection, holders, lock, outcome, state: slotState }

    yield* Effect.addFinalizer(() => slot.connection.stop.pipe(slot.lock.withPermit))
    yield* Effect.forkScoped(connect(slot, forget))
    yield* Effect.addFinalizer(() => retire)

    return slot
  })

  const slots: RcMap.RcMap<SlotKey, Slot> = yield* RcMap.make({ lookup: open, idleTimeToLive })

  const acquire = Effect.fn("McpPool.acquire")(function* (slotKey: SlotKey, holder: Holder) {
    if (unpoolable.has(slotKey.key)) return { kind: "private" as const }

    const slot = yield* RcMap.get(slots, slotKey)
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        slot.holders.add(holder)
      }),
      () =>
        Effect.sync(() => {
          slot.holders.delete(holder)
        }),
    )
    const outcome = yield* Deferred.await(slot.outcome)

    if (outcome === "connected") return { kind: "connected" as const, slot }

    if (outcome === "private") return { kind: "private" as const }

    return { kind: "failed" as const, failure: outcome }
  })

  const connection = (input: Input): PooledConnection => {
    const state: PooledConnectionState = {
      claim: undefined,
      holder: undefined,
      shared: undefined,
      sharedKey: undefined,
      own: undefined,
      selected: undefined,
    }

    const ownFor = (protocol?: "legacy") =>
      makeDirect({
        name: input.name,
        config: protocol ? { ...input.config, protocol } : input.config,
        directory: input.directory,
        shared: false,
        clientInfo: input.clientInfo,
        mcpEvents: input.mcpEvents,
        authProvider: Effect.suspend(() => state.selected?.authProvider ?? Effect.succeed(undefined)),
        lock: input.lock,
        events: input.events,
      }).pipe(Scope.provide(poolScope))

    const live = () => state.shared ?? state.own

    const current = (holder: Holder, effect: () => Effect.Effect<void>) =>
      run(Effect.suspend(() => (state.holder === holder ? effect() : Effect.void)).pipe(input.lock, Effect.ignore))

    const clear = Effect.suspend(() => {
      const claim = state.claim
      state.claim = undefined
      state.holder = undefined
      state.shared = undefined
      state.sharedKey = undefined

      return claim ? Scope.close(claim, Exit.void) : Effect.void
    })

    const join = (selected: Selection) =>
      Effect.gen(function* () {
        yield* input.events.connecting
        const claim = yield* Scope.fork(poolScope)

        const holder: Holder = {
          authProvider: selected.authProvider,
          closed: (reason) => current(holder, () => input.events.closed(reason)),
          changed: (kind) => current(holder, () => input.events.changed(kind)),
        }

        state.claim = claim
        state.holder = holder

        const slotKey = new SlotKey(selected.key, input, selected.authProvider)

        const outcome = yield* acquire(slotKey, holder).pipe(
          Scope.provide(claim),
          Effect.onInterrupt(() => clear),
        )

        if (outcome.kind === "private") {
          yield* clear

          return false
        }

        if (outcome.kind === "failed") {
          yield* clear
          yield* input.events.failed(outcome.failure, false)

          return true
        }

        state.shared = outcome.slot.connection
        state.sharedKey = slotKey
        yield* input.events.connected

        return true
      }).pipe(Effect.onExit((exit) => (Exit.isSuccess(exit) && !exit.value ? Effect.void : input.events.settled)))

    return {
      get client() {
        return live()?.client
      },
      get tools() {
        return live()?.tools
      },
      get toolsMeta() {
        return live()?.toolsMeta
      },
      start: Effect.gen(function* () {
        const selected = yield* input.select
        state.selected = selected

        if (input.config.pool !== false && !unpoolable.has(selected.key) && (yield* join(selected))) return

        if (state.own) yield* state.own.stop
        state.own = yield* ownFor(legacy.has(selected.key) ? "legacy" : undefined)
        yield* state.own.start
      }),
      stop: Effect.gen(function* () {
        if (!state.claim) {
          const own = state.own
          state.own = undefined

          return own ? yield* own.stop : undefined
        }

        yield* clear
        yield* input.events.changed("tools")
        yield* input.events.changed("resources")
      }),
      close: Effect.suspend(() => {
        if (state.claim) return clear
        const own = state.own
        state.own = undefined

        return own ? own.close : Effect.void
      }),
      recovering: (client, request) => {
        const target = state.shared ?? state.own

        return target ? target.recovering(client, request) : request(client)
      },
      pinStream: () =>
        Effect.suspend(() => (state.sharedKey ? RcMap.getOption(slots, state.sharedKey) : Effect.void)).pipe(
          Effect.asVoid,
        ),
    }
  }

  return Service.of({
    connection,
    activeSlotCount: RcMap.keys(slots).pipe(Effect.map((keys) => Array.from(keys).length)),
  })
})

export const layer = (options?: { readonly baseFetch?: FetchLike }) => Layer.effect(Service, make(options))

export const node = LayerNode.make({
  service: Service,
  layer: layer(),
  deps: [
    App.node,
    PlatformNode.childProcessSpawner,
    PlatformNode.fileSystem,
    PlatformNode.path,
    PlatformNode.fetch,
    PlatformNode.secureRandom,
    Secret.node,
    Processes.node,
  ],
})
