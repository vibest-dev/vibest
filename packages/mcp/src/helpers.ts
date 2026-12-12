import crypto from "node:crypto"

import { PrivateFile } from "@vibest/core/effect/private-file"
import { isJsonObject } from "@vibest/schema/json"
import { Mcp as McpSchema } from "@vibest/schema/mcp"
import { SchemaType } from "@vibest/util/schema-type"
import { Effect, Option, Schema, type FileSystem, type Path } from "effect"

import type { McpClient } from "./client.ts"

export const decodeConfigFile = Schema.decodeUnknownOption(McpSchema.ConfigFile)

const PreviousServer = Schema.Struct({
  cwd: Schema.optional(Schema.String),
  timeout: Schema.optional(
    Schema.Struct({
      startup: Schema.optional(Schema.Number),
      catalog: Schema.optional(Schema.Number),
      execution: Schema.optional(Schema.Number),
    }),
  ),
})

const decodeServerConfig = Schema.decodeUnknownOption(McpSchema.ServerConfig)
const decodePreviousServer = Schema.decodeUnknownOption(PreviousServer)
const decodeJson = Schema.decodeUnknownSync(Schema.Json)

const withPrevious = (
  config: McpSchema.ServerConfig,
  previous: typeof PreviousServer.Type | undefined,
): McpSchema.ServerConfig => {
  const { startup, catalog, execution } = previous?.timeout ?? {}

  const timeout = {
    ...(startup !== undefined && { startupMs: startup }),
    ...(catalog !== undefined && { catalogMs: catalog }),
    ...(execution !== undefined && { executionMs: execution }),
    ...config.timeout,
  }

  const withTimeout = { ...config, ...(Object.keys(timeout).length > 0 && { timeout }) }

  return withTimeout.type === "local" && previous?.cwd !== undefined
    ? { directory: previous.cwd, ...withTimeout }
    : withTimeout
}

const decodeServerEntry = (value: Schema.Json): McpSchema.ServerConfig | undefined => {
  const current = Option.getOrUndefined(decodeServerConfig(value))

  if (current === undefined) return undefined

  return withPrevious(current, Option.getOrUndefined(decodePreviousServer(value)))
}

interface JsonRecord {
  [key: string]: Schema.Json
}

const isRecord = (value: Schema.Json): value is JsonRecord => isJsonObject(value)

const shallow = (value: Schema.JsonObject): JsonRecord => {
  const record: JsonRecord = {}

  for (const key of Object.keys(value)) {
    const item = value[key]

    if (item !== undefined) record[key] = item
  }

  return record
}

const configError = (filePath: string, detail: string) =>
  new McpSchema.ConfigError({ message: `${filePath}: ${detail}` })

const parsedFile = (raw: string, filePath: string): JsonRecord => {
  let parsed: Schema.Json

  try {
    parsed = decodeJson(JSON.parse(raw))
  } catch {
    throw configError(filePath, "is not valid JSON")
  }

  if (!isRecord(parsed)) throw configError(filePath, "mcp.json must be a JSON object")

  return shallow(parsed)
}

const serverRecord = (file: JsonRecord, filePath: string): JsonRecord | undefined => {
  if (!Object.hasOwn(file, "mcpServers")) return undefined

  const servers = file.mcpServers

  if (servers === undefined || !isRecord(servers)) throw configError(filePath, "mcpServers must be a JSON object")

  return shallow(servers)
}

const encodedServer = (config: McpSchema.ServerConfig): Schema.Json => decodeJson(JSON.parse(JSON.stringify(config)))

const isForeignLocal = Schema.is(
  Schema.Union([
    Schema.Struct({ command: Schema.String }),
    Schema.Struct({ args: Schema.Json }),
    Schema.Struct({ env: Schema.Json }),
  ]),
)

const isUntypedRemote = Schema.is(Schema.Struct({ url: Schema.String }))

const isTyped = (type: string) => Schema.is(Schema.Struct({ type: Schema.Literal(type) }))

const isLocal = isTyped("local")

const isRemote = isTyped("remote")

const entryProblem = (value: Schema.Json): string => {
  if (isLocal(value))
    return 'is a local server whose fields do not match { "type": "local", "command": ["<program>", ...<args>], "environment": { "<NAME>": "<text>" } }'

  if (isRemote(value))
    return 'is a remote server whose fields do not match { "type": "remote", "url": "<url>", "headers": { "<name>": "<text>" } }'

  if (isForeignLocal(value))
    return 'is written for another tool: vibest takes { "type": "local", "command": ["<program>", ...<args>], "environment": { ... } }, so move args into command and rename env to environment'

  if (isUntypedRemote(value)) return 'needs "type": "remote" beside its url'

  return 'is neither a local server { "type": "local", "command": [...] } nor a remote one { "type": "remote", "url": "..." }'
}

const listedServers = (servers: JsonRecord, filePath: string) => {
  const known: Record<string, McpSchema.ServerConfig> = {}
  const problems: Array<string> = []

  for (const name of Object.keys(servers)) {
    const value = servers[name]

    if (value === undefined) continue

    const decoded = decodeServerEntry(value)

    if (decoded === undefined) problems.push(`${filePath} mcpServers.${name} ${entryProblem(value)}; it is not loaded`)
    else known[name] = decoded
  }

  return { servers: known, problems }
}

export interface ConfigRead {
  readonly servers: Record<string, McpSchema.ServerConfig>
  readonly problems: ReadonlyArray<string>
}

const unreadable = (message: string): ConfigRead => ({ servers: {}, problems: [message] })

const readParsed = (raw: string, filePath: string): ConfigRead => {
  try {
    const servers = serverRecord(parsedFile(raw, filePath), filePath)

    return servers === undefined ? { servers: {}, problems: [] } : listedServers(servers, filePath)
  } catch (cause) {
    return unreadable(cause instanceof McpSchema.ConfigError ? cause.message : `${filePath}: ${String(cause)}`)
  }
}

export const readConfigFile = (fs: FileSystem.FileSystem, filePath: string): Effect.Effect<ConfigRead> =>
  fs.readFileString(filePath).pipe(
    Effect.map((raw) => readParsed(raw, filePath)),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed<ConfigRead>({ servers: {}, problems: [] })),
    Effect.catch((error) => Effect.succeed(unreadable(`${filePath}: ${error.message}`))),
  )

const editConfig = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  configPath: string,
  edit: (file: JsonRecord) => boolean,
): Effect.Effect<boolean, McpSchema.ConfigError> =>
  fs.readFileString(configPath).pipe(
    Effect.map(Option.some),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(Option.none<string>())),
    Effect.mapError((error) => configError(configPath, error.message)),
    Effect.flatMap((raw) =>
      Effect.try({
        try: () => {
          const file = Option.match(raw, {
            onNone: (): JsonRecord => ({}),
            onSome: (text) => parsedFile(text, configPath),
          })

          const write = edit(file)

          return { file, write }
        },
        catch: (cause) =>
          cause instanceof McpSchema.ConfigError
            ? cause
            : configError(configPath, cause instanceof Error ? cause.message : String(cause)),
      }),
    ),
    Effect.flatMap(({ file, write }) =>
      write
        ? PrivateFile.writeAtomic(fs, path, configPath, JSON.stringify(file, null, 2)).pipe(
            Effect.mapError((error) => configError(configPath, error.message)),
            Effect.as(true),
          )
        : Effect.succeed(false),
    ),
  )

export const insertServer = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  configPath: string,
  name: string,
  config: McpSchema.ServerConfig,
): Effect.Effect<void, McpSchema.ConfigError> =>
  editConfig(fs, path, configPath, (file) => {
    const servers = serverRecord(file, configPath) ?? {}

    servers[name] = encodedServer(config)
    file.mcpServers = servers

    return true
  }).pipe(Effect.asVoid)

export const deleteServer = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  configPath: string,
  name: string,
): Effect.Effect<boolean, McpSchema.ConfigError> =>
  editConfig(fs, path, configPath, (file) => {
    const servers = serverRecord(file, configPath)

    if (servers === undefined || !Object.hasOwn(servers, name)) return false

    delete servers[name]
    file.mcpServers = servers

    return true
  })

export const decodeServerName = Schema.decodeUnknownOption(McpSchema.ServerName)

export const parseServerName = (raw: string): Effect.Effect<McpSchema.ServerName, McpSchema.ConfigError> => {
  const decoded = decodeServerName(raw)

  return Option.isSome(decoded)
    ? Effect.succeed(decoded.value)
    : Effect.fail(new McpSchema.ConfigError({ message: `Invalid MCP server name: ${raw}` }))
}

export const toolAllowed = (toolName: string, config: McpSchema.ServerConfig): boolean => {
  if (config.includeTools && config.includeTools.length > 0 && !config.includeTools.includes(toolName)) {
    return false
  }

  if (config.excludeTools && config.excludeTools.includes(toolName)) {
    return false
  }

  return true
}

export const toToolInfo = (server: McpSchema.ServerName, tool: McpClient.Tool): McpSchema.ToolInfo => ({
  server,
  name: tool.name,
  ...(tool.title !== undefined && { title: tool.title }),
  ...(tool.description !== undefined && { description: tool.description }),
  signature: SchemaType.renderToolSignature(tool.inputSchema),
  inputSchema: tool.inputSchema,
  ...(tool.outputSchema !== undefined && { outputSchema: tool.outputSchema }),
  ...(tool.annotations !== undefined && { annotations: tool.annotations }),
})

export const verifySkillDigest = (
  server: string,
  uri: string,
  expectedDigest: string,
  contents: ReadonlyArray<McpSchema.ResourceContent>,
): Effect.Effect<void, McpSchema.ToolCallError> => {
  const normalized = expectedDigest.trim().toLowerCase()

  if (!/^sha256:[0-9a-f]{64}$/.test(normalized)) {
    return Effect.fail(
      new McpSchema.ToolCallError({
        server,
        tool: "resources/read",
        message: `Unsupported skill resource digest format for "${uri}": ${expectedDigest}`,
      }),
    )
  }

  const expectedHex = normalized.slice("sha256:".length)
  const hash = crypto.createHash("sha256")

  for (const item of contents) {
    if (item.text !== undefined) {
      hash.update(Buffer.from(item.text, "utf8"))
    } else if (item.blob !== undefined) {
      hash.update(Buffer.from(item.blob, "base64"))
    }
  }

  const actualHex = hash.digest("hex")
  const matches = crypto.timingSafeEqual(Buffer.from(actualHex, "hex"), Buffer.from(expectedHex, "hex"))

  return matches
    ? Effect.void
    : Effect.fail(
        new McpSchema.ToolCallError({
          server,
          tool: "resources/read",
          message: `SHA-256 digest mismatch for "${uri}": expected sha256:${expectedHex}, got sha256:${actualHex}`,
        }),
      )
}
