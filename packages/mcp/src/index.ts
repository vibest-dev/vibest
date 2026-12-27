import type { AuthProvider } from "@modelcontextprotocol/client"
import { Bus } from "@vibest/core/bus"
import { PlatformNode } from "@vibest/core/effect/platform"
import { Integrations } from "@vibest/core/integration/integration"
import { Mcp as CoreMcp } from "@vibest/core/mcp"
import { Credential } from "@vibest/core/provider/credential"
import { Secret } from "@vibest/core/secret/secret"
import { Layout } from "@vibest/schema/layout"
import { Mcp as McpSchema } from "@vibest/schema/mcp"
import { McpEvent } from "@vibest/schema/mcp-event"
import { KeyedMutex } from "@vibest/util/keyed-mutex"
import { LayerNode } from "@vibest/util/layer-node"
import {
  Clock,
  Context,
  Effect,
  Fiber,
  FileSystem,
  Latch,
  Layer,
  Option,
  Path,
  Scope,
  Semaphore,
  Stream,
  type Schema,
} from "effect"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"
import { ChildProcessSpawner } from "effect/process"

import type { McpClient } from "./client.ts"
import { McpCredential } from "./credential.ts"
import {
  decodeServerName,
  deleteServer,
  insertServer,
  parseServerName,
  readConfigFile,
  toolAllowed,
  toToolInfo,
  verifySkillDigest,
} from "./helpers.ts"
import { McpMetadataCache } from "./metadata-cache.ts"
import { McpOAuthCallback } from "./oauth-callback.ts"
import { McpOAuth } from "./oauth.ts"
import { McpPool } from "./pool.ts"
import { McpSecrets } from "./secrets.ts"
import { McpStdio } from "./stdio.ts"

export * as Mcp from "./index.ts"

export { McpClient } from "./client.ts"

export { McpCredential } from "./credential.ts"

export * from "./errors.ts"

export { McpMetadataCache } from "./metadata-cache.ts"

export { NpxResolver } from "./npx-resolver.ts"

export { McpOAuth } from "./oauth.ts"

export { McpPool } from "./pool.ts"

export { McpSecrets } from "./secrets.ts"

export { McpStdio } from "./stdio.ts"

const STARTUP_GRACE_MS = 2_000

export interface Options {
  readonly clientInfo?: { readonly name: string; readonly version: string } | undefined
}

interface ServerEntry {
  readonly name: McpSchema.ServerName
  readonly config: McpSchema.ServerConfig
  readonly directory: string
  status: McpSchema.Status
  attempt: { readonly started: number; readonly settled: Latch.Latch } | undefined
  readonly connection: McpPool.PooledConnection
  tagged:
    | { readonly source: ReadonlyArray<McpClient.Tool>; readonly tools: ReadonlyArray<McpSchema.ToolInfo> }
    | undefined
}

type LiveClient = NonNullable<ServerEntry["connection"]["client"]>

type AuthServices =
  | Credential.Service
  | SecureRandom.SecureRandom
  | ChildProcessSpawner.ChildProcessSpawner
  | Secret.Service

const toolCallError = (server: string, tool: string) => (error: { readonly message: string }) =>
  new McpSchema.ToolCallError({ server, tool, message: error.message })

const enabled = (entry: ServerEntry, server: string, tool: string): Effect.Effect<void, McpSchema.ToolCallError> =>
  entry.config.disabled
    ? Effect.fail(toolCallError(server, tool)({ message: `MCP server "${server}" is disabled` }))
    : Effect.void

const connected = (
  entry: ServerEntry,
  server: string,
  tool: string,
): Effect.Effect<LiveClient, McpSchema.ToolCallError> => {
  const client = entry.connection.client

  return client
    ? Effect.succeed(client)
    : Effect.fail(toolCallError(server, tool)({ message: `MCP server "${server}" is not connected` }))
}

const usable = (
  entry: ServerEntry,
  server: string,
  tool: string,
): Effect.Effect<LiveClient, McpSchema.ToolCallError | McpSchema.AuthError> =>
  Effect.gen(function* () {
    yield* enabled(entry, server, tool)
    const client = entry.connection.client

    if (client) return client

    if (entry.status.type === "needs_auth") {
      return yield* new McpSchema.AuthError({
        server,
        message: entry.status.error,
        ...(entry.status.requiredScope !== undefined && { requiredScope: entry.status.requiredScope }),
      })
    }

    const reason = entry.status.type === "failed" ? entry.status.error : "not connected"

    return yield* toolCallError(server, tool)({ message: `MCP server "${server}" failed to connect: ${reason}` })
  })

const serverTools = (entry: ServerEntry): ReadonlyArray<McpSchema.ToolInfo> => {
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

export const make = Effect.fn("Mcp.make")(function* (options?: Options) {
  const layout = yield* Layout
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const bus = yield* Bus.Service
  const pool = yield* McpPool.Service
  const credentials = yield* Credential.Service
  const integrations = yield* Integrations.Service
  const metadataCache = yield* McpMetadataCache.Service
  const homeDir = yield* McpStdio.home
  const root = yield* Effect.scope
  const authorize = yield* McpOAuth.makeAuthorizer()

  const authServices = Context.pick(
    Credential.Service,
    FetchHttpClient.Fetch,
    SecureRandom.SecureRandom,
    ChildProcessSpawner.ChildProcessSpawner,
    Secret.Service,
  )(yield* Effect.context<AuthServices>())

  const locks = KeyedMutex.makeUnsafe<string>()
  const reconcileLock = Semaphore.makeUnsafe(1)
  const configPath = layout.mcpConfig
  const heldEntries = new Map<string, ServerEntry>()
  const lastStatus = new Map<string, McpSchema.Status>()

  yield* Scope.addFinalizer(
    root,
    Effect.forEach(heldEntries.values(), (entry) => entry.connection.close, {
      concurrency: "unbounded",
      discard: true,
    }).pipe(Effect.andThen(Effect.sync(() => heldEntries.clear()))),
  )

  const authProvider = (
    name: McpSchema.ServerName,
    config: McpSchema.ServerConfig,
  ): Effect.Effect<AuthProvider | undefined, never, Scope.Scope> =>
    config.type !== "remote"
      ? Effect.succeed(undefined)
      : Effect.gen(function* () {
          const customHeaders = yield* McpSecrets.resolveRecord(config.headers, `${name}.headers`).pipe(
            Effect.orElseSucceed(() => config.headers),
          )

          const fetchFn = yield* McpOAuth.loggedFetch({ server: name, serverUrl: config.url, customHeaders })

          return yield* McpOAuth.connectProvider({ server: name, config, fetchFn })
        }).pipe(Effect.provide(authServices))

  const loadConfig = readConfigFile(fs, configPath)
  const loadConfiguredServers = Effect.map(loadConfig, (read) => read.servers)

  const credentialIdOf = (name: McpSchema.ServerName, config: McpSchema.ServerConfig) =>
    config.type === "remote"
      ? Effect.map(McpCredential.active(credentials, name, config.url), (cred) => cred?.id)
      : Effect.succeed(undefined)

  const fingerprintFor = (name: McpSchema.ServerName, config: McpSchema.ServerConfig, directory: string) =>
    Effect.map(credentialIdOf(name, config), (credentialId) =>
      McpMetadataCache.computeFingerprint({
        config,
        ...(config.type === "local" && { resolvedCwd: McpStdio.resolveCwd(homeDir, directory, config.directory) }),
        ...(credentialId !== undefined && { credentialId }),
      }),
    )

  const emitStatus = (server: McpSchema.ServerName, status: McpSchema.Status) =>
    Effect.gen(function* () {
      lastStatus.set(server, status)
      yield* bus.publish(McpEvent.StatusChanged, { server, status })
    })

  const cacheTools = (entry: ServerEntry): Effect.Effect<ReadonlyArray<McpSchema.ToolInfo>> =>
    Effect.gen(function* () {
      const filtered = serverTools(entry)
      const now = yield* Clock.currentTimeMillis
      const fingerprint = yield* fingerprintFor(entry.name, entry.config, entry.directory)

      yield* metadataCache.set(entry.name, entry.config, {
        fingerprint,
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

  const cachedToolsFor = (
    name: McpSchema.ServerName,
    config: McpSchema.ServerConfig,
    directory: string,
  ): Effect.Effect<ReadonlyArray<McpSchema.ToolInfo>> =>
    Effect.gen(function* () {
      const held = heldEntries.get(name)

      if (held?.connection.tools) return serverTools(held)

      const cached = yield* metadataCache.get(name, yield* fingerprintFor(name, config, directory))

      return cached ? cached.tools : []
    })

  const toServerInfo = (
    name: McpSchema.ServerName,
    config: McpSchema.ServerConfig,
    directory: string,
    held?: ServerEntry,
  ): Effect.Effect<McpSchema.ServerInfo> =>
    Effect.gen(function* () {
      const toolsList = yield* cachedToolsFor(name, config, directory)

      const status: McpSchema.Status = config.disabled
        ? { type: "disabled" }
        : (held?.status ?? lastStatus.get(name) ?? { type: "idle" })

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

  const createServerEntry = (
    name: McpSchema.ServerName,
    config: McpSchema.ServerConfig,
    directory: string,
  ): ServerEntry => {
    const emitTools = () => bus.publish(McpEvent.ToolsChanged, { server: name })
    const emitResources = () => bus.publish(McpEvent.ResourcesChanged, { server: name })

    const entry: ServerEntry = {
      name,
      config,
      directory,
      status: config.disabled ? { type: "disabled" } : { type: "idle" },
      attempt: undefined,
      tagged: undefined,
      connection: pool.connection({
        name,
        config: config.pool !== false && config.protocol === undefined ? { ...config, protocol: "auto" } : config,
        directory,
        clientInfo: options?.clientInfo,
        mcpEvents: true,
        select: Effect.gen(function* () {
          if (config.type === "remote") {
            const credentialId = yield* credentialIdOf(name, config)

            return {
              key: McpPool.key({
                config,
                credentialId,
                clientInfo: options?.clientInfo,
                mcpEvents: true,
              }),
              authProvider: authProvider(name, config),
            }
          }

          return {
            key: McpPool.key({
              config,
              cwd: McpStdio.resolveCwd(homeDir, directory, config.directory),
              clientInfo: options?.clientInfo,
              mcpEvents: true,
            }),
            authProvider: Effect.succeed(undefined),
          }
        }),
        lock: locks.withLock(name),
        events: {
          connecting: Effect.gen(function* () {
            if (!entry.attempt || entry.status.type !== "pending") {
              entry.attempt = { started: yield* Clock.currentTimeMillis, settled: Latch.makeUnsafe() }
            }

            entry.status = { type: "pending" }
            yield* emitStatus(name, entry.status)
          }),
          connected: Effect.gen(function* () {
            entry.status = { type: "connected" }
            yield* cacheTools(entry)
            yield* emitTools()
            yield* emitResources()
            yield* emitStatus(name, entry.status)
          }),
          failed: (failure) =>
            Effect.gen(function* () {
              entry.status = failure
              yield* emitStatus(name, entry.status)
            }),
          settled: Effect.suspend(() => {
            const attempt = entry.attempt
            entry.attempt = undefined

            return attempt ? attempt.settled.open : Effect.void
          }),
          closed: (reason) =>
            Effect.gen(function* () {
              yield* entry.connection.stop
              entry.status = { type: "failed", error: reason }
              yield* emitStatus(name, entry.status)
            }),
          changed: (kind) =>
            Effect.gen(function* () {
              if (kind === "tools") {
                if (entry.connection.tools !== undefined) {
                  yield* cacheTools(entry)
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

  const signsIn = (config: McpSchema.ServerConfig): config is McpSchema.RemoteServerConfig =>
    config.type === "remote" && config.oauth !== false && config.bearerToken === undefined && URL.canParse(config.url)

  yield* integrations.register(
    loadConfiguredServers.pipe(
      Effect.map((configured) =>
        Object.entries(configured).flatMap(([name, config]) => {
          if (!signsIn(config)) return []
          const id = McpCredential.integrationID(name, config.url)

          return [
            {
              id,
              name,
              metadata: { source: "mcp", server: name },
              methods: [{ id: McpCredential.methodID(name, config.url), type: "oauth" as const, label: "OAuth" }],
              authorize: authorize(name, config),
            },
          ]
        }),
      ),
    ),
  )

  const transition = <E>(effect: Effect.Effect<void, E>) =>
    Effect.forkIn(effect, root, { startImmediately: true }).pipe(Effect.flatMap(Fiber.join))

  const resolveConfigured = Effect.fn("Mcp.resolveConfigured")(function* (
    rawServer: string,
  ): Effect.fn.Return<
    { readonly name: McpSchema.ServerName; readonly config: McpSchema.ServerConfig; readonly directory: string },
    McpSchema.McpServerNotFound
  > {
    const configured = yield* loadConfiguredServers
    const config = configured[rawServer]

    if (!config) {
      return yield* new McpSchema.McpServerNotFound({
        server: rawServer,
        message: `MCP server not found: ${rawServer}`,
      })
    }

    const decoded = decodeServerName(rawServer)

    if (Option.isNone(decoded)) {
      return yield* new McpSchema.McpServerNotFound({
        server: rawServer,
        message: `Invalid MCP server name: ${rawServer}`,
      })
    }

    return { name: decoded.value, config, directory: layout.home }
  })

  const acquireActiveEntry = (
    rawServer: string,
  ): Effect.Effect<ServerEntry, McpSchema.McpServerNotFound, Scope.Scope> =>
    Effect.gen(function* () {
      const resolved = yield* resolveConfigured(rawServer)
      const held = heldEntries.get(rawServer)

      if (held && JSON.stringify(held.config) === JSON.stringify(resolved.config)) {
        if (!held.config.disabled && !held.connection.client) {
          yield* transition(held.connection.start.pipe(locks.withLock(rawServer)))
        }

        return held
      }

      return yield* Effect.acquireRelease(
        Effect.gen(function* () {
          const ephemeral = createServerEntry(resolved.name, resolved.config, resolved.directory)

          if (!ephemeral.config.disabled) {
            yield* transition(ephemeral.connection.start.pipe(locks.withLock(rawServer)))
          }

          return ephemeral
        }),
        (ephemeral) =>
          transition(
            ephemeral.connection.stop.pipe(
              locks.withLock(rawServer),
              Effect.andThen(
                Effect.sync(() => {
                  if (!heldEntries.has(rawServer) && !ephemeral.config.disabled) {
                    lastStatus.set(rawServer, { type: "idle" })
                  }
                }),
              ),
            ),
          ).pipe(Effect.ignore),
      )
    })

  const withActiveEntry = <A, E>(
    rawServer: string,
    run: (entry: ServerEntry) => Effect.Effect<A, E>,
  ): Effect.Effect<A, E | McpSchema.McpServerNotFound> =>
    Effect.scoped(acquireActiveEntry(rawServer).pipe(Effect.flatMap(run)))

  const awaitStartup = Effect.fn("Mcp.awaitStartup")(function* () {
    const now = yield* Clock.currentTimeMillis

    yield* Effect.all(
      Array.from(heldEntries.values()).flatMap((entry) => {
        if (entry.status.type !== "pending" || !entry.attempt) return []
        const remaining = entry.attempt.started + STARTUP_GRACE_MS - now

        return remaining > 0 ? [entry.attempt.settled.await.pipe(Effect.raceFirst(Effect.sleep(remaining)))] : []
      }),
      { concurrency: "unbounded", discard: true },
    )
  })

  const list = Effect.fn("Mcp.list")(function* (): Effect.fn.Return<ReadonlyArray<McpSchema.ServerInfo>> {
    yield* awaitStartup()
    const dir = layout.home
    const configured = yield* loadConfiguredServers
    const infos: Array<McpSchema.ServerInfo> = []

    for (const rawName of Object.keys(configured).toSorted()) {
      const config = configured[rawName]
      const decoded = decodeServerName(rawName)

      if (!config || Option.isNone(decoded)) continue
      infos.push(yield* toServerInfo(decoded.value, config, dir, heldEntries.get(rawName)))
    }

    return infos
  })

  const add = Effect.fn("Mcp.add")(function* (
    rawServer: string,
    config: McpSchema.ServerConfig,
  ): Effect.fn.Return<McpSchema.ServerInfo, McpSchema.ConfigError> {
    const name = yield* parseServerName(rawServer)

    yield* reconcileLock.withPermit(
      Effect.gen(function* () {
        yield* insertServer(fs, path, configPath, name, config)
        yield* metadataCache.invalidate(name)

        yield* transition(
          Effect.gen(function* () {
            const oldHeld = heldEntries.get(name)

            if (oldHeld) {
              yield* oldHeld.connection.stop
              heldEntries.delete(name)
            }

            lastStatus.set(name, config.disabled ? { type: "disabled" } : { type: "idle" })
          }).pipe(locks.withLock(name)),
        )
      }),
    )

    return yield* toServerInfo(name, config, layout.home)
  })

  const remove = Effect.fn("Mcp.remove")(function* (
    rawServer: string,
  ): Effect.fn.Return<void, McpSchema.McpServerNotFound | McpSchema.ConfigError> {
    yield* reconcileLock.withPermit(
      Effect.gen(function* () {
        const removed = yield* deleteServer(fs, path, configPath, rawServer)

        if (!removed) {
          return yield* new McpSchema.McpServerNotFound({
            server: rawServer,
            message: `MCP server not found: ${rawServer}`,
          })
        }

        yield* metadataCache.invalidate(rawServer)

        yield* transition(
          Effect.gen(function* () {
            lastStatus.delete(rawServer)
            const held = heldEntries.get(rawServer)

            if (held) {
              yield* held.connection.stop
              heldEntries.delete(rawServer)
            }
          }).pipe(locks.withLock(rawServer)),
        )
      }),
    )
  })

  const connect = Effect.fn("Mcp.connect")(function* (
    rawServer: string,
  ): Effect.fn.Return<McpSchema.ServerInfo, McpSchema.McpServerNotFound> {
    const resolved = yield* resolveConfigured(rawServer)

    yield* transition(
      Effect.gen(function* () {
        let entry = heldEntries.get(rawServer)

        if (!entry || JSON.stringify(entry.config) !== JSON.stringify(resolved.config)) {
          if (entry) yield* entry.connection.stop
          entry = createServerEntry(resolved.name, resolved.config, resolved.directory)
          heldEntries.set(rawServer, entry)
        } else if (!entry.config.disabled && !entry.connection.client) {
          yield* entry.connection.stop
        }

        if (!entry.config.disabled && !entry.connection.client) {
          yield* entry.connection.start
        }
      }).pipe(locks.withLock(rawServer)),
    )

    const current = heldEntries.get(rawServer)

    return yield* toServerInfo(resolved.name, resolved.config, resolved.directory, current)
  })

  const disconnect = Effect.fn("Mcp.disconnect")(function* (
    rawServer: string,
  ): Effect.fn.Return<void, McpSchema.McpServerNotFound> {
    const resolved = yield* resolveConfigured(rawServer)

    yield* transition(
      Effect.gen(function* () {
        const held = heldEntries.get(rawServer)

        if (held) {
          yield* held.connection.stop
          heldEntries.delete(rawServer)
        }

        const nextStatus: McpSchema.Status = resolved.config.disabled ? { type: "disabled" } : { type: "idle" }
        yield* emitStatus(resolved.name, nextStatus)
      }).pipe(locks.withLock(rawServer)),
    )
  })

  const tools = Effect.fn("Mcp.tools")(function* (
    rawServer?: string,
  ): Effect.fn.Return<ReadonlyArray<McpSchema.ToolInfo>, McpSchema.McpServerNotFound> {
    if (rawServer !== undefined) {
      const resolved = yield* resolveConfigured(rawServer)
      const cached = yield* cachedToolsFor(resolved.name, resolved.config, resolved.directory)

      if (cached.length > 0 || resolved.config.disabled) return cached

      return yield* withActiveEntry(rawServer, (entry) => Effect.succeed(serverTools(entry)))
    }

    const configured = yield* loadConfiguredServers
    const all: Array<McpSchema.ToolInfo> = []

    for (const rawName of Object.keys(configured).toSorted()) {
      const config = configured[rawName]
      const decoded = decodeServerName(rawName)

      if (!config || config.disabled || Option.isNone(decoded)) continue
      const items = yield* cachedToolsFor(decoded.value, config, layout.home)
      all.push(...items)
    }

    return all
  })

  const search = Effect.fn("Mcp.search")(function* (
    query: string,
  ): Effect.fn.Return<ReadonlyArray<McpSchema.ToolInfo>> {
    const needle = query.trim().toLowerCase()
    const all = yield* tools().pipe(Effect.orElseSucceed(() => []))

    if (!needle) return all

    return all.filter(
      (tool) =>
        tool.name.toLowerCase().includes(needle) ||
        tool.server.toLowerCase().includes(needle) ||
        (tool.description?.toLowerCase().includes(needle) ?? false),
    )
  })

  const describe = Effect.fn("Mcp.describe")(function* (
    rawServer: string,
    toolName: string,
  ): Effect.fn.Return<McpSchema.ToolInfo, McpSchema.McpServerNotFound | McpSchema.McpToolNotFound> {
    const listItems = yield* tools(rawServer)
    const found = listItems.find((item) => item.name === toolName)

    if (!found) {
      return yield* new McpSchema.McpToolNotFound({
        server: rawServer,
        tool: toolName,
        message: `MCP tool "${toolName}" not found on server "${rawServer}"`,
      })
    }

    return found
  })

  const call = Effect.fn("Mcp.call")(function* (input: {
    readonly server: string
    readonly tool: string
    readonly args?: Schema.JsonObject | undefined
  }): Effect.fn.Return<
    McpSchema.CallResult,
    McpSchema.McpServerNotFound | McpSchema.ToolCallError | McpSchema.AuthError
  > {
    return yield* withActiveEntry(input.server, (entry) =>
      usable(entry, input.server, input.tool).pipe(
        Effect.flatMap((client) =>
          entry.connection
            .recovering(client, (liveClient) => liveClient.callTool({ name: input.tool, args: input.args }))
            .pipe(Effect.mapError(toolCallError(input.server, input.tool))),
        ),
      ),
    )
  })

  const events = Effect.fn("Mcp.events")(function* (
    rawServer: string,
  ): Effect.fn.Return<ReadonlyArray<McpSchema.EventType>, McpSchema.McpServerNotFound | McpSchema.ToolCallError> {
    return yield* withActiveEntry(rawServer, (entry) =>
      Effect.gen(function* () {
        const client = yield* connected(entry, rawServer, "events/list")

        if (!client.events) return []

        return yield* client.events.list().pipe(Effect.mapError(toolCallError(rawServer, "events/list")))
      }),
    )
  })

  const eventStream = (input: {
    readonly server: string
    readonly name: string
    readonly arguments?: Schema.JsonObject | undefined
    readonly cursor?: string | null | undefined
    readonly maxAgeMs?: number | undefined
  }): Stream.Stream<McpSchema.EventMessage, McpSchema.McpServerNotFound | McpSchema.ToolCallError> =>
    Stream.unwrap(
      Effect.gen(function* () {
        const entry = yield* acquireActiveEntry(input.server)

        yield* enabled(entry, input.server, "events/stream")
        const client = yield* connected(entry, input.server, "events/stream")

        if (!client.events) {
          return yield* toolCallError(
            input.server,
            "events/stream",
          )({ message: `MCP server "${input.server}" does not advertise io.modelcontextprotocol/events` })
        }

        yield* entry.connection.pinStream()

        return client.events
          .stream({
            name: input.name,
            ...(input.arguments !== undefined && { arguments: input.arguments }),
            ...(input.cursor !== undefined && { cursor: input.cursor }),
            ...(input.maxAgeMs !== undefined && { maxAgeMs: input.maxAgeMs }),
          })
          .pipe(Stream.mapError(toolCallError(input.server, "events/stream")))
      }),
    )

  const skills = Effect.fn("Mcp.skills")(function* (
    rawServer: string,
  ): Effect.fn.Return<ReadonlyArray<McpSchema.SkillEntry>, McpSchema.McpServerNotFound | McpSchema.ToolCallError> {
    return yield* withActiveEntry(rawServer, (entry) =>
      Effect.gen(function* () {
        const client = yield* connected(entry, rawServer, "skills/list")

        if (!client.skills) return []

        return yield* client.skills.list().pipe(Effect.mapError(toolCallError(rawServer, "skills/list")))
      }),
    )
  })

  const read = Effect.fn("Mcp.read")(function* (input: {
    readonly server: string
    readonly uri: string
  }): Effect.fn.Return<
    McpSchema.ReadResourceResult,
    McpSchema.McpServerNotFound | McpSchema.ToolCallError | McpSchema.AuthError
  > {
    return yield* withActiveEntry(input.server, (entry) =>
      Effect.gen(function* () {
        const client = yield* usable(entry, input.server, "resources/read")

        let expectedDigest: string | undefined

        if (client.skills && input.uri.startsWith("skill://")) {
          const advertisedSkills = yield* client.skills.list().pipe(Effect.orElseSucceed(() => []))

          for (const skill of advertisedSkills) {
            const match = skill.resources.find((resource) => resource.uri === input.uri)

            if (match?.digest !== undefined) {
              expectedDigest = match.digest
              break
            }
          }
        }

        const raw = yield* entry.connection
          .recovering(client, (liveClient) => liveClient.readResource({ uri: input.uri }))
          .pipe(Effect.mapError(toolCallError(input.server, "resources/read")))

        if (!raw || raw.contents.length === 0) {
          return yield* toolCallError(
            input.server,
            "resources/read",
          )({ message: `MCP resource not found: ${input.uri}` })
        }

        const contents: Array<McpSchema.ResourceContent> = raw.contents.map((item) => ({
          uri: item.uri,
          ...(item.mimeType !== undefined && { mimeType: item.mimeType }),
          ...("text" in item && item.text !== undefined && { text: item.text }),
          ...("blob" in item && item.blob !== undefined && { blob: item.blob }),
        }))

        if (expectedDigest !== undefined) {
          yield* verifySkillDigest(input.server, input.uri, expectedDigest, contents)
        }

        return { uri: input.uri, contents }
      }),
    )
  })

  return CoreMcp.Service.of({
    awaitStartup,
    list,
    configProblems: Effect.map(loadConfig, (read) => read.problems),
    add,
    remove,
    connect,
    disconnect,
    tools,
    search,
    describe,
    call,
    events,
    eventStream,
    skills,
    read,
  })
})

export const layer = (options?: Options) => Layer.effect(CoreMcp.Service, make(options))

export const node = LayerNode.make({
  service: CoreMcp.Service,
  layer: layer(),
  deps: [
    PlatformNode.layout,
    PlatformNode.fileSystem,
    PlatformNode.path,
    PlatformNode.childProcessSpawner,
    PlatformNode.fetch,
    PlatformNode.secureRandom,
    Bus.node,
    McpPool.node,
    Credential.node,
    Secret.node,
    Integrations.node,
    McpMetadataCache.node,
    McpOAuthCallback.node,
  ],
})
