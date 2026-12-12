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
const decodeString = Schema.decodeUnknownSync(Schema.String)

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

export interface ConfigDocument {
  readonly known: Readonly<Record<string, McpSchema.ServerConfig>>
  readonly preserved: ReadonlyMap<string, string>
  readonly order: ReadonlyArray<string>
}

const emptyDocument = (): ConfigDocument => ({ known: {}, preserved: new Map(), order: [] })

const unreadable = (filePath: string, detail: string): never => {
  throw new McpSchema.ConfigError({ message: `${filePath}: ${detail}` })
}

const skipWs = (raw: string, index: number): number => {
  let i = index

  while (raw[i] === " " || raw[i] === "\n" || raw[i] === "\r" || raw[i] === "\t") i++

  return i
}

const isDigit = (char: string | undefined): char is string => char !== undefined && char >= "0" && char <= "9"

const scanString = (raw: string, index: number, filePath: string): number => {
  let i = index + 1

  while (i < raw.length) {
    const char = raw[i]

    if (char === '"') return i + 1

    if (char === "\\") {
      i += 2
      continue
    }

    i++
  }

  return unreadable(filePath, "a string in mcp.json is not closed")
}

const scanLiteral = (raw: string, index: number, filePath: string): number => {
  if (raw.startsWith("true", index)) return index + 4

  if (raw.startsWith("false", index)) return index + 5

  if (raw.startsWith("null", index)) return index + 4

  let i = index

  if (raw[i] === "-") i++

  if (raw[i] === "0") i++
  else if (isDigit(raw[i])) while (isDigit(raw[i])) i++
  else return unreadable(filePath, "expected a JSON value")

  if (raw[i] === ".") {
    i++

    if (!isDigit(raw[i])) return unreadable(filePath, "expected a digit after the decimal point")

    while (isDigit(raw[i])) i++
  }

  if (raw[i] === "e" || raw[i] === "E") {
    i++

    if (raw[i] === "+" || raw[i] === "-") i++

    if (!isDigit(raw[i])) return unreadable(filePath, "expected an exponent")

    while (isDigit(raw[i])) i++
  }

  return i
}

const scanValue = (raw: string, index: number, filePath: string): number => {
  const start = skipWs(raw, index)
  const char = raw[start]

  if (char === '"') return scanString(raw, start, filePath)

  if (char === "{") return scanContainer(raw, start, "}", filePath)

  if (char === "[") return scanContainer(raw, start, "]", filePath)

  if (char === undefined) return unreadable(filePath, "expected a JSON value")

  return scanLiteral(raw, start, filePath)
}

const scanContainer = (raw: string, index: number, close: "}" | "]", filePath: string): number => {
  const object = close === "}"
  let i = index + 1
  let first = true

  while (i < raw.length) {
    i = skipWs(raw, i)

    if (raw[i] === close) return i + 1

    if (!first) {
      if (raw[i] !== ",") return unreadable(filePath, `expected ',' or '${close}'`)

      i = skipWs(raw, i + 1)

      if (raw[i] === close) return unreadable(filePath, "JSON does not allow a trailing comma")
    }

    first = false

    if (object) {
      if (raw[i] !== '"') return unreadable(filePath, "expected a property name")

      const keyEnd = scanString(raw, i, filePath)

      i = skipWs(raw, keyEnd)

      if (raw[i] !== ":") return unreadable(filePath, "expected ':'")

      i = scanValue(raw, i + 1, filePath)
    } else {
      i = scanValue(raw, i, filePath)
    }
  }

  return unreadable(filePath, "expected the end of a JSON value")
}

const jsonKey = (raw: string, start: number, end: number): string => decodeString(JSON.parse(raw.slice(start, end)))

const scanServerObject = (raw: string, index: number, filePath: string) => {
  const order: Array<string> = []
  const spans = new Map<string, string>()
  let i = index + 1
  let first = true

  while (i < raw.length) {
    i = skipWs(raw, i)

    if (raw[i] === "}") return { order, spans, end: i + 1 }

    if (!first) {
      if (raw[i] !== ",") return unreadable(filePath, "expected ',' or '}'")

      i = skipWs(raw, i + 1)

      if (raw[i] === "}") return unreadable(filePath, "JSON does not allow a trailing comma")
    }

    first = false

    if (raw[i] !== '"') return unreadable(filePath, "expected a server name")

    const keyEnd = scanString(raw, i, filePath)
    const name = jsonKey(raw, i, keyEnd)

    i = skipWs(raw, keyEnd)

    if (raw[i] !== ":") return unreadable(filePath, "expected ':'")

    const valueStart = skipWs(raw, i + 1)
    const valueEnd = scanValue(raw, valueStart, filePath)

    if (!spans.has(name)) order.push(name)

    spans.set(name, raw.slice(valueStart, valueEnd))
    i = valueEnd
  }

  return unreadable(filePath, "expected the end of mcpServers")
}

const locateServers = (raw: string, filePath: string) => {
  let i = skipWs(raw, 0)

  if (raw[i] !== "{") return unreadable(filePath, "mcp.json must be a JSON object")

  i++

  let first = true
  let found: { readonly order: ReadonlyArray<string>; readonly spans: ReadonlyMap<string, string> } | undefined

  while (i < raw.length) {
    i = skipWs(raw, i)

    if (raw[i] === "}") {
      if (skipWs(raw, i + 1) !== raw.length) return unreadable(filePath, "mcp.json has trailing text")

      return found ?? { order: [], spans: new Map() }
    }

    if (!first) {
      if (raw[i] !== ",") return unreadable(filePath, "expected ',' or '}'")

      i = skipWs(raw, i + 1)

      if (raw[i] === "}") return unreadable(filePath, "JSON does not allow a trailing comma")
    }

    first = false

    if (raw[i] !== '"') return unreadable(filePath, "expected a property name")

    const keyEnd = scanString(raw, i, filePath)
    const key = jsonKey(raw, i, keyEnd)

    i = skipWs(raw, keyEnd)

    if (raw[i] !== ":") return unreadable(filePath, "expected ':'")

    const valueStart = skipWs(raw, i + 1)

    if (key !== "mcpServers") {
      return unreadable(filePath, `"${key}" is not part of the server list, so the file was not changed`)
    }

    if (raw[valueStart] !== "{") return unreadable(filePath, "mcpServers must be a JSON object")

    const scanned = scanServerObject(raw, valueStart, filePath)

    found = { order: scanned.order, spans: scanned.spans }
    i = scanned.end
  }

  return unreadable(filePath, "expected the end of mcp.json")
}

const parseDocument = (raw: string, filePath: string): ConfigDocument => {
  const parsed = decodeJson(JSON.parse(raw))

  if (!isJsonObject(parsed)) return unreadable(filePath, "mcp.json must be a JSON object")

  const located = locateServers(raw, filePath)
  const servers = parsed.mcpServers

  if (servers === undefined) {
    if (located.order.length !== 0) {
      return unreadable(filePath, "the server list could not be read in full, so the file was not changed")
    }

    return emptyDocument()
  }

  if (!isJsonObject(servers)) return unreadable(filePath, "mcpServers must be a JSON object")

  const keys = Object.keys(servers)

  if (keys.length !== located.order.length || keys.some((key, index) => key !== located.order[index])) {
    return unreadable(filePath, "the server list could not be read in full, so the file was not changed")
  }

  const known: Record<string, McpSchema.ServerConfig> = {}
  const preserved = new Map<string, string>()

  for (const name of located.order) {
    const value = servers[name]

    if (value === undefined) {
      return unreadable(filePath, "the server list could not be read in full, so the file was not changed")
    }

    const decoded = decodeServerEntry(value)

    if (decoded !== undefined) {
      known[name] = decoded
      continue
    }

    const slice = located.spans.get(name)

    if (slice === undefined) {
      return unreadable(filePath, "the server list could not be read in full, so the file was not changed")
    }

    preserved.set(name, slice)
  }

  return { known, preserved, order: located.order }
}

export const readConfigDocument = (
  fs: FileSystem.FileSystem,
  filePath: string,
): Effect.Effect<ConfigDocument, McpSchema.ConfigError> =>
  fs.readFileString(filePath).pipe(
    Effect.map(Option.some),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(Option.none<string>())),
    Effect.mapError((error) => new McpSchema.ConfigError({ message: `${filePath}: ${error.message}` })),
    Effect.flatMap((raw) =>
      Option.match(raw, {
        onNone: () => Effect.succeed(emptyDocument()),
        onSome: (text) =>
          Effect.try({
            try: () => parseDocument(text, filePath),
            catch: (cause) =>
              cause instanceof McpSchema.ConfigError
                ? cause
                : new McpSchema.ConfigError({
                    message: `${filePath}: ${cause instanceof Error ? cause.message : String(cause)}`,
                  }),
          }),
      }),
    ),
  )

export const readConfigFile = (
  fs: FileSystem.FileSystem,
  filePath: string,
): Effect.Effect<Record<string, McpSchema.ServerConfig>> =>
  readConfigDocument(fs, filePath).pipe(
    Effect.map((doc) => ({ ...doc.known })),
    Effect.orElseSucceed(() => ({})),
  )

const indentContinuation = (value: string, spaces: number): string => {
  const pad = " ".repeat(spaces)

  return value
    .split("\n")
    .map((line, index) => (index === 0 ? line : `${pad}${line}`))
    .join("\n")
}

const renderDocument = (doc: ConfigDocument): string => {
  if (doc.preserved.size === 0) {
    const mcpServers: Record<string, McpSchema.ServerConfig> = {}

    for (const name of doc.order) {
      const config = doc.known[name]

      if (config !== undefined) mcpServers[name] = config
    }

    return JSON.stringify({ mcpServers }, null, 2)
  }

  const entries = doc.order.map((name) => {
    const preserved = doc.preserved.get(name)

    const value = preserved !== undefined ? preserved : indentContinuation(JSON.stringify(doc.known[name], null, 2), 4)

    return `    ${JSON.stringify(name)}: ${value}`
  })

  return `{\n  "mcpServers": {\n${entries.join(",\n")}\n  }\n}`
}

export const writeConfigDocument = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  configPath: string,
  doc: ConfigDocument,
): Effect.Effect<void, McpSchema.ConfigError> =>
  PrivateFile.writeAtomic(fs, path, configPath, renderDocument(doc)).pipe(
    Effect.mapError((error) => new McpSchema.ConfigError({ message: `${configPath}: ${error.message}` })),
  )

export const insertServer = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  configPath: string,
  name: string,
  config: McpSchema.ServerConfig,
): Effect.Effect<void, McpSchema.ConfigError> =>
  Effect.gen(function* () {
    const existing = yield* readConfigDocument(fs, configPath)
    const preserved = new Map(existing.preserved)

    preserved.delete(name)

    yield* writeConfigDocument(fs, path, configPath, {
      known: { ...existing.known, [name]: config },
      preserved,
      order: existing.order.includes(name) ? existing.order : [...existing.order, name],
    })
  })

export const deleteServer = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  configPath: string,
  name: string,
): Effect.Effect<boolean, McpSchema.ConfigError> =>
  Effect.gen(function* () {
    const existing = yield* readConfigDocument(fs, configPath)

    if (!existing.order.includes(name)) return false

    const known = { ...existing.known }
    const preserved = new Map(existing.preserved)

    delete known[name]
    preserved.delete(name)

    yield* writeConfigDocument(fs, path, configPath, {
      known,
      preserved,
      order: existing.order.filter((key) => key !== name),
    })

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
