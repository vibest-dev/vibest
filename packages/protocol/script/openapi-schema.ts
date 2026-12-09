import { Predicate, Schema } from "effect"
import { OpenApi } from "effect/http-api"

import {
  CALLER_HEADER,
  CWD_HEADER,
  HARNESS_HEADER,
  HOST_HEADER,
  HOST_SESSION_HEADER,
  HARNESS_SESSION_HEADER,
  MACHINE_HEADER,
  PLUGIN_VERSION_HEADER,
  PROCESS_HEADER,
  PROJECT_HEADER,
  PROTOCOL_HEADER,
  REMOTE_BY_HEADER,
  REMOTE_BY_USER,
  REMOTE_HEADER,
  REMOTE_PROJECT_HEADER,
  RUNTIME_HEADER,
  SESSION_HEADER,
  TOKEN_HEADER,
} from "../src/protocol.ts"

export const COMPONENT_REF_PREFIX = "#/components/schemas/"

export const METHODS = ["get", "post", "put", "patch", "delete"] as const

export type MethodName = (typeof METHODS)[number]

const PREFERRED_DISCRIMINATORS = ["_tag", "type", "status", "in"] as const

export interface JsonSchemaNode {
  readonly $ref?: string
  readonly type?: string
  readonly enum?: ReadonlyArray<Schema.Json>
  readonly properties?: Readonly<Record<string, JsonSchemaNode>>
  readonly required?: ReadonlyArray<string>
  readonly additionalProperties?: boolean | JsonSchemaNode
  readonly items?: JsonSchemaNode
  readonly prefixItems?: ReadonlyArray<JsonSchemaNode>
  readonly anyOf?: ReadonlyArray<JsonSchemaNode>
  readonly contentSchema?: JsonSchemaNode
  readonly contentMediaType?: string
}

const LazyNode: Schema.Codec<JsonSchemaNode> = Schema.suspend(() => JsonSchemaCodec)

const JsonSchemaCodec: Schema.Codec<JsonSchemaNode> = Schema.Struct({
  $ref: Schema.optionalKey(Schema.String),
  type: Schema.optionalKey(Schema.String),
  enum: Schema.optionalKey(Schema.Array(Schema.Json)),
  properties: Schema.optionalKey(Schema.Record(Schema.String, LazyNode)),
  required: Schema.optionalKey(Schema.Array(Schema.String)),
  additionalProperties: Schema.optionalKey(Schema.Union([Schema.Boolean, LazyNode])),
  items: Schema.optionalKey(LazyNode),
  prefixItems: Schema.optionalKey(Schema.Array(LazyNode)),
  anyOf: Schema.optionalKey(Schema.Array(LazyNode)),
  contentSchema: Schema.optionalKey(LazyNode),
  contentMediaType: Schema.optionalKey(Schema.String),
})

export const decodeSchemaNode = Schema.decodeUnknownSync(JsonSchemaCodec)

export const componentTypeName = (component: string): string => component.replaceAll(".", "")

export const asciiCompare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const splitWords = (input: string): ReadonlyArray<string> => {
  const normalized = input
    .replaceAll(/[^A-Za-z0-9]+/g, " ")
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim()

  if (normalized.length === 0) return []

  return normalized.split(/\s+/)
}

export const toPascalCase = (input: string): string => {
  const words = splitWords(input)

  if (words.length === 0) return "Empty"
  const joined = words.map((word) => word.slice(0, 1).toUpperCase() + word.slice(1).toLowerCase()).join("")

  return /^[0-9]/.test(joined) ? `V${joined}` : joined
}

const isNullSchema = (node: JsonSchemaNode): boolean => node.type === "null"

const isSpecialFloatEnum = (node: JsonSchemaNode): boolean =>
  node.type === "string" &&
  node.enum !== undefined &&
  node.enum.length === 3 &&
  node.enum.includes("Infinity") &&
  node.enum.includes("-Infinity") &&
  node.enum.includes("NaN")

export const unwrapSingleAnyOf = (node: JsonSchemaNode): JsonSchemaNode => {
  if (node.anyOf !== undefined && node.anyOf.length === 1 && node.type === undefined && node.$ref === undefined) {
    return unwrapSingleAnyOf(node.anyOf[0]!)
  }

  return node
}

const extractSingleStringLiteral = (node: JsonSchemaNode): string | undefined => {
  const inner = unwrapSingleAnyOf(node)

  if (inner.type !== "string" || inner.enum === undefined || inner.enum.length !== 1) return undefined
  const first = inner.enum[0]

  return Predicate.isString(first) ? first : undefined
}

export const extractStringEnumValues = (node: JsonSchemaNode): ReadonlyArray<string> | undefined => {
  if (node.type !== "string" || node.enum === undefined || node.enum.length === 0) return undefined
  const out: Array<string> = []

  for (const entry of node.enum) {
    if (!Predicate.isString(entry)) return undefined
    out.push(entry)
  }

  return out
}

interface StrippedNullable {
  readonly inner: JsonSchemaNode
  readonly nullable: boolean
}

export const stripNullable = (node: JsonSchemaNode): StrippedNullable => {
  if (node.anyOf === undefined) {
    return { inner: node, nullable: false }
  }

  let nullable = false
  const remaining: Array<JsonSchemaNode> = []

  for (const branch of node.anyOf) {
    if (isNullSchema(branch)) {
      nullable = true
    } else {
      remaining.push(branch)
    }
  }

  if (remaining.length === 0) {
    return { inner: { type: "null" }, nullable: false }
  }

  if (remaining.length === 1) {
    return { inner: remaining[0]!, nullable }
  }

  if (remaining.length === 2) {
    const hasNumber = remaining.some((branch) => branch.type === "number")
    const hasSpecialFloat = remaining.some((branch) => isSpecialFloatEnum(branch))

    if (hasNumber && hasSpecialFloat) {
      return { inner: { type: "number" }, nullable }
    }
  }

  return { inner: { ...node, anyOf: remaining }, nullable }
}

export const isEmptySchema = (node: JsonSchemaNode): boolean =>
  node.$ref === undefined &&
  node.type === undefined &&
  node.enum === undefined &&
  node.properties === undefined &&
  node.additionalProperties === undefined &&
  node.items === undefined &&
  node.anyOf === undefined

export interface DiscriminatedVariant {
  readonly tagValue: string
  readonly schema: JsonSchemaNode
}

export interface DiscriminatedUnion {
  readonly tagKey: string
  readonly variants: ReadonlyArray<DiscriminatedVariant>
}

export interface EmitterState {
  readonly components: ReadonlyMap<string, JsonSchemaNode>
  readonly declared: Set<string>
  readonly blocks: Array<string>
}

const resolveRef = (
  node: JsonSchemaNode,
  components: ReadonlyMap<string, JsonSchemaNode>,
): JsonSchemaNode | undefined => {
  if (node.$ref === undefined) return node

  if (!node.$ref.startsWith(COMPONENT_REF_PREFIX)) return undefined

  return components.get(node.$ref.slice(COMPONENT_REF_PREFIX.length))
}

export const detectDiscriminatedUnion = (
  branches: ReadonlyArray<JsonSchemaNode>,
  components: ReadonlyMap<string, JsonSchemaNode>,
): DiscriminatedUnion | undefined => {
  const resolved: Array<JsonSchemaNode> = []

  for (const branch of branches) {
    const target = resolveRef(branch, components)

    if (target === undefined || target.type !== "object" || target.properties === undefined) return undefined
    resolved.push(target)
  }

  if (resolved.length < 2) return undefined

  const firstProps = resolved[0]!.properties!
  const candidateKeys: Array<string> = []

  for (const preferred of PREFERRED_DISCRIMINATORS) {
    if (preferred in firstProps) candidateKeys.push(preferred)
  }

  for (const key of Object.keys(firstProps).sort(asciiCompare)) {
    if (!candidateKeys.includes(key)) candidateKeys.push(key)
  }

  for (const tagKey of candidateKeys) {
    const seen = new Set<string>()
    const variants: Array<DiscriminatedVariant> = []
    let valid = true

    for (const member of resolved) {
      const prop = member.properties?.[tagKey]
      const literal = prop === undefined ? undefined : extractSingleStringLiteral(prop)

      if (literal === undefined || seen.has(literal)) {
        valid = false
        break
      }

      seen.add(literal)
      variants.push({ tagValue: literal, schema: member })
    }

    if (valid) return { tagKey, variants }
  }

  return undefined
}

export const allocateName = (state: EmitterState, preferred: string): string => {
  if (!state.declared.has(preferred)) {
    state.declared.add(preferred)

    return preferred
  }

  let suffix = 2

  while (state.declared.has(`${preferred}${suffix}`)) {
    suffix += 1
  }

  const chosen = `${preferred}${suffix}`
  state.declared.add(chosen)

  return chosen
}

export const untaggedVariantName = (branch: JsonSchemaNode, index: number): string => {
  if (branch.$ref !== undefined && branch.$ref.startsWith(COMPONENT_REF_PREFIX)) {
    return branch.$ref.slice(COMPONENT_REF_PREFIX.length)
  }

  if (branch.type === "boolean") return "Bool"

  if (branch.type === "string") return "String"

  if (branch.type === "number" || branch.type === "integer") return "Number"

  if (branch.type === "object" && branch.properties !== undefined) {
    const keys = Object.keys(branch.properties)

    if (keys.length > 0) return toPascalCase(keys[0]!)
  }

  return `Variant${index + 1}`
}

export const HEADER_CONSTANTS: ReadonlyArray<readonly [string, string]> = [
  ["PROTOCOL", PROTOCOL_HEADER],
  ["TOKEN", TOKEN_HEADER],
  ["CALLER", CALLER_HEADER],
  ["SESSION_ID", SESSION_HEADER],
  ["PROJECT_ID", PROJECT_HEADER],
  ["HARNESS_SESSION_ID", HARNESS_SESSION_HEADER],
  ["HARNESS", HARNESS_HEADER],
  ["HOST", HOST_HEADER],
  ["HOST_SESSION_ID", HOST_SESSION_HEADER],
  ["CWD", CWD_HEADER],
  ["RUNTIME", RUNTIME_HEADER],
  ["PLUGIN_VERSION", PLUGIN_VERSION_HEADER],
  ["PROCESS", PROCESS_HEADER],
  ["REMOTE", REMOTE_HEADER],
  ["REMOTE_PROJECT", REMOTE_PROJECT_HEADER],
  ["REMOTE_BY", REMOTE_BY_HEADER],
  ["REMOTE_BY_USER", REMOTE_BY_USER],
  ["MACHINE", MACHINE_HEADER],
]

export const decodeOperationRecord = (
  pathItem: OpenApi.OpenAPISpecPathItem,
): ReadonlyArray<readonly [MethodName, OpenApi.OpenAPISpecOperation]> => {
  const result: Array<readonly [MethodName, OpenApi.OpenAPISpecOperation]> = []

  for (const method of METHODS) {
    const operation = pathItem[method]

    if (operation !== undefined) {
      result.push([method, operation])
    }
  }

  return result
}
