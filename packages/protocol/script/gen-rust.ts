import fs from "node:fs"
import path from "node:path"

import { Predicate, Schema } from "effect"
import { OpenApi } from "effect/http-api"

import { VibestApi } from "../src/api.ts"
import {
  CALLER_HEADER,
  CAPABILITIES,
  CWD_HEADER,
  HARNESS_HEADER,
  HARNESS_SESSION_HEADER,
  PLUGIN_VERSION_HEADER,
  PROCESS_HEADER,
  PROJECT_HEADER,
  PROTOCOL_HEADER,
  REMOTE_BY_HEADER,
  REMOTE_BY_USER,
  REMOTE_HEADER,
  REMOTE_PROJECT_HEADER,
  REPOSITORY_HEADER,
  RUNTIME_HEADER,
  SESSION_HEADER,
  TOKEN_HEADER,
} from "../src/protocol.ts"

const PACKAGE_DIR = path.join(import.meta.dirname, "..")
export const GENERATED_RS = path.resolve(PACKAGE_DIR, "../../crates/vibest-api/src/types/generated.rs")

export const COMPONENT_REF_PREFIX = "#/components/schemas/"

export const METHODS = ["get", "post", "put", "patch", "delete"] as const

export type MethodName = (typeof METHODS)[number]

const PREFERRED_DISCRIMINATORS = ["_tag", "type", "status", "in"] as const

const RUST_KEYWORDS = new Set([
  "abstract",
  "as",
  "async",
  "await",
  "become",
  "box",
  "break",
  "const",
  "continue",
  "crate",
  "do",
  "dyn",
  "else",
  "enum",
  "extern",
  "false",
  "final",
  "fn",
  "for",
  "gen",
  "if",
  "impl",
  "in",
  "let",
  "loop",
  "macro",
  "match",
  "mod",
  "move",
  "mut",
  "override",
  "priv",
  "pub",
  "ref",
  "return",
  "self",
  "Self",
  "static",
  "struct",
  "super",
  "trait",
  "true",
  "try",
  "type",
  "typeof",
  "unsafe",
  "unsized",
  "use",
  "virtual",
  "where",
  "while",
  "yield",
])

const NON_RAW_KEYWORDS = new Set(["self", "Self", "super", "crate"])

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

export const rustTypeName = (component: string): string => component.replaceAll(".", "")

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

const toSnakeCase = (input: string): string => {
  const words = splitWords(input)

  if (words.length === 0) return "field"
  const joined = words.map((word) => word.toLowerCase()).join("_")

  return /^[0-9]/.test(joined) ? `v_${joined}` : joined
}

export const toConstCase = (input: string): string => toSnakeCase(input).toUpperCase()

interface FieldIdent {
  readonly ident: string
  readonly needsRename: boolean
}

const toRustFieldIdent = (jsonName: string): FieldIdent => {
  const base = jsonName === "_tag" ? "tag" : toSnakeCase(jsonName)

  if (NON_RAW_KEYWORDS.has(base)) return { ident: `${base}_field`, needsRename: true }

  if (RUST_KEYWORDS.has(base)) return { ident: `r#${base}`, needsRename: true }

  return { ident: base, needsRename: base !== jsonName }
}

const methodVariant = (method: MethodName): string => toPascalCase(method)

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

const emitStructFields = (
  state: EmitterState,
  parentName: string,
  properties: Readonly<Record<string, JsonSchemaNode>>,
  requiredList: ReadonlyArray<string> | undefined,
  excludeKey: string | undefined,
  indent: string,
  withPub: boolean,
): ReadonlyArray<string> => {
  const required = new Set(requiredList ?? [])
  const lines: Array<string> = []

  for (const [jsonName, propSchema] of Object.entries(properties)) {
    if (jsonName === excludeKey) continue

    const isRequired = required.has(jsonName)
    const { inner, nullable } = stripNullable(propSchema)
    const fieldHint = `${parentName}${toPascalCase(jsonName)}`
    const baseType = resolveTypeExpr(state, inner, fieldHint)
    const isOptionalType = !isRequired || nullable
    const fieldType = isOptionalType ? `Option<${baseType}>` : baseType
    const { ident, needsRename } = toRustFieldIdent(jsonName)

    if (needsRename) {
      lines.push(`${indent}#[serde(rename = ${JSON.stringify(jsonName)})]`)
    }

    if (!isRequired) {
      lines.push(`${indent}#[serde(default, skip_serializing_if = "Option::is_none")]`)
    } else if (nullable) {
      lines.push(`${indent}#[serde(default)]`)
    }

    const vis = withPub ? "pub " : ""
    lines.push(`${indent}${vis}${ident}: ${fieldType},`)
  }

  return lines
}

const emitStringEnum = (state: EmitterState, name: string, values: ReadonlyArray<string>): void => {
  const lines: Array<string> = [
    "#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]",
    `pub enum ${name} {`,
  ]

  const usedVariants = new Set<string>()

  for (const val of values) {
    let variant = toPascalCase(val)

    if (usedVariants.has(variant)) {
      let idx = 2

      while (usedVariants.has(`${variant}${idx}`)) idx += 1
      variant = `${variant}${idx}`
    }

    usedVariants.add(variant)

    if (variant !== val) {
      lines.push(`    #[serde(rename = ${JSON.stringify(val)})]`)
    }

    lines.push(`    ${variant},`)
  }

  lines.push("}")
  state.blocks.push(lines.join("\n"))
}

const RUSTFMT_STRUCT_VARIANT_WIDTH = 35

const emitDiscriminatedEnum = (state: EmitterState, name: string, union: DiscriminatedUnion): void => {
  const variants = union.variants.map((variant) => {
    const variantName = toPascalCase(variant.tagValue)
    const props = variant.schema.properties ?? {}
    const renamed = variantName !== variant.tagValue
    const hasFields = Object.keys(props).some((key) => key !== union.tagKey)

    const fieldLines = hasFields
      ? emitStructFields(
          state,
          `${name}${variantName}`,
          props,
          variant.schema.required,
          union.tagKey,
          "        ",
          false,
        )
      : []

    const fields = fieldLines.map((line) => line.trim().replace(/,$/, ""))

    const fits =
      fields.every((field) => !field.startsWith("#")) && fields.join(", ").length <= RUSTFMT_STRUCT_VARIANT_WIDTH

    return { variant, variantName, renamed, hasFields, fieldLines, fields, fits }
  })

  const multiLine = variants.some((v) => v.renamed || (v.hasFields && !v.fits))
  const singleLine = variants.some((v) => !v.renamed && (!v.hasFields || v.fits))
  const vertical = multiLine && singleLine

  const lines: Array<string> = [
    "#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]",
    `#[serde(tag = ${JSON.stringify(union.tagKey)})]`,
    `pub enum ${name} {`,
  ]

  for (const { variant, variantName, renamed, hasFields, fieldLines, fields, fits } of variants) {
    if (renamed) lines.push(`    #[serde(rename = ${JSON.stringify(variant.tagValue)})]`)

    if (!hasFields) lines.push(`    ${variantName},`)
    else if (fits && !vertical) lines.push(`    ${variantName} { ${fields.join(", ")} },`)
    else lines.push(`    ${variantName} {`, ...fieldLines, "    },")
  }

  lines.push("}")
  state.blocks.push(lines.join("\n"))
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

const emitUntaggedEnum = (state: EmitterState, name: string, branches: ReadonlyArray<JsonSchemaNode>): void => {
  const lines: Array<string> = [
    "#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]",
    "#[serde(untagged)]",
    `pub enum ${name} {`,
  ]

  const used = new Set<string>()

  for (let i = 0; i < branches.length; i += 1) {
    const branch = branches[i]!
    let variantName = untaggedVariantName(branch, i)

    if (used.has(variantName)) {
      let suffix = 2

      while (used.has(`${variantName}${suffix}`)) suffix += 1
      variantName = `${variantName}${suffix}`
    }

    used.add(variantName)
    const innerType = resolveTypeExpr(state, branch, `${name}${variantName}`)
    lines.push(`    ${variantName}(${innerType}),`)
  }

  lines.push("}")
  state.blocks.push(lines.join("\n"))
}

const emitObjectStruct = (
  state: EmitterState,
  name: string,
  properties: Readonly<Record<string, JsonSchemaNode>>,
  required: ReadonlyArray<string> | undefined,
): void => {
  const fieldLines = emitStructFields(state, name, properties, required, undefined, "    ", true)

  if (fieldLines.length === 0) {
    state.blocks.push(`#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]\npub struct ${name} {}`)

    return
  }

  const lines = [
    "#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]",
    `pub struct ${name} {`,
    ...fieldLines,
    "}",
  ]

  state.blocks.push(lines.join("\n"))
}

const emitNamedSchema = (state: EmitterState, name: string, rawNode: JsonSchemaNode): void => {
  const unwrapped = unwrapSingleAnyOf(rawNode)
  const { inner, nullable } = stripNullable(unwrapped)

  if (nullable) {
    const target = resolveTypeExpr(state, inner, `${name}Value`)
    state.blocks.push(`pub type ${name} = Option<${target}>;`)

    return
  }

  if (inner.$ref !== undefined && inner.$ref.startsWith(COMPONENT_REF_PREFIX)) {
    const target = rustTypeName(inner.$ref.slice(COMPONENT_REF_PREFIX.length))
    state.blocks.push(`pub type ${name} = ${target};`)

    return
  }

  if (inner.anyOf !== undefined) {
    const discriminated = detectDiscriminatedUnion(inner.anyOf, state.components)

    if (discriminated !== undefined) {
      emitDiscriminatedEnum(state, name, discriminated)

      return
    }

    emitUntaggedEnum(state, name, inner.anyOf)

    return
  }

  const enumValues = extractStringEnumValues(inner)

  if (enumValues !== undefined && enumValues.length >= 2) {
    emitStringEnum(state, name, enumValues)

    return
  }

  if (inner.type === "object" && inner.properties !== undefined) {
    emitObjectStruct(state, name, inner.properties, inner.required)

    return
  }

  const expr = resolveTypeExpr(state, inner, name)
  state.blocks.push(`pub type ${name} = ${expr};`)
}

const resolveTypeExpr = (state: EmitterState, rawNode: JsonSchemaNode, hintName: string): string => {
  const node = unwrapSingleAnyOf(rawNode)

  if (node.$ref !== undefined && node.$ref.startsWith(COMPONENT_REF_PREFIX)) {
    return rustTypeName(node.$ref.slice(COMPONENT_REF_PREFIX.length))
  }

  if (isEmptySchema(node)) return "serde_json::Value"

  if (node.anyOf !== undefined) {
    const { inner, nullable } = stripNullable(node)

    if (nullable) {
      return `Option<${resolveTypeExpr(state, inner, hintName)}>`
    }

    if (inner.anyOf === undefined) {
      return resolveTypeExpr(state, inner, hintName)
    }

    const name = allocateName(state, hintName)
    const discriminated = detectDiscriminatedUnion(inner.anyOf, state.components)

    if (discriminated !== undefined) {
      emitDiscriminatedEnum(state, name, discriminated)
    } else {
      emitUntaggedEnum(state, name, inner.anyOf)
    }

    return name
  }

  if (node.type === "null") return "()"

  if (node.type === "boolean") return "bool"

  if (node.type === "integer") return "i64"

  if (node.type === "number") return "f64"

  if (node.type === "string") {
    const enumValues = extractStringEnumValues(node)

    if (enumValues !== undefined && enumValues.length >= 2) {
      const name = allocateName(state, hintName)
      emitStringEnum(state, name, enumValues)

      return name
    }

    return "String"
  }

  if (node.type === "array") {
    const itemSchema = node.items ?? node.prefixItems?.[0]

    if (itemSchema === undefined) return "Vec<serde_json::Value>"
    const itemType = resolveTypeExpr(state, itemSchema, `${hintName}Item`)

    return `Vec<${itemType}>`
  }

  if (node.type === "object") {
    if (node.properties !== undefined) {
      const name = allocateName(state, hintName)
      emitObjectStruct(state, name, node.properties, node.required)

      return name
    }

    if (node.additionalProperties !== undefined && !Predicate.isBoolean(node.additionalProperties)) {
      const valueType = resolveTypeExpr(state, node.additionalProperties, `${hintName}Value`)

      return `BTreeMap<String, ${valueType}>`
    }

    return "BTreeMap<String, serde_json::Value>"
  }

  return "serde_json::Value"
}

export const HEADER_CONSTANTS: ReadonlyArray<readonly [string, string]> = [
  ["PROTOCOL", PROTOCOL_HEADER],
  ["TOKEN", TOKEN_HEADER],
  ["CALLER", CALLER_HEADER],
  ["SESSION_ID", SESSION_HEADER],
  ["REPOSITORY", REPOSITORY_HEADER],
  ["PROJECT_ID", PROJECT_HEADER],
  ["HARNESS_SESSION_ID", HARNESS_SESSION_HEADER],
  ["HARNESS", HARNESS_HEADER],
  ["CWD", CWD_HEADER],
  ["RUNTIME", RUNTIME_HEADER],
  ["PLUGIN_VERSION", PLUGIN_VERSION_HEADER],
  ["PROCESS", PROCESS_HEADER],
  ["REMOTE", REMOTE_HEADER],
  ["REMOTE_PROJECT", REMOTE_PROJECT_HEADER],
  ["REMOTE_BY", REMOTE_BY_HEADER],
  ["REMOTE_BY_USER", REMOTE_BY_USER],
]

const emitHeaderConstants = (): string => {
  const lines = ["pub mod headers {"]

  for (const [name, value] of HEADER_CONSTANTS) {
    lines.push(`    pub const ${name}: &str = ${JSON.stringify(value)};`)
  }

  lines.push("}")

  return lines.join("\n")
}

const emitCapabilityConstants = (): string => {
  const lines = ["pub mod capabilities {"]

  for (const key of Object.keys(CAPABILITIES).sort(asciiCompare)) {
    lines.push(`    pub const ${toConstCase(key)}: &str = ${JSON.stringify(key)};`)
  }

  lines.push("}")

  return lines.join("\n")
}

interface EndpointInfo {
  readonly constName: string
  readonly id: string
  readonly method: MethodName
  readonly path: string
  readonly sse: boolean
}

const emitEndpointsModule = (endpoints: ReadonlyArray<EndpointInfo>): string => {
  const lines: Array<string> = [
    "#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]",
    "pub enum HttpMethod {",
    "    Get,",
    "    Post,",
    "    Put,",
    "    Patch,",
    "    Delete,",
    "}",
    "",
    "impl HttpMethod {",
    "    pub const fn as_str(self) -> &'static str {",
    "        match self {",
    '            Self::Get => "GET",',
    '            Self::Post => "POST",',
    '            Self::Put => "PUT",',
    '            Self::Patch => "PATCH",',
    '            Self::Delete => "DELETE",',
    "        }",
    "    }",
    "}",
    "",
    "#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]",
    "pub struct Endpoint {",
    "    pub id: &'static str,",
    "    pub method: HttpMethod,",
    "    pub path: &'static str,",
    "    pub sse: bool,",
    "}",
    "",
    "pub mod endpoints {",
    "    use super::{Endpoint, HttpMethod};",
    "",
  ]

  for (const ep of endpoints) {
    lines.push(`    pub const ${ep.constName}: Endpoint = Endpoint {`)
    lines.push(`        id: ${JSON.stringify(ep.id)},`)
    lines.push(`        method: HttpMethod::${methodVariant(ep.method)},`)
    lines.push(`        path: ${JSON.stringify(ep.path)},`)
    lines.push(`        sse: ${ep.sse},`)
    lines.push("    };")
  }

  lines.push("")
  lines.push("    pub const ALL: &[Endpoint] = &[")

  for (const ep of endpoints) {
    lines.push(`        ${ep.constName},`)
  }

  lines.push("    ];")
  lines.push("}")

  return lines.join("\n")
}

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

export const renderRust = (): string => {
  const spec = OpenApi.fromApi(VibestApi)
  const componentMap = new Map<string, JsonSchemaNode>()
  const componentNames = Object.keys(spec.components.schemas).sort(asciiCompare)

  for (const name of componentNames) {
    componentMap.set(name, decodeSchemaNode(spec.components.schemas[name]))
  }

  const state: EmitterState = {
    components: componentMap,
    declared: new Set(componentNames.map(rustTypeName)),
    blocks: [],
  }

  for (const name of componentNames) {
    emitNamedSchema(state, rustTypeName(name), componentMap.get(name)!)
  }

  const endpoints: Array<EndpointInfo> = []
  const sortedPaths = Object.keys(spec.paths).sort(asciiCompare)

  for (const routePath of sortedPaths) {
    const pathItem = spec.paths[routePath]

    if (pathItem === undefined) continue

    for (const [method, operation] of decodeOperationRecord(pathItem)) {
      const opPascal = toPascalCase(operation.operationId)
      const okResponse = operation.responses[200]
      const sseMedia = okResponse?.content?.["text/event-stream"]
      const jsonMedia = okResponse?.content?.["application/json"]
      const isSse = sseMedia !== undefined

      endpoints.push({
        constName: toConstCase(operation.operationId),
        id: operation.operationId,
        method,
        path: routePath,
        sse: isSse,
      })

      const queryParams = operation.parameters.filter((param) => param.in === "query")

      if (queryParams.length > 0) {
        const queryProps: Record<string, JsonSchemaNode> = {}
        const queryRequired: Array<string> = []

        for (const param of queryParams) {
          queryProps[param.name] = decodeSchemaNode(param.schema)

          if (param.required) queryRequired.push(param.name)
        }

        const queryName = allocateName(state, `${opPascal}Query`)
        emitObjectStruct(state, queryName, queryProps, queryRequired)
      }

      const reqMedia = operation.requestBody?.content["application/json"]

      if (reqMedia !== undefined) {
        const reqName = allocateName(state, `${opPascal}Request`)
        emitNamedSchema(state, reqName, decodeSchemaNode(reqMedia.schema))
      }

      if (jsonMedia !== undefined) {
        const respName = allocateName(state, `${opPascal}Response`)
        emitNamedSchema(state, respName, decodeSchemaNode(jsonMedia.schema))
      }

      if (sseMedia !== undefined) {
        const sseSchema = decodeSchemaNode(sseMedia.schema)
        const dataSchema = sseSchema.properties?.data?.contentSchema

        if (dataSchema !== undefined) {
          const eventName = allocateName(state, `${opPascal}Event`)
          emitNamedSchema(state, eventName, dataSchema)
        }
      }
    }
  }

  const sections: Array<string> = [
    "#![allow(clippy::large_enum_variant)]",
    "",
    "use std::collections::BTreeMap;",
    "",
    "use serde::{Deserialize, Serialize};",
    "",
    emitHeaderConstants(),
    "",
    emitCapabilityConstants(),
    "",
    emitEndpointsModule(endpoints),
    "",
    ...state.blocks.flatMap((block, index) => (index === 0 ? [block] : ["", block])),
    "",
  ]

  return sections.join("\n")
}

if (import.meta.main) {
  fs.mkdirSync(path.dirname(GENERATED_RS), { recursive: true })
  fs.writeFileSync(GENERATED_RS, renderRust())
}
