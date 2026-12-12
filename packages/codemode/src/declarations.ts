import { SchemaType } from "@vibest/util/schema-type"
import type { Schema } from "effect"

const INDENT = "  "
const SCHEMA_TYPE_MAX_CHARS = 16_000

export interface DeclarationTool {
  readonly server: string
  readonly name: string
  readonly description?: string | undefined
  readonly inputSchema?: Schema.JsonObject | undefined
  readonly outputSchema?: Schema.JsonObject | undefined
  readonly output?: SchemaType.Declared | undefined
}

const schemaToType = (schema: Schema.JsonObject, tool: DeclarationTool): string => {
  const rendered = SchemaType.schemaToType(schema)

  return rendered.length <= SCHEMA_TYPE_MAX_CHARS
    ? rendered
    : `unknown /* its schema is ${rendered.length} characters as a type, too long to show: vibest mcp get ${tool.server} ${tool.name} */`
}

const docComment = (description: string | undefined, indent: string): string => {
  const text = description?.trim()

  if (!text) return ""
  const lines = text.replaceAll("*/", "*\\/").split(/\r?\n/)

  if (lines.length === 1) return `${indent}/** ${lines[0]} */\n`

  return `${indent}/**\n${lines.map((line) => `${indent} *${line ? ` ${line}` : ""}`).join("\n")}\n${indent} */\n`
}

export const renderToolSignature = (tool: DeclarationTool): string => {
  const input = tool.inputSchema === undefined ? "unknown" : schemaToType(tool.inputSchema, tool)

  const output =
    tool.output !== undefined
      ? tool.output.type
      : tool.outputSchema === undefined
        ? "unknown"
        : schemaToType(tool.outputSchema, tool)

  return `${SchemaType.toIdentifier(tool.name)}(args?: ${input}): Promise<${output}>;`
}

export const renderDeclarations = (tools: ReadonlyArray<DeclarationTool>): string => {
  const byServer = new Map<string, Array<DeclarationTool>>()

  for (const tool of tools) {
    const serverKey = SchemaType.toIdentifier(tool.server)
    const bucket = byServer.get(serverKey) ?? []

    if (bucket.length === 0) byServer.set(serverKey, bucket)
    bucket.push(tool)
  }

  const serverBlocks: Array<string> = []

  for (const [serverKey, serverTools] of [...byServer.entries()].toSorted(([a], [b]) => a.localeCompare(b))) {
    const members = serverTools
      .toSorted((a, b) => a.name.localeCompare(b.name))
      .map(
        (tool) => `${docComment(tool.description, `${INDENT}${INDENT}`)}${INDENT}${INDENT}${renderToolSignature(tool)}`,
      )

    serverBlocks.push(`${INDENT}${SchemaType.formatPropertyKey(serverKey)}: {\n${members.join("\n")}\n${INDENT}};`)
  }

  const toolsBlock =
    serverBlocks.length === 0 ? "declare const tools: {};" : `declare const tools: {\n${serverBlocks.join("\n")}\n};`

  const declared = [...new Set(tools.flatMap((tool) => tool.output?.declarations ?? []))]

  return [
    toolsBlock,
    ...declared,
    "declare const input: unknown;",
    "declare function load(key: string): unknown;",
    "declare function store(key: string, value: unknown): void;",
  ].join("\n\n")
}
