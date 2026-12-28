import { Predicate, type Schema } from "effect"

export * as SchemaType from "./schema-type.ts"

const MAX_REF_EXPANSIONS = 32
const VALID_IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/

const RESERVED_WORDS = new Set([
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "import",
  "in",
  "instanceof",
  "new",
  "null",
  "return",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
  "let",
  "static",
  "implements",
  "interface",
  "package",
  "private",
  "protected",
  "public",
  "await",
])

const isJsonObject = (value: Schema.Json | undefined): value is Schema.JsonObject =>
  Predicate.isObject(value) && !Array.isArray(value)

export const formatPropertyKey = (key: string): string => (VALID_IDENT.test(key) ? key : JSON.stringify(key))

export const toIdentifier = (raw: string): string => {
  const normalized = raw
    .trim()
    .replace(/[^A-Za-z0-9_$]+/g, "_")
    .replace(/^_+|_+$/g, "")

  if (normalized.length === 0) return "_tool"
  const prefixed = /^[0-9]/.test(normalized) ? `_${normalized}` : normalized

  return RESERVED_WORDS.has(prefixed) ? `${prefixed}_` : prefixed
}

const decodePointerToken = (token: string): string => token.replace(/~1/g, "/").replace(/~0/g, "~")

const resolveLocalRef = (root: Schema.JsonObject, ref: string): Schema.JsonObject | undefined => {
  if (!ref.startsWith("#/")) return undefined
  const parts = ref.slice(2).split("/").map(decodePointerToken)
  let current: Schema.Json | undefined = root

  for (const part of parts) {
    if (!isJsonObject(current)) return undefined
    current = current[part]
  }

  return isJsonObject(current) ? current : undefined
}

const NON_FINITE = ["Infinity", "-Infinity", "NaN"]

const isNonFinite = (schema: Schema.Json): boolean => {
  const values = isJsonObject(schema) ? schema.enum : undefined

  return (
    Array.isArray(values) && values.length === NON_FINITE.length && NON_FINITE.every((value) => values.includes(value))
  )
}

const renderPrimitiveType = (type: string): string | undefined => {
  switch (type) {
    case "string":
      return "string"
    case "number":
    case "integer":
      return "number"
    case "boolean":
      return "boolean"
    case "null":
      return "null"
    case "array":
      return "unknown[]"
    case "object":
      return "Record<string, unknown>"
    default:
      return undefined
  }
}

const renderLiteral = (value: Schema.Json | undefined): string => {
  if (value === undefined) return "unknown"

  return JSON.stringify(value)
}

interface RenderContext {
  readonly root: Schema.JsonObject
  readonly activeRefs: ReadonlySet<string>
  expansions: number
  readonly named?: NamedRefs | undefined
  readonly indent?: string | undefined
}

interface NamedRefs {
  readonly prefix: string
  readonly queue: Array<string>
}

const INDENT = "  "

const docComment = (description: Schema.Json | undefined, indent: string): string => {
  const text = Predicate.isString(description) ? description.trim() : ""

  if (text === "") return ""
  const lines = text.replaceAll("*/", "*\\/").split(/\r?\n/)

  if (lines.length === 1) return `${indent}/** ${lines[0]} */\n`

  return `${indent}/**\n${lines.map((line) => `${indent} *${line ? ` ${line}` : ""}`).join("\n")}\n${indent} */\n`
}

const renderSchema = (schema: Schema.Json | undefined, ctx: RenderContext): string => {
  if (!isJsonObject(schema)) return "unknown"

  if (Predicate.isString(schema.$ref)) {
    const ref = schema.$ref

    if (ctx.named !== undefined && ref.startsWith(ctx.named.prefix)) {
      const name = ref.slice(ctx.named.prefix.length)

      if (!ctx.named.queue.includes(name)) ctx.named.queue.push(name)

      return toIdentifier(name)
    }

    if (ctx.activeRefs.has(ref) || ctx.expansions >= MAX_REF_EXPANSIONS) return "unknown"
    const target = resolveLocalRef(ctx.root, ref)

    if (!target) return "unknown"
    ctx.expansions += 1
    const nextRefs = new Set(ctx.activeRefs)
    nextRefs.add(ref)

    return renderSchema(target, { root: ctx.root, activeRefs: nextRefs, expansions: ctx.expansions })
  }

  if (Object.hasOwn(schema, "const")) {
    return renderLiteral(schema.const)
  }

  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum.map(renderLiteral).join(" | ")
  }

  for (const union of [schema.oneOf, schema.anyOf]) {
    if (Array.isArray(union) && union.length > 0)
      return [...new Set(union.filter((entry) => !isNonFinite(entry)).map((entry) => renderSchema(entry, ctx)))].join(
        " | ",
      )
  }

  if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
    return schema.allOf.map((entry) => renderSchema(entry, ctx)).join(" & ")
  }

  if (Array.isArray(schema.type) && schema.type.length > 0) {
    const parts = schema.type
      .filter((entry): entry is string => Predicate.isString(entry))
      .map((entry) => renderPrimitiveType(entry) ?? "unknown")

    return parts.length > 0 ? parts.join(" | ") : "unknown"
  }

  if (schema.type === "array" || schema.items !== undefined || schema.prefixItems !== undefined) {
    if (Array.isArray(schema.prefixItems) && schema.prefixItems.length > 0) {
      const tupleParts = schema.prefixItems.map((entry) => renderSchema(entry, ctx))

      return `[${tupleParts.join(", ")}]`
    }

    if (Array.isArray(schema.items)) {
      const tupleParts = schema.items.map((entry) => renderSchema(entry, ctx))

      return `[${tupleParts.join(", ")}]`
    }

    if (schema.items !== undefined) {
      const inner = renderSchema(schema.items, ctx)

      return inner.includes(" | ") || inner.includes(" & ") ? `(${inner})[]` : `${inner}[]`
    }

    return "unknown[]"
  }

  if (
    schema.type === "object" ||
    isJsonObject(schema.properties) ||
    isJsonObject(schema.patternProperties) ||
    schema.additionalProperties !== undefined
  ) {
    const props = isJsonObject(schema.properties) ? schema.properties : undefined

    const requiredSet = new Set(
      Array.isArray(schema.required)
        ? schema.required.filter((entry): entry is string => Predicate.isString(entry))
        : [],
    )

    const entries = props ? Object.entries(props) : []
    const lines: Array<string> = []
    const inner = ctx.indent === undefined ? ctx : { ...ctx, indent: ctx.indent + INDENT }
    const lead = inner.indent ?? ""

    for (const [key, value] of entries) {
      const optional = requiredSet.has(key) ? "" : "?"

      const comment =
        ctx.indent === undefined ? "" : docComment(isJsonObject(value) ? value.description : undefined, lead)

      lines.push(`${comment}${lead}${formatPropertyKey(key)}${optional}: ${renderSchema(value, inner)};`)
    }

    const patterns = isJsonObject(schema.patternProperties) ? Object.values(schema.patternProperties) : []

    if (patterns.length > 0)
      lines.push(
        `${lead}[key: string]: ${[...new Set(patterns.map((value) => renderSchema(value, inner)))].join(" | ")};`,
      )

    if (isJsonObject(schema.additionalProperties)) {
      lines.push(`${lead}[key: string]: ${renderSchema(schema.additionalProperties, inner)};`)
    } else if (schema.additionalProperties === true && lines.length === 0) {
      return "Record<string, unknown>"
    }

    if (lines.length === 0) return "{}"

    if (ctx.indent !== undefined) return `{\n${lines.join("\n")}\n${ctx.indent}}`

    return `{ ${lines.join(" ")} }`
  }

  if (Predicate.isString(schema.type)) {
    return renderPrimitiveType(schema.type) ?? "unknown"
  }

  return "unknown"
}

export const schemaToType = (schema: Schema.Json | undefined): string => {
  if (!isJsonObject(schema)) return "unknown"

  return renderSchema(schema, { root: schema, activeRefs: new Set(), expansions: 0 })
}

export interface Declared {
  readonly type: string
  readonly declarations: ReadonlyArray<string>
}

export const declare = (schema: Schema.Json | undefined, root: Schema.JsonObject, prefix: string): Declared => {
  const named: NamedRefs = { prefix, queue: [] }

  const render = (node: Schema.Json | undefined) =>
    renderSchema(node, { root, activeRefs: new Set(), expansions: 0, named, indent: "" })

  const type = render(schema)
  const declarations: Array<string> = []

  for (let index = 0; index < named.queue.length; index++) {
    const name = named.queue[index]!
    const target = resolveLocalRef(root, `${prefix}${name}`)
    declarations.push(`${docComment(target?.description, "")}type ${toIdentifier(name)} = ${render(target)}`)
  }

  return { type, declarations }
}

export const text = (declared: Declared): string => [declared.type, ...declared.declarations].join("\n\n")

export const declareAt = (schema: Schema.Json | undefined, root: Schema.Json, prefix: string): Declared | undefined =>
  schema === undefined ? undefined : declare(schema, isJsonObject(root) ? root : {}, prefix)

export const renderToolSignature = (inputSchema: Schema.JsonObject | undefined): string => {
  if (!isJsonObject(inputSchema)) return "Record<string, unknown>"
  const rendered = schemaToType(inputSchema)

  return rendered === "unknown" ? "Record<string, unknown>" : rendered
}
