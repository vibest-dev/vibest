import type { AuthProvider, FetchLike, Implementation } from "@modelcontextprotocol/client"
import { PlatformNode } from "@vibest/core/effect/platform"
import { Secret } from "@vibest/core/secret/secret"
import { Spill } from "@vibest/core/spill"
import { Layout } from "@vibest/schema/layout"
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
import { FetchHttpClient } from "effect/http"
import { ChildProcessSpawner } from "effect/process"

import { McpConnection } from "./connection.ts"
import { McpSecrets } from "./secrets.ts"

export * as McpPool from "./pool.ts"

export const DEFAULT_GLOBAL_IDLE_TIMEOUT_MS = 180_000
export const DEFAULT_WORKSPACE_IDLE_TIMEOUT_MS = 60_000

export interface Selection {
  readonly key: string
  readonly authProvider: Effect.Effect<AuthProvider | undefined>
}

export interface Input extends Omit<
  McpConnection.Input,
  "spawner" | "secrets" | "fs" | "path" | "fetch" | "endpointLocks"
> {
  readonly select: Effect.Effect<Selection>
}

export interface PooledConnection extends McpConnection.Connection {
  readonly pinStream: () => Effect.Effect<void, never, Scope.Scope>
}

export interface Interface {
  readonly connection: (input: Input) => PooledConnection
  readonly activeSlotCount: Effect.Effect<number>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/McpPool") {}

export const key = (input: {
  readonly config: Mcp.ServerConfig
  readonly cwd?: string | undefined
  readonly credentialId?: string | undefined
  readonly clientInfo?: Implementation | undefined
  readonly mcpEvents?: boolean | undefined
}): string => {
  const config = input.config
  const common = [config.protocol ?? "auto", config.timeout ?? null, input.clientInfo ?? null, input.mcpEvents === true]

  if (config.type === "remote") {
    return JSON.stringify([
      "remote",
      config.url,
      McpSecrets.fingerprintSecret(config.headers),
      McpSecrets.fingerprintSecret(config.bearerToken),
      config.oauth
        ? { ...config.oauth, clientSecret: McpSecrets.fingerprintSecret(config.oauth.clientSecret) }
        : (config.oauth ?? null),
      config.codemode !== false,
      input.credentialId ?? null,
      ...common,
    ])
  }

  return JSON.stringify([
    "local",
    config.command,
    input.cwd ?? null,
    McpSecrets.fingerprintSecret(config.environment),
    ...common,
  ])
}

export const defaultIdleTimeoutMs = (config: Mcp.ServerConfig): number => {
  if (config.idleTimeoutMs !== undefined) return config.idleTimeoutMs

  if (config.type === "local" && config.directory === undefined) return DEFAULT_WORKSPACE_IDLE_TIMEOUT_MS

  return DEFAULT_GLOBAL_IDLE_TIMEOUT_MS
}

interface Holder {
  readonly authProvider: Effect.Effect<AuthProvider | undefined>
  readonly closed: (reason: string) => void
  readonly changed: (kind: McpConnection.Kind) => void
}

type Outcome = "connected" | "private" | McpConnection.Failure

class SlotKey implements Equal.Equal {
  constructor(
    readonly key: string,
    readonly input: Input,
    readonly authProvider: Effect.Effect<AuthProvider | undefined>,
  ) {}

  [Equal.symbol](that: Equal.Equal): boolean {
    return that instanceof SlotKey && that.key === this.key
  }

  [Hash.symbol](): number {
    return Hash.string(this.key)
  }
}

interface Slot {
  readonly connection: McpConnection.Connection
  readonly holders: Set<Holder>
  readonly lock: Semaphore.Semaphore
  readonly outcome: Deferred.Deferred<Outcome>
  connected: boolean
}

interface PooledConnectionState {
  claim: Scope.Closeable | undefined
  holder: Holder | undefined
  shared: McpConnection.Connection | undefined
  sharedKey: SlotKey | undefined
  own: McpConnection.Connection | undefined
  selected: Selection | undefined
}

const idleTimeToLive = (slotKey: SlotKey) => Duration.millis(Math.max(0, defaultIdleTimeoutMs(slotKey.input.config)))

export const make = Effect.fn("McpPool.make")(function* (options?: { readonly baseFetch?: FetchLike }) {
  const run = yield* FiberSet.makeRuntime<never, void, never>()
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const secrets = yield* Secret.Service
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const fetch = yield* FetchHttpClient.Fetch
  const spill = yield* Spill.Service
  const layout = yield* Layout
  const endpointLocks = KeyedMutex.makeUnsafe<string>()
  const unpoolable = new Set<string>()
  const legacy = new Set<string>()

  const connect = (slot: Slot, forget: Effect.Effect<void>) =>
    Effect.gen(function* () {
      yield* slot.connection.start

      if (!slot.connection.client) return
      slot.connected = true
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
    const scope = yield* Effect.scope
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

    const slot: Slot = {
      holders: new Set(),
      lock: Semaphore.makeUnsafe(1),
      outcome: Deferred.makeUnsafe(),
      connected: false,
      connection: McpConnection.make({
        name: input.name,
        config: input.config,
        directory: input.directory,
        vibestHome: input.vibestHome,
        saveStderr: (text) =>
          spill.save({ directory: layout.toolOutput, label: `${input.name}_stderr`, extension: ".txt", content: text }),
        shared: true,
        clientInfo: input.clientInfo,
        mcpEvents: input.mcpEvents,
        authProvider: Effect.suspend(() => (slot.holders.values().next().value ?? slotKey).authProvider),
        baseFetch: input.baseFetch ?? options?.baseFetch,
        fetch,
        fs,
        path,
        spawner,
        secrets,
        scope,
        lock: (effect) => slot.lock.withPermit(effect),
        callbacks: (effect) => {
          run(effect)
        },
        fork: (effect) => {
          run(effect)
        },
        endpointLocks,
        events: {
          connecting: Effect.void,
          connected: Effect.void,
          failed: (failure, answered) =>
            Effect.gen(function* () {
              yield* forget

              if (answered) unpoolable.add(slotKey.key)
              yield* Deferred.succeed(slot.outcome, answered ? "private" : failure)
            }),
          legacy: () =>
            Effect.gen(function* () {
              yield* forget
              unpoolable.add(slotKey.key)
              legacy.add(slotKey.key)
              yield* Deferred.succeed(slot.outcome, "private")
            }),
          settled: Effect.void,
          closed: (reason) =>
            Effect.gen(function* () {
              yield* forget
              const holders = Array.from(slot.holders)
              slot.holders.clear()
              yield* slot.connection.stop

              for (const holder of holders) holder.closed(reason)
            }),
          changed: (kind) =>
            Effect.sync(() => {
              if (slot.connected) {
                for (const holder of slot.holders) holder.changed(kind)
              }
            }),
        },
      }),
    }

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

    const privately = (config: Mcp.ServerConfig) =>
      McpConnection.make({
        ...input,
        config,
        spawner,
        secrets,
        fs,
        path,
        fetch,
        endpointLocks,
        baseFetch: input.baseFetch ?? options?.baseFetch,
        authProvider: Effect.suspend(() => state.selected?.authProvider ?? input.authProvider),
      })

    const configured = privately(input.config)
    const older = privately({ ...input.config, protocol: "legacy" })
    const live = () => state.shared ?? state.own ?? configured

    const current = (holder: Holder, effect: () => Effect.Effect<void>) =>
      input.callbacks(
        Effect.suspend(() => (state.holder === holder ? effect() : Effect.void)).pipe(input.lock, Effect.ignore),
      )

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
        const claim = yield* Scope.fork(input.scope)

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
        return live().client
      },
      get tools() {
        return live().tools
      },
      get toolsMeta() {
        return live().toolsMeta
      },
      get prompts() {
        return live().prompts
      },
      start: Effect.gen(function* () {
        const selected = yield* input.select
        state.selected = selected

        if (input.config.pool !== false && !unpoolable.has(selected.key) && (yield* join(selected))) return
        state.own = legacy.has(selected.key) ? older : configured
        yield* state.own.start
      }),
      stop: Effect.gen(function* () {
        if (!state.claim) return yield* (state.own ?? configured).stop
        yield* clear
        yield* input.events.changed("tools")
        yield* input.events.changed("resources")
        yield* input.events.changed("prompts")
      }),
      refreshTools: () => live().refreshTools(),
      recovering: (client, request) =>
        state.shared ? state.shared.recovering(client, request) : (state.own ?? configured).recovering(client, request),
      catalog: (client) => live().catalog(client),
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
    PlatformNode.childProcessSpawner,
    PlatformNode.fileSystem,
    PlatformNode.path,
    PlatformNode.fetch,
    PlatformNode.layout,
    Secret.node,
    Spill.node,
  ],
})
