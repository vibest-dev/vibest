import type { AuthProvider } from "@modelcontextprotocol/client"
import { Bus } from "@vibest/core/bus"
import { Credential } from "@vibest/core/provider/credential"
import { Secret } from "@vibest/core/secret/secret"
import { Mcp as McpSchema } from "@vibest/schema/mcp"
import { McpEvent } from "@vibest/schema/mcp-event"
import type { KeyedMutex } from "@vibest/util/keyed-mutex"
import { Clock, Effect, type FileSystem, Latch, type Path, type Scope } from "effect"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"
import { ChildProcessSpawner } from "effect/process"

import type { McpClient } from "./client.ts"
import { McpCredential } from "./credential.ts"
import * as Helpers from "./helpers.ts"
import { toolAllowed, toToolInfo } from "./helpers.ts"
import { McpMetadataCache } from "./metadata-cache.ts"
import { McpOAuth } from "./oauth.ts"
import { McpPool } from "./pool.ts"
import { McpSecrets } from "./secrets.ts"
import { McpStdio } from "./stdio.ts"

export interface ServerEntry {
  readonly name: McpSchema.ServerName
  readonly config: McpSchema.ServerConfig
  readonly directory: string
  status: McpSchema.Status
  readonly startup: Latch.Latch
  attempt: { readonly started: number; readonly settled: Latch.Latch } | undefined
  readonly connection: McpPool.PooledConnection
  tagged:
    | { readonly source: ReadonlyArray<McpClient.Tool>; readonly tools: ReadonlyArray<McpSchema.ToolInfo> }
    | undefined
}

export interface EntryContext {
  readonly vibestHome: string
  readonly home: string
  readonly configPath: string
  readonly fs: FileSystem.FileSystem
  readonly path: Path.Path
  readonly bus: Bus.Interface
  readonly authProvider: Effect.Success<typeof entryAuthProvider>
  readonly pool: McpPool.Interface
  readonly credentials: Credential.Interface
  readonly metadataCache: McpMetadataCache.Interface
  readonly servers: Scope.Closeable
  readonly locks: ReturnType<typeof KeyedMutex.makeUnsafe<string>>
  readonly callbacks: (effect: Effect.Effect<void>) => void
  readonly fork: (effect: Effect.Effect<void>) => void
  readonly heldEntries: Map<string, ServerEntry>
  readonly lastStatus: Map<string, McpSchema.Status>
  readonly clientInfo?: { readonly name: string; readonly version: string } | undefined
}

export { readConfigFile } from "./helpers.ts"

export const loadConfiguredServers = (
  ctx: Pick<EntryContext, "fs" | "configPath">,
): Effect.Effect<Record<string, McpSchema.ServerConfig>> =>
  Effect.map(Helpers.readConfigFile(ctx.fs, ctx.configPath), (read) => read.servers)

export const loadConfigProblems = (
  ctx: Pick<EntryContext, "fs" | "configPath">,
): Effect.Effect<ReadonlyArray<string>> =>
  Effect.map(Helpers.readConfigFile(ctx.fs, ctx.configPath), (read) => read.problems)

export const fingerprintFor = (
  home: string,
  config: McpSchema.ServerConfig,
  directory: string,
  credentialId?: string,
): string =>
  McpMetadataCache.computeFingerprint({
    config,
    ...(config.type === "local" && { resolvedCwd: McpStdio.resolveCwd(home, directory, config.directory) }),
    ...(credentialId !== undefined && { credentialId }),
  })

export const emitStatus = (
  ctx: Pick<EntryContext, "bus" | "lastStatus">,
  server: McpSchema.ServerName,
  status: McpSchema.Status,
) =>
  Effect.gen(function* () {
    ctx.lastStatus.set(server, status)
    yield* ctx.bus.publish(McpEvent.StatusChanged, { server, status })
  })

export const serverTools = (entry: ServerEntry): ReadonlyArray<McpSchema.ToolInfo> => {
  const source = entry.connection.tools

  if (!source) return []

  if (entry.tagged?.source !== source) {
    entry.tagged = {
      source,
      tools: source.filter((tool) => toolAllowed(tool.name, entry.config)).map((tool) => toToolInfo(entry.name, tool)),
    }
  }

  return entry.tagged.tools
}

export const cacheTools = (
  ctx: Pick<EntryContext, "home" | "credentials" | "metadataCache">,
  entry: ServerEntry,
): Effect.Effect<ReadonlyArray<McpSchema.ToolInfo>> =>
  Effect.gen(function* () {
    const filtered = serverTools(entry)
    const now = yield* Clock.currentTimeMillis

    const credId =
      entry.config.type === "remote"
        ? (yield* McpCredential.active(ctx.credentials, entry.name, entry.config.url))?.id
        : undefined

    yield* ctx.metadataCache.set(entry.name, entry.config, {
      fingerprint: fingerprintFor(ctx.home, entry.config, entry.directory, credId),
      cachedAt: now,
      ...(entry.connection.toolsMeta?.cacheScope !== undefined && {
        cacheScope: entry.connection.toolsMeta.cacheScope,
      }),
      ...(entry.connection.toolsMeta?.ttlMs !== undefined && { ttlMs: entry.connection.toolsMeta.ttlMs }),
      ...(entry.connection.client?.title !== undefined && { title: entry.connection.client.title }),
      ...(entry.connection.client?.instructions !== undefined && {
        instructions: entry.connection.client.instructions,
      }),
      tools: filtered,
    })

    return filtered
  })

export const cachedToolsFor = (
  ctx: Pick<EntryContext, "home" | "heldEntries" | "credentials" | "metadataCache">,
  name: McpSchema.ServerName,
  config: McpSchema.ServerConfig,
  directory: string,
): Effect.Effect<ReadonlyArray<McpSchema.ToolInfo>> =>
  Effect.gen(function* () {
    const held = ctx.heldEntries.get(name)

    if (held?.connection.tools) return serverTools(held)

    const credId =
      config.type === "remote" ? (yield* McpCredential.active(ctx.credentials, name, config.url))?.id : undefined

    const cached = yield* ctx.metadataCache.get(name, fingerprintFor(ctx.home, config, directory, credId))

    return cached ? cached.tools : []
  })

export const toServerInfo = (
  ctx: Pick<EntryContext, "home" | "heldEntries" | "lastStatus" | "credentials" | "metadataCache">,
  name: McpSchema.ServerName,
  config: McpSchema.ServerConfig,
  directory: string,
  held?: ServerEntry,
): Effect.Effect<McpSchema.ServerInfo> =>
  Effect.gen(function* () {
    const toolsList = yield* cachedToolsFor(ctx, name, config, directory)

    const status: McpSchema.Status = config.disabled
      ? { type: "disabled" }
      : (held?.status ?? ctx.lastStatus.get(name) ?? { type: "idle" })

    return {
      name,
      type: config.type,
      exposure: config.exposure ?? "skill",
      status,
      ...(held?.connection.client?.title !== undefined && { title: held.connection.client.title }),
      ...(held?.connection.client?.instructions !== undefined && {
        instructions: held.connection.client.instructions,
      }),
      ...(held?.connection.client?.capabilities !== undefined && {
        capabilities: held.connection.client.capabilities,
      }),
      toolCount: toolsList.length,
      ...(config.pool !== undefined && { pool: config.pool }),
      ...(config.codemode !== undefined && { codemode: config.codemode }),
      ...(config.disabled !== undefined && { disabled: config.disabled }),
      ...(config.type === "remote" && { url: config.url }),
      ...(config.type === "local" && { command: [...config.command] }),
    }
  })

export const entryAuthProvider = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom
  const fetch = yield* FetchHttpClient.Fetch
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const secrets = yield* Secret.Service
  const credentials = yield* Credential.Service

  return (
    name: McpSchema.ServerName,
    config: McpSchema.ServerConfig,
  ): Effect.Effect<AuthProvider | undefined, never, Scope.Scope> =>
    Effect.gen(function* () {
      if (config.type !== "remote") return undefined

      const customHeaders = yield* McpSecrets.resolveRecord(config.headers, `${name}.headers`).pipe(
        Effect.orElseSucceed(() => config.headers),
      )

      const fetchFn = yield* McpOAuth.loggedFetch({ server: name, serverUrl: config.url, customHeaders })

      return yield* McpOAuth.connectProvider({ server: name, config, fetchFn })
    }).pipe(
      Effect.provideService(Credential.Service, credentials),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
      Effect.provideService(SecureRandom.SecureRandom, random),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(Secret.Service, secrets),
    )
})

export const createServerEntry = (
  ctx: EntryContext,
  name: McpSchema.ServerName,
  config: McpSchema.ServerConfig,
  directory: string,
): ServerEntry => {
  const emitTools = () => ctx.bus.publish(McpEvent.ToolsChanged, { server: name })
  const emitResources = () => ctx.bus.publish(McpEvent.ResourcesChanged, { server: name })

  const entry: ServerEntry = {
    name,
    config,
    directory,
    status: config.disabled ? { type: "disabled" } : { type: "idle" },
    startup: Latch.makeUnsafe(),
    attempt: undefined,
    tagged: undefined,
    connection: ctx.pool.connection({
      name,
      config: config.pool !== false && config.protocol === undefined ? { ...config, protocol: "auto" } : config,
      directory,
      vibestHome: ctx.vibestHome,
      clientInfo: ctx.clientInfo,
      mcpEvents: true,
      authProvider: ctx.authProvider(name, config),
      select: Effect.gen(function* () {
        if (config.type === "remote") {
          const cred = yield* McpCredential.active(ctx.credentials, name, config.url)

          return {
            key: McpPool.key({
              config,
              credentialId: cred?.id,
              clientInfo: ctx.clientInfo,
              mcpEvents: true,
            }),
            authProvider: ctx.authProvider(name, config),
          }
        }

        const resolvedCwd = McpStdio.resolveCwd(ctx.home, directory, config.directory)

        return {
          key: McpPool.key({
            config,
            cwd: resolvedCwd,
            clientInfo: ctx.clientInfo,
            mcpEvents: true,
          }),
          authProvider: Effect.succeed(undefined),
        }
      }),
      scope: ctx.servers,
      lock: ctx.locks.withLock(name),
      callbacks: ctx.callbacks,
      fork: ctx.fork,
      events: {
        connecting: Effect.gen(function* () {
          if (!entry.attempt || entry.status.type !== "pending") {
            entry.attempt = { started: yield* Clock.currentTimeMillis, settled: Latch.makeUnsafe() }
          }

          entry.status = { type: "pending" }
          yield* emitStatus(ctx, name, entry.status)
        }),
        connected: Effect.gen(function* () {
          entry.status = { type: "connected" }
          yield* cacheTools(ctx, entry)
          yield* emitTools()
          yield* emitResources()
          yield* emitStatus(ctx, name, entry.status)
        }),
        failed: (failure) =>
          Effect.gen(function* () {
            entry.status = failure
            yield* emitStatus(ctx, name, entry.status)
          }),
        settled: Effect.suspend(() => {
          const attempt = entry.attempt
          entry.attempt = undefined

          return (attempt ? attempt.settled.open : Effect.void).pipe(Effect.ensuring(entry.startup.open))
        }),
        closed: (reason) =>
          Effect.gen(function* () {
            yield* entry.connection.stop
            entry.status = { type: "failed", error: reason }
            yield* emitStatus(ctx, name, entry.status)
          }),
        changed: (kind) =>
          Effect.gen(function* () {
            if (kind === "tools") {
              if (entry.connection.tools !== undefined) {
                yield* cacheTools(ctx, entry)
              }

              yield* emitTools()
            } else if (kind === "resources") {
              yield* emitResources()
            }
          }),
      },
    }),
  }

  return entry
}
