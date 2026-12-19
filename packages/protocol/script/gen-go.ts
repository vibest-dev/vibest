import path from "node:path"

import { CALLER_ENV_KEYS, SESSION_ENV_KEYS } from "@vibest/schema/caller-env"
import { CLI_OUTPUTS } from "@vibest/schema/cli-output"
import { ConfigDefaults } from "@vibest/schema/config-file"
import { ENVIRONMENT_ID_HEADER, MINIMAL_ANSWER, PROJECT_HEADER } from "@vibest/schema/headers"
import { ProjectPrefix } from "@vibest/schema/id"
import { generatedId, UUID_V4 } from "@vibest/schema/id-form"
import { LOCAL_PATH_FORMAT } from "@vibest/schema/local-path"
import { SPILL_BYTES } from "@vibest/schema/spill"
import { PROTOCOL } from "@vibest/schema/version"
import { SchemaType } from "@vibest/util/schema-type"
import { Predicate, Schema } from "effect"
import { OpenApi } from "effect/http-api"

import { VibestApi } from "../src/api.ts"
import { Output } from "../src/output.ts"
import { commandExample, type ExampleField } from "./cli-example.ts"
import { endpointLines, type GoEndpoint } from "./go-endpoints.ts"
import {
  COMPONENT_REF_PREFIX,
  HEADER_CONSTANTS,
  type DiscriminatedUnion,
  type EmitterState,
  type JsonSchemaNode,
  allocateName,
  asciiCompare,
  decodeOperationRecord,
  decodeSchemaNode,
  detectDiscriminatedUnion,
  extractStringEnumValues,
  isEmptySchema,
  componentTypeName,
  stripNullable,
  toPascalCase,
  untaggedVariantName,
  unwrapSingleAnyOf,
} from "./openapi-schema.ts"

const PACKAGE_DIR = path.join(import.meta.dirname, "..")
export const GO_TYPES = path.resolve(PACKAGE_DIR, "../../go/api/types.gen.go")
export const GO_ENDPOINTS = path.resolve(PACKAGE_DIR, "../../go/cli/endpoints.gen.go")
export const GO_PROTOCOL = path.resolve(PACKAGE_DIR, "../../go/sock/protocol.gen.go")

export const renderGoProtocol = (): string =>
  `package sock\n\nconst Protocol = "${PROTOCOL}"\n\n${HEADER_CONSTANTS.map(([name, value]) => `const Header${toPascalCase(name)} = ${JSON.stringify(value)}\n`).join("")}\nconst MinimalAnswer = ${JSON.stringify(MINIMAL_ANSWER)}\n\nvar CallerEnvKeys = []string{${CALLER_ENV_KEYS.map((key) => JSON.stringify(key)).join(", ")}}\n\nvar SessionEnvKeys = []string{${SESSION_ENV_KEYS.map((key) => JSON.stringify(key)).join(", ")}}\n\nconst ProjectPrefix = ${JSON.stringify(ProjectPrefix.source)}\nconst EnvironmentIDPattern = ${JSON.stringify(UUID_V4.source)}\nconst SessionIDPattern = ${JSON.stringify(generatedId("ses").source)}\n`

const RAW = "json.RawMessage"

interface GoType {
  readonly expr: string
  readonly nilable: boolean
}

interface Name {
  value: string
}

interface GoState extends EmitterState {
  readonly thunks: Array<() => string>
  readonly pending: Array<() => void>
  readonly nilable: Map<string, boolean>
}

const lazyName = (state: GoState, preferred: string, fallback: string): Name => {
  const name: Name = { value: preferred }
  state.pending.push(() => {
    name.value = allocateName(state, state.declared.has(preferred) ? fallback : preferred)
  })

  return name
}

const pointerTo = (type: GoType): GoType => (type.nilable ? type : { expr: `*${type.expr}`, nilable: true })

const alignRows = (rows: ReadonlyArray<ReadonlyArray<string>>): ReadonlyArray<string> => {
  const widths: Array<number> = []

  for (const row of rows) {
    row.slice(0, -1).forEach((cell, index) => {
      widths[index] = Math.max(widths[index] ?? 0, cell.length)
    })
  }

  return rows.map(
    (row) =>
      `\t${row.map((cell, index) => (index === row.length - 1 ? cell : cell.padEnd(widths[index]! + 1))).join("")}`,
  )
}

const structBlock = (name: string, rows: ReadonlyArray<ReadonlyArray<string>>): string =>
  rows.length === 0 ? `type ${name} struct{}` : [`type ${name} struct {`, ...alignRows(rows), "}"].join("\n")

const methodBlock = (receiver: string, signature: string, body: ReadonlyArray<string>): string =>
  [`func (v ${receiver}) ${signature} {`, ...body.map((line) => `\t${line}`), "}"].join("\n")

const plainMethods = (name: string): ReadonlyArray<string> => [
  methodBlock(name, "MarshalJSON() ([]byte, error)", ["return marshalStruct(v)"]),
  unmarshalMethod(name),
]

const unmarshalMethod = (name: string): string =>
  methodBlock(`*${name}`, "UnmarshalJSON(data []byte) error", ["return serdeUnmarshal(data, v)"])

const enumMethod = (name: string, fields: ReadonlyArray<string>): string =>
  methodBlock(name, "serdeEnum() serdeEnum", [
    `return serdeEnum{${[`name: ${JSON.stringify(name)}`, ...fields].join(", ")}}`,
  ])

const quoteList = (values: ReadonlyArray<string>): string => values.map((value) => JSON.stringify(value)).join(", ")

const componentNilable = (state: GoState, component: string): boolean => {
  const known = state.nilable.get(component)

  if (known !== undefined) return known
  state.nilable.set(component, false)
  const raw = state.components.get(component)
  const result = raw === undefined ? true : nodeNilable(state, raw)
  state.nilable.set(component, result)

  return result
}

const nodeNilable = (state: GoState, raw: JsonSchemaNode): boolean => {
  const { inner, nullable } = stripNullable(unwrapSingleAnyOf(raw))

  if (nullable) return true

  if (inner.$ref !== undefined && inner.$ref.startsWith(COMPONENT_REF_PREFIX)) {
    return componentNilable(state, inner.$ref.slice(COMPONENT_REF_PREFIX.length))
  }

  if (inner.anyOf !== undefined) return false

  if (inner.type === "string" || inner.type === "boolean" || inner.type === "integer" || inner.type === "number") {
    return false
  }

  return !(inner.type === "object" && inner.properties !== undefined)
}

const fieldName = (jsonName: string, used: Set<string>): string => {
  const base = jsonName === "_tag" ? "Tag" : toPascalCase(jsonName)
  let chosen = base
  let suffix = 2

  while (used.has(chosen)) {
    chosen = `${base}${suffix}`
    suffix += 1
  }

  used.add(chosen)

  return chosen
}

const structFields = (
  state: GoState,
  parentName: string,
  properties: Readonly<Record<string, JsonSchemaNode>>,
  requiredList: ReadonlyArray<string> | undefined,
  excludeKey: string | undefined,
): ReadonlyArray<ReadonlyArray<string>> => {
  const required = new Set(requiredList ?? [])
  const used = new Set<string>()
  const rows: Array<ReadonlyArray<string>> = []

  for (const [jsonName, propSchema] of Object.entries(properties)) {
    if (jsonName === excludeKey) continue

    const { inner, nullable } = stripNullable(propSchema)
    const base = resolveGo(state, inner, `${parentName}${toPascalCase(jsonName)}`)
    const name = fieldName(jsonName, used)

    if (!required.has(jsonName)) {
      rows.push([name, pointerTo(base).expr, `\`json:"${jsonName},omitzero"\``])
    } else if (nullable) {
      rows.push([name, pointerTo(base).expr, `\`json:"${jsonName}" vibest:"nullable"\``])
    } else {
      rows.push([name, base.expr, `\`json:"${jsonName}"\``])
    }
  }

  return rows
}

const emitStruct = (
  state: GoState,
  name: string,
  properties: Readonly<Record<string, JsonSchemaNode>>,
  required: ReadonlyArray<string> | undefined,
): void => {
  const rows = structFields(state, name, properties, required, undefined)
  state.thunks.push(() => [structBlock(name, rows), ...plainMethods(name)].join("\n\n"))
}

const emitStringEnum = (state: GoState, name: string, values: ReadonlyArray<string>): void => {
  const used = new Set<string>()

  const constants = values.map((value) => {
    let variant = toPascalCase(value)

    if (used.has(variant)) {
      let index = 2

      while (used.has(`${variant}${index}`)) index += 1
      variant = `${variant}${index}`
    }

    used.add(variant)

    return { value, constant: lazyName(state, `${name}${variant}`, `${name}${variant}Value`) }
  })

  state.thunks.push(() =>
    [
      `type ${name} string`,
      constants.map(({ value, constant }) => `const ${constant.value} ${name} = ${JSON.stringify(value)}`).join("\n"),
      enumMethod(name, [`variants: []string{${quoteList(values)}}`]),
      unmarshalMethod(name),
    ].join("\n\n"),
  )
}

const emitTagged = (state: GoState, name: string, union: DiscriminatedUnion): void => {
  const variants = union.variants.map((variant) => {
    const variantName = toPascalCase(variant.tagValue)
    const props = variant.schema.properties ?? {}
    const hasFields = Object.keys(props).some((key) => key !== union.tagKey)

    const rows = hasFields
      ? structFields(state, `${name}${variantName}`, props, variant.schema.required, union.tagKey)
      : []

    return {
      tag: variant.tagValue,
      field: variantName,
      struct: lazyName(state, `${name}${variantName}`, `${name}${variantName}Variant`),
      rows,
    }
  })

  for (const variant of variants) {
    state.thunks.push(() =>
      [structBlock(variant.struct.value, variant.rows), ...plainMethods(variant.struct.value)].join("\n\n"),
    )
  }

  const tagKey = JSON.stringify(union.tagKey)
  const tags = quoteList(variants.map((variant) => variant.tag))

  state.thunks.push(() =>
    [
      structBlock(
        name,
        variants.map((variant) => [variant.field, `*${variant.struct.value}`]),
      ),
      methodBlock(name, "MarshalJSON() ([]byte, error)", [
        "switch {",
        ...variants.flatMap((variant) => [
          `case v.${variant.field} != nil:`,
          `\treturn marshalTagged(${tagKey}, ${JSON.stringify(variant.tag)}, v.${variant.field})`,
        ]),
        "}",
        `return nil, emptyEnum(${JSON.stringify(name)})`,
      ]),
      enumMethod(name, [`tag: ${tagKey}`, `variants: []string{${tags}}`]),
      unmarshalMethod(name),
    ].join("\n\n"),
  )
}

const emitUntagged = (state: GoState, name: string, branches: ReadonlyArray<JsonSchemaNode>): void => {
  const used = new Set<string>()

  const variants = branches.map((branch, index) => {
    let field = untaggedVariantName(branch, index)

    if (used.has(field)) {
      let suffix = 2

      while (used.has(`${field}${suffix}`)) suffix += 1
      field = `${field}${suffix}`
    }

    used.add(field)

    return { field, type: resolveGo(state, branch, `${name}${field}`).expr }
  })

  state.thunks.push(() =>
    [
      structBlock(
        name,
        variants.map((variant) => [variant.field, `*${variant.type}`]),
      ),
      methodBlock(name, "MarshalJSON() ([]byte, error)", [
        "switch {",
        ...variants.flatMap((variant) => [
          `case v.${variant.field} != nil:`,
          `\treturn json.Marshal(v.${variant.field})`,
        ]),
        "}",
        `return nil, emptyEnum(${JSON.stringify(name)})`,
      ]),
      enumMethod(name, ["untagged: true"]),
      unmarshalMethod(name),
    ].join("\n\n"),
  )
}

const emitAlias = (state: GoState, name: string, target: string): void => {
  state.thunks.push(() => `type ${name} = ${target}`)
}

const emitNamed = (state: GoState, name: string, rawNode: JsonSchemaNode): void => {
  const { inner, nullable } = stripNullable(unwrapSingleAnyOf(rawNode))

  if (nullable) {
    emitAlias(state, name, pointerTo(resolveGo(state, inner, `${name}Value`)).expr)

    return
  }

  if (inner.$ref !== undefined && inner.$ref.startsWith(COMPONENT_REF_PREFIX)) {
    emitAlias(state, name, componentTypeName(inner.$ref.slice(COMPONENT_REF_PREFIX.length)))

    return
  }

  if (inner.anyOf !== undefined) {
    const discriminated = detectDiscriminatedUnion(inner.anyOf, state.components)

    if (discriminated !== undefined) emitTagged(state, name, discriminated)
    else emitUntagged(state, name, inner.anyOf)

    return
  }

  const enumValues = extractStringEnumValues(inner)

  if (enumValues !== undefined && enumValues.length >= 2) {
    emitStringEnum(state, name, enumValues)

    return
  }

  if (inner.type === "object" && inner.properties !== undefined) {
    emitStruct(state, name, inner.properties, inner.required)

    return
  }

  emitAlias(state, name, resolveGo(state, inner, name).expr)
}

const resolveGo = (state: GoState, rawNode: JsonSchemaNode, hintName: string): GoType => {
  const node = unwrapSingleAnyOf(rawNode)

  if (node.$ref !== undefined && node.$ref.startsWith(COMPONENT_REF_PREFIX)) {
    const component = node.$ref.slice(COMPONENT_REF_PREFIX.length)

    return { expr: componentTypeName(component), nilable: componentNilable(state, component) }
  }

  if (isEmptySchema(node)) return { expr: RAW, nilable: true }

  if (node.anyOf !== undefined) {
    const { inner, nullable } = stripNullable(node)

    if (nullable) return pointerTo(resolveGo(state, inner, hintName))

    if (inner.anyOf === undefined) return resolveGo(state, inner, hintName)

    const name = allocateName(state, hintName)
    const discriminated = detectDiscriminatedUnion(inner.anyOf, state.components)

    if (discriminated !== undefined) emitTagged(state, name, discriminated)
    else emitUntagged(state, name, inner.anyOf)

    return { expr: name, nilable: false }
  }

  if (node.type === "null") return { expr: "*struct{}", nilable: true }

  if (node.type === "boolean") return { expr: "bool", nilable: false }

  if (node.type === "integer") return { expr: "int64", nilable: false }

  if (node.type === "number") return { expr: "Float", nilable: false }

  if (node.type === "string") {
    const enumValues = extractStringEnumValues(node)

    if (enumValues !== undefined && enumValues.length >= 2) {
      const name = allocateName(state, hintName)
      emitStringEnum(state, name, enumValues)

      return { expr: name, nilable: false }
    }

    return { expr: "string", nilable: false }
  }

  if (node.type === "array") {
    const itemSchema = node.items ?? node.prefixItems?.[0]

    if (itemSchema === undefined) return { expr: `[]${RAW}`, nilable: true }

    return { expr: `[]${resolveGo(state, itemSchema, `${hintName}Item`).expr}`, nilable: true }
  }

  if (node.type === "object") {
    if (node.properties !== undefined) {
      const name = allocateName(state, hintName)
      emitStruct(state, name, node.properties, node.required)

      return { expr: name, nilable: false }
    }

    if (node.additionalProperties !== undefined && !Predicate.isBoolean(node.additionalProperties)) {
      const value = resolveGo(state, node.additionalProperties, `${hintName}Value`)

      return { expr: `map[string]${value.expr}`, nilable: true }
    }

    return { expr: `map[string]${RAW}`, nilable: true }
  }

  return { expr: RAW, nilable: true }
}

export const renderGoTypes = (): string => {
  const spec = OpenApi.fromApi(VibestApi)
  const components = new Map<string, JsonSchemaNode>()
  const componentNames = Object.keys(spec.components.schemas).sort(asciiCompare)

  for (const name of componentNames) {
    components.set(name, decodeSchemaNode(spec.components.schemas[name]))
  }

  const state: GoState = {
    components,
    declared: new Set(componentNames.map(componentTypeName)),
    blocks: [],
    thunks: [],
    pending: [],
    nilable: new Map(),
  }

  for (const name of componentNames) {
    emitNamed(state, componentTypeName(name), components.get(name)!)
  }

  const defaults = Schema.toJsonSchemaDocument(ConfigDefaults)
  emitNamed(state, allocateName(state, "ConfigDefaults"), decodeSchemaNode(defaults.definitions["ConfigDefaults"]))

  const endpoints: Array<GoEndpoint> = []

  for (const routePath of Object.keys(spec.paths).sort(asciiCompare)) {
    const pathItem = spec.paths[routePath]

    if (pathItem === undefined) continue

    for (const [method, operation] of decodeOperationRecord(pathItem)) {
      const opPascal = toPascalCase(operation.operationId)
      const okResponse = operation.responses[200]
      const sseMedia = okResponse?.content?.["text/event-stream"]
      const jsonMedia = okResponse?.content?.["application/json"]

      const endpoint: GoEndpoint = {
        constName: `Endpoint${opPascal}`,
        id: operation.operationId,
        method: method.toUpperCase(),
        path: routePath,
        sse: sseMedia !== undefined,
      }

      endpoints.push(endpoint)

      const queryParams = operation.parameters.filter((param) => param.in === "query")

      if (queryParams.length > 0) {
        const queryProps: Record<string, JsonSchemaNode> = {}
        const queryRequired: Array<string> = []

        for (const param of queryParams) {
          queryProps[param.name] = decodeSchemaNode(param.schema)

          if (param.required) queryRequired.push(param.name)
        }

        emitStruct(state, allocateName(state, `${opPascal}Query`), queryProps, queryRequired)
      }

      const reqMedia = operation.requestBody?.content["application/json"]

      if (reqMedia !== undefined) {
        emitNamed(state, allocateName(state, `${opPascal}Request`), decodeSchemaNode(reqMedia.schema))
      }

      if (jsonMedia !== undefined) {
        endpoint.response = allocateName(state, `${opPascal}Response`)
        emitNamed(state, endpoint.response, decodeSchemaNode(jsonMedia.schema))
      }

      const dataSchema =
        sseMedia === undefined ? undefined : decodeSchemaNode(sseMedia.schema).properties?.data?.contentSchema

      if (dataSchema !== undefined) {
        emitNamed(state, allocateName(state, `${opPascal}Event`), dataSchema)
      }
    }
  }

  for (const allocate of state.pending) allocate()

  const header = ["package api", "", 'import "encoding/json"', "", ...endpointLines(endpoints)]

  return [header.join("\n"), ...state.thunks.map((thunk) => thunk())].join("\n\n") + "\n"
}

type Json = Schema.Json

const isJsonObject = (value: Json | undefined): value is Schema.JsonObject =>
  Predicate.isObject(value) && !Array.isArray(value)

const member = (value: Json | undefined, key: string): Json | undefined =>
  isJsonObject(value) ? value[key] : undefined

const entries = (value: Json | undefined): ReadonlyArray<readonly [string, Json]> =>
  isJsonObject(value) ? Object.entries(value) : []

const items = (value: Json | undefined): ReadonlyArray<Json> => (Array.isArray(value) ? value : [])

const text = (value: Json | undefined): string | undefined => (Predicate.isString(value) ? value : undefined)

const texts = (value: Json | undefined): ReadonlyArray<string> => items(value).filter(Predicate.isString)

const isNull = (value: Json | undefined): boolean => value === undefined || value === null

const resolveSchema = (root: Json, schema: Json | undefined): Json | undefined => {
  const reference = text(member(schema, "$ref"))

  const target =
    reference === undefined
      ? schema
      : member(member(member(root, "components"), "schemas"), reference.split("/").at(-1)!)

  const options = member(target, "anyOf")

  if (!Array.isArray(options)) return target

  const found = options.map((option) => resolveSchema(root, option)).find((option) => member(option, "type") !== "null")

  if (found === undefined) throw new Error("a non-null schema")

  return found
}

interface FieldKind {
  readonly kind: string
  readonly list: boolean
  readonly choices: ReadonlyArray<string>
}

const fieldKind = (root: Json, schema: Json | undefined): FieldKind => {
  const resolved = resolveSchema(root, schema)
  const values = member(resolved, "enum")

  if (Array.isArray(values)) {
    const choices = values.map((value) => {
      if (!Predicate.isString(value)) throw new Error("string enum")

      return value
    })

    if (choices.length === 2 && choices[0] === "true" && choices[1] === "false")
      return { kind: "Bool", list: false, choices: [] }

    return { kind: "Text", list: false, choices }
  }

  const type = text(member(resolved, "type"))

  if (type === "string") return { kind: "Text", list: false, choices: [] }

  if (type === "integer" || type === "number") return { kind: "Int", list: false, choices: [] }

  if (type === "boolean") return { kind: "Bool", list: false, choices: [] }

  if (type === "array") {
    const item = member(resolved, "items")

    if (member(resolveSchema(root, item), "type") === "object") return { kind: "JSON", list: true, choices: [] }

    return { ...fieldKind(root, item), list: true }
  }

  throw new Error(`x-cli cannot express a field of type ${String(type)}`)
}

const kebab = (field: string): string => field.replaceAll(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)

const goStrings = (values: ReadonlyArray<string>): string => `[]string{${quoteList(values)}}`

const goRune = (ch: string): string =>
  ch === "'" || ch === "\\" ? `'\\${ch}'` : /^[\x20-\x7e]$/.test(ch) ? `'${ch}'` : String(ch.codePointAt(0))

const GO_OUTPUTS = new Map([
  ["terminal", "OutputTerminal"],
  ["none", "OutputNone"],
  ["array", "OutputArray"],
  ["object", "OutputObject"],
  ["page", "OutputPage"],
])

interface CliField {
  readonly field: string
  readonly place: "Path" | "Query" | "Body"
  readonly required: boolean
  readonly schema: Json | undefined
}

const fileObject = (root: Json, schema: Json | undefined) => {
  const resolved = nonNull(root, schema)

  if (member(resolved, "type") !== "object") return []
  const properties = entries(member(resolved, "properties"))

  const fixed = properties.flatMap(([name, property]) => {
    const values = member(nonNull(root, property), "enum")

    return Array.isArray(values) && values.length === 1 ? [[name, values[0]] as const] : []
  })

  const into = properties.filter(([name]) => !fixed.some(([fixedName]) => fixedName === name))

  if (into.length !== 1 || fieldKind(root, into[0]![1]).kind !== "Text")
    throw new Error("x-cli file reads into a string, or an object of one string beside fixed members")

  return [`Into: ${JSON.stringify(into[0]![0])}`, `Fixed: ${JSON.stringify(JSON.stringify(Object.fromEntries(fixed)))}`]
}

const renderParam = (root: Json, cli: Json, args: ReadonlyArray<string>, input: CliField): string => {
  const raw = member(member(cli, "fields"), input.field)
  const help = Predicate.isString(raw) ? raw : text(member(raw, "help"))
  const entry = Predicate.isString(raw) ? undefined : raw
  const file = member(entry, "file") === true
  const wrapped = file ? fileObject(root, input.schema) : []
  const typed = wrapped.length > 0 ? { kind: "Text", list: false, choices: [] } : fieldKind(root, input.schema)
  const flag = text(member(entry, "flag"))
  const kind = member(entry, "integer") === true ? "Int" : flag === undefined ? typed.kind : "Bool"
  const short = text(member(entry, "short"))
  const index = args.indexOf(input.field)
  const fallback = member(entry, "default")
  const nonEmpty = member(entry, "nonEmpty")

  const parts = [
    `Field: ${JSON.stringify(input.field)}`,
    `Name: ${JSON.stringify(text(member(entry, "name")) ?? kebab(input.field))}`,
    ...(short === undefined || short.length === 0 ? [] : [`Short: ${goRune([...short][0]!)}`]),
    `Help: ${JSON.stringify(help ?? "")}`,
    `Place: Place${input.place}`,
    `Kind: Kind${kind}`,
    ...(typed.list ? ["List: true"] : []),
    ...(input.required ? ["Required: true"] : []),
    `Index: ${index}`,
    ...(member(entry, "stdin") === true ? ["Stdin: true"] : []),
    ...(file ? ["File: true", ...wrapped] : []),
    ...((Predicate.isBoolean(nonEmpty) ? nonEmpty : input.place === "Path") ? ["NonEmpty: true"] : []),
    ...(typed.choices.length > 0 && flag === undefined ? [`Choices: ${goStrings(typed.choices)}`] : []),
    ...(isNull(fallback) ? [] : [`Default: new(${JSON.stringify(JSON.stringify(fallback))})`]),
    ...(flag === undefined ? [] : [`Flag: ${JSON.stringify(flag)}`]),
  ]

  return `{${parts.join(", ")}}`
}

const hasHeader = (parameters: ReadonlyArray<Json>, name: string): boolean =>
  parameters.some((parameter) => member(parameter, "in") === "header" && member(parameter, "name") === name)

const environmentEligible = (operation: Json, parameters: ReadonlyArray<Json>, fields: ReadonlySet<string>): boolean =>
  hasHeader(parameters, ENVIRONMENT_ID_HEADER) &&
  !fields.has("environmentId") &&
  !(hasHeader(parameters, PROJECT_HEADER) && member(operation, "x-vibest-project") !== "open")

const renderEndpoint = (root: Json, routePath: string, method: string, operation: Json): string => {
  const cli = member(operation, "x-cli")!

  const parameters = items(member(operation, "parameters"))

  const scoped = hasHeader(parameters, PROJECT_HEADER)

  const fields: Array<CliField> = parameters
    .filter((parameter) => member(parameter, "in") !== "header")
    .map((parameter) => ({
      field: text(member(parameter, "name"))!,
      place: member(parameter, "in") === "path" ? "Path" : "Query",
      required: member(parameter, "required") === true,
      schema: member(parameter, "schema"),
    }))

  const body = resolveSchema(
    root,
    member(member(member(member(operation, "requestBody"), "content"), "application/json"), "schema"),
  )

  const required = texts(member(body, "required"))

  for (const [name, schema] of entries(member(body, "properties"))) {
    fields.push({ field: name, place: "Body", required: required.includes(name), schema })
  }

  const hidden = texts(member(cli, "hide"))
  const args = texts(member(cli, "args"))
  const bodyOrder = fields.flatMap((field) => (field.place === "Body" ? [field.field] : []))
  const requestId = fields.some((field) => field.place === "Body" && field.field === "requestId")

  const params = fields.flatMap((field) =>
    (field.place === "Body" && field.field === "requestId") || hidden.includes(field.field)
      ? []
      : [renderParam(root, cli, args, field)],
  )

  const about = text(member(cli, "about"))!
  const aliases = texts(member(cli, "aliases"))

  const parts = [
    `Command: ${goStrings(text(member(cli, "command"))!.split(" "))}`,
    `Method: ${JSON.stringify(method.toUpperCase())}`,
    `Path: ${JSON.stringify(routePath)}`,
    `Brief: ${JSON.stringify(text(member(cli, "brief")) ?? about)}`,
    `About: ${JSON.stringify(about)}`,
    `Output: ${GO_OUTPUTS.get(text(member(cli, "output")) ?? "") ?? "OutputJSON"}`,
    `Operation: ${JSON.stringify(text(member(operation, "operationId")))}`,
    ...(Predicate.isObject(body) && !Array.isArray(body) ? ["HasBody: true"] : []),
    ...(requestId ? ["RequestID: true"] : []),
    ...(member(cli, "preflight") === true ? ["Preflight: true"] : []),
    ...(scoped ? ["Project: true"] : []),
    ...(aliases.length > 0 ? [`Aliases: ${goStrings(aliases)}`] : []),
    ...(bodyOrder.length > 0 ? [`Body: ${goStrings(bodyOrder)}`] : []),
    ...(params.length > 0 ? [`Params: []Param{${params.join(", ")}}`] : []),
  ]

  return `\t{${parts.join(", ")}},`
}

const CLI_CALLERS: ReadonlyArray<string> = ["open", "session", "agent", "owner", "user", "cli", "self"]

const RESERVED_FLAGS: ReadonlyArray<string> = ["data", "help", "full"]

const NON_FINITE: ReadonlyArray<string> = ["Infinity", "-Infinity", "NaN"]

const callableFromCli = (access: Json | undefined): boolean =>
  [access].flat().some((kind) => Predicate.isString(kind) && CLI_CALLERS.includes(kind))

const listed = (operation: Json): boolean =>
  callableFromCli(member(operation, "x-vibest-access")) && member(operation, "x-vibest-raw") !== false

const localPath = (root: Json, schema: Json | undefined): boolean => {
  const resolved = nonNull(root, schema)
  const leaf = member(resolved, "type") === "array" ? nonNull(root, member(resolved, "items")) : resolved

  return member(leaf, "format") === LOCAL_PATH_FORMAT
}

const nonNull = (root: Json, schema: Json | undefined): Json | undefined => {
  const reference = text(member(schema, "$ref"))

  const target =
    reference === undefined
      ? schema
      : member(member(member(root, "components"), "schemas"), reference.split("/").at(-1)!)

  const options = items(member(target, "anyOf")).filter(
    (option) =>
      member(option, "type") !== "null" && !NON_FINITE.every((value) => texts(member(option, "enum")).includes(value)),
  )

  return options.length === 1 ? nonNull(root, options[0]) : target
}

interface OperationField {
  readonly kind: string
  readonly list: boolean
  readonly type: string
  readonly choices: ReadonlyArray<string>
}

const scalarField = (root: Json, schema: Json | undefined): OperationField => {
  const resolved = nonNull(root, schema)
  const values = member(resolved, "enum")
  const type = text(member(resolved, "type"))

  if (Array.isArray(values) && values.every(Predicate.isString)) {
    if (values.length === 2 && values.includes("true") && values.includes("false"))
      return { kind: "Bool", list: false, type: "boolean", choices: [] }

    return { kind: "Text", list: false, type: "string", choices: values }
  }

  if (type === "string") return { kind: "Text", list: false, type: "string", choices: [] }

  if (type === "integer") return { kind: "Int", list: false, type: "integer", choices: [] }

  if (type === "number") return { kind: "Number", list: false, type: "number", choices: [] }

  if (type === "boolean") return { kind: "Bool", list: false, type: "boolean", choices: [] }

  if (type === "array") {
    const item = scalarField(root, member(resolved, "items"))

    return item.kind === "JSON" || item.list
      ? { kind: "JSON", list: false, type: `${item.type}[]`, choices: [] }
      : { ...item, list: true, type: `${item.type}[]` }
  }

  return { kind: "JSON", list: false, type: type === "object" ? "object" : "json", choices: [] }
}

const renderOperationField = (
  root: Json,
  name: string,
  place: "Path" | "Query" | "Body",
  required: boolean,
  schema: Json | undefined,
  about: string | undefined,
): string => {
  if (RESERVED_FLAGS.includes(kebab(name)))
    throw new Error(`a field named ${name} collides with vibest api's own --${kebab(name)}`)

  const field = scalarField(root, schema)

  const parts = [
    `Name: ${JSON.stringify(name)}`,
    `Place: Place${place}`,
    `Type: ${JSON.stringify(field.type)}`,
    `Kind: Kind${field.kind}`,
    ...(field.list ? ["List: true"] : []),
    ...(required ? ["Required: true"] : []),
    ...(localPath(root, schema) ? ["LocalPath: true"] : []),
    ...(about === undefined ? [] : [`About: ${JSON.stringify(about)}`]),
    ...(field.choices.length > 0 ? [`Choices: ${goStrings(field.choices)}`] : []),
  ]

  return `{${parts.join(", ")}}`
}

const described = (root: Json, schema: Json | undefined): string | undefined =>
  text(member(schema, "description")) ??
  items(member(schema, "allOf"))
    .map((part) => text(member(part, "description")))
    .find(Predicate.isString) ??
  text(member(nonNull(root, schema), "description"))

const cliHelp = (operation: Json, name: string): string | undefined => {
  const entry = member(member(member(operation, "x-cli"), "fields"), name)

  if (member(entry, "stdin") === true || member(entry, "file") === true) return undefined

  return text(entry) ?? text(member(entry, "help"))
}

const renderOperation = (root: Json, routePath: string, method: string, operation: Json): string => {
  const id = text(member(operation, "operationId"))!
  const parameters = items(member(operation, "parameters"))
  const fields: Array<string> = []
  const shown: Array<ExampleField> = []
  const names = new Set<string>()

  const add = (
    name: string,
    place: "Path" | "Query" | "Body",
    required: boolean,
    schema: Json | undefined,
    about: string | undefined,
  ) => {
    if (names.has(name)) throw new Error(`${id} has two fields named ${name}`)
    names.add(name)
    const scalar = scalarField(root, schema)
    shown.push({ name, required, schema, kind: scalar.kind, list: scalar.list, choices: scalar.choices })
    fields.push(renderOperationField(root, name, place, required, schema, about))
  }

  for (const parameter of parameters) {
    const place = member(parameter, "in")

    if (place !== "path" && place !== "query") continue
    add(
      text(member(parameter, "name"))!,
      place === "path" ? "Path" : "Query",
      member(parameter, "required") === true,
      member(parameter, "schema"),
      text(member(parameter, "description")) ??
        described(root, member(parameter, "schema")) ??
        cliHelp(operation, text(member(parameter, "name"))!),
    )
  }

  const content = member(member(operation, "requestBody"), "content")
  const bodySchema = member(member(content, "application/json"), "schema")
  const body = nonNull(root, bodySchema)
  const required = texts(member(body, "required"))

  for (const [name, schema] of entries(member(body, "properties"))) {
    add(name, "Body", required.includes(name), schema, described(root, schema) ?? cliHelp(operation, name))
  }

  const summary = text(member(operation, "summary")) ?? id
  const stated = Output.stated(root, operation)
  const returned = SchemaType.declareAt(stated.schema, root, Output.COMPONENTS)
  const success = member(member(member(operation, "responses"), "200"), "content")

  const parts = [
    `ID: ${JSON.stringify(id)}`,
    `Group: ${JSON.stringify(texts(member(operation, "tags"))[0] ?? id.split(".")[0])}`,
    `Method: ${JSON.stringify(method.toUpperCase())}`,
    `Path: ${JSON.stringify(routePath)}`,
    `Summary: ${JSON.stringify(summary)}`,
    ...(text(member(operation, "description")) === undefined
      ? []
      : [`About: ${JSON.stringify(text(member(operation, "description")))}`]),
    ...(member(success, "text/event-stream") === undefined ? [] : ["Stream: true"]),
    ...(member(success, "application/octet-stream") === undefined ? [] : ["Binary: true"]),
    ...(member(operation, "requestBody") === undefined ? [] : ["HasBody: true"]),
    ...(hasHeader(parameters, PROJECT_HEADER) ? ["Project: true"] : []),
    ...(environmentEligible(operation, parameters, names) ? ["Environment: true"] : []),
    ...(member(operation, "x-vibest-raw") === false ? [] : ["Raw: true"]),
    `Example: ${JSON.stringify(commandExample(root, id, shown, bodySchema))}`,
    ...(fields.length > 0 ? [`Fields: []Field{${fields.join(", ")}}`] : []),
    ...(returned === undefined ? [] : [`Returns: ${JSON.stringify(SchemaType.text(returned))}`]),
    ...(stated.paged ? ["Paged: true"] : []),
    ...(stated.errors.length > 0 ? [`Errors: ${goStrings(stated.errors)}`] : []),
  ]

  return `\t{${parts.join(", ")}},`
}

const operationsTagged = (root: Json, tag: string): ReadonlyArray<Json> =>
  entries(member(root, "paths")).flatMap(([, methods]) =>
    entries(methods)
      .filter(([, operation]) => texts(member(operation, "tags"))[0] === tag)
      .map(([, operation]) => operation),
  )

const cliType = (schema: Schema.Top): string => {
  const document = Schema.toJsonSchemaDocument(schema)
  const defs: Schema.JsonObject = JSON.parse(JSON.stringify({ ...document.schema, $defs: document.definitions }))

  return SchemaType.text(SchemaType.declare(defs, defs, "#/$defs/"))
}

const cliOutputs = (): ReadonlyArray<readonly [string, string]> =>
  Object.entries(CLI_OUTPUTS).map(([name, schema]) => [name, cliType(schema)])

export const renderGoEndpoints = (root: Json): string => {
  const lines = ["package cli", "", "var Endpoints = []Endpoint{"]

  for (const [routePath, methods] of entries(member(root, "paths"))) {
    for (const [method, operation] of entries(methods)) {
      if (!isNull(member(operation, "x-cli"))) lines.push(renderEndpoint(root, routePath, method, operation))
    }
  }

  lines.push("}", "", "var Groups = []Group{")

  for (const tag of items(member(root, "tags"))) {
    const name = text(member(tag, "name"))!
    const about = text(member(tag, "description"))

    if (about === undefined) throw new Error(`the ${name} group has no description`)

    if (operationsTagged(root, name).some(listed))
      lines.push(`\t{Name: ${JSON.stringify(name)}, About: ${JSON.stringify(about)}},`)
  }

  lines.push("}", "", "var Operations = []Operation{")

  for (const [routePath, methods] of entries(member(root, "paths"))) {
    for (const [method, operation] of entries(methods)) {
      if (callableFromCli(member(operation, "x-vibest-access")))
        lines.push(renderOperation(root, routePath, method, operation))
    }
  }

  lines.push(
    "}",
    "",
    `const SpillBytes = ${SPILL_BYTES}`,
    "",
    `var CLIOutputs = map[string]string{${cliOutputs()
      .map(([name, type]) => `${JSON.stringify(name)}: ${JSON.stringify(type)}`)
      .join(", ")}}`,
    "",
  )

  return lines.join("\n")
}
