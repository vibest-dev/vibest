import { HttpConnector } from "@vibest/client/client"
import { CodeMode, type BuiltinToolsProvider } from "@vibest/core/codemode"
import type { CodeModeTool } from "@vibest/core/codemode/mcp-bridge"
import { PlatformNode } from "@vibest/core/effect/platform"
import { CODEMODE } from "@vibest/protocol/access"
import { VibestApi } from "@vibest/protocol/api"
import { Output } from "@vibest/protocol/output"
import { diagnose, parseConfigText } from "@vibest/schema/config-file"
import { PROTOCOL_HEADER } from "@vibest/schema/headers"
import { Json } from "@vibest/schema/json"
import { Layout } from "@vibest/schema/layout"
import { PROTOCOL } from "@vibest/schema/version"
import { LayerNode } from "@vibest/util/layer-node"
import { SchemaType } from "@vibest/util/schema-type"
import { Effect, FileSystem, Layer, Option, Path, Predicate, Result, Schema } from "effect"
import { HttpClientRequest } from "effect/http"
import { OpenApi } from "effect/http-api"

export * as VibestApiTools from "./vibest-api-tools.ts"

export const VIBEST_NAMESPACE = "vibest"

export const ALLOWED_VIBEST_OPERATIONS: ReadonlySet<string> = new Set(CODEMODE.keys())

export const DEFAULT_VIBEST_API_OPERATIONS: ReadonlyArray<string> = [...CODEMODE].flatMap(([operation, offer]) =>
  offer === "default" ? [operation] : [],
)

type HttpMethod = "GET" | "POST" | "PUT" | "DELETE" | "PATCH"

const HTTP_METHODS: ReadonlyArray<readonly [string, HttpMethod]> = [
  ["get", "GET"],
  ["post", "POST"],
  ["put", "PUT"],
  ["delete", "DELETE"],
  ["patch", "PATCH"],
]

interface ParamPlan {
  readonly name: string
  readonly required: boolean
}

interface OperationPlan {
  readonly toolName: string
  readonly operationId: string
  readonly method: HttpMethod
  readonly routePath: string
  readonly pathParams: ReadonlyArray<ParamPlan>
  readonly queryParams: ReadonlyArray<ParamPlan>
  readonly hasJsonBody: boolean
  readonly description?: string | undefined
  readonly inputSchema: Schema.JsonObject
  readonly output: SchemaType.Declared | undefined
}

const { isJsonObject, parseJsonOption } = Json

const dereferenceSchema = (
  raw: Schema.Json | undefined,
  components: Schema.JsonObject,
  seen: ReadonlySet<string> = new Set(),
): Schema.JsonObject => {
  if (!isJsonObject(raw)) return {}

  if (Predicate.isString(raw.$ref) && raw.$ref.startsWith("#/components/schemas/")) {
    const refName = raw.$ref.slice("#/components/schemas/".length)

    if (seen.has(refName)) return {}
    const target = components[refName]

    if (!isJsonObject(target)) return {}
    const nextSeen = new Set(seen)
    nextSeen.add(refName)

    return dereferenceSchema(target, components, nextSeen)
  }

  const out: Record<string, Schema.Json> = {}

  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue

    if (key === "properties" && isJsonObject(value)) {
      const props: Record<string, Schema.Json> = {}

      for (const [propKey, propVal] of Object.entries(value)) {
        props[propKey] = dereferenceSchema(propVal, components, seen)
      }

      out.properties = props
      continue
    }

    if (key === "items" && isJsonObject(value)) {
      out.items = dereferenceSchema(value, components, seen)
      continue
    }

    if ((key === "anyOf" || key === "oneOf" || key === "allOf") && Array.isArray(value)) {
      out[key] = value.map((item) => dereferenceSchema(item, components, seen))
      continue
    }

    out[key] = value
  }

  return out
}

interface Allowlist {
  readonly operations: ReadonlySet<string>
  readonly problems: ReadonlyArray<string>
}

const DEFAULT_ALLOWLIST: Allowlist = { operations: new Set(DEFAULT_VIBEST_API_OPERATIONS), problems: [] }

const allowlistOf = (setting: Schema.Json | undefined): Allowlist => {
  if (setting === false) return { operations: new Set(), problems: [] }

  if (!Array.isArray(setting)) return DEFAULT_ALLOWLIST
  const unknown = setting.filter((entry) => !Predicate.isString(entry) || !ALLOWED_VIBEST_OPERATIONS.has(entry))

  return {
    operations: new Set(setting.filter((entry) => Predicate.isString(entry) && ALLOWED_VIBEST_OPERATIONS.has(entry))),
    problems:
      unknown.length === 0
        ? []
        : [
            `codemode.vibest lists ${unknown.map((entry) => JSON.stringify(entry)).join(", ")}, which CodeMode does not offer and ignores; the valid keys are ${[...ALLOWED_VIBEST_OPERATIONS].join(", ")}`,
          ],
  }
}

interface ReadAllowlist {
  readonly operations: ReadonlySet<string>
  readonly problems: ReadonlyArray<string>
  readonly retain: boolean
}

const readConfiguredAllowlist = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  home: string,
): Effect.Effect<ReadAllowlist> =>
  Effect.gen(function* () {
    const read: { kind: "text"; text: string } | { kind: "missing" } | { kind: "unreadable"; message: string } =
      yield* fs.readFileString(path.join(home, "vibest.json")).pipe(
        Effect.map((text) => ({ kind: "text" as const, text })),
        Effect.catchTag(
          "PlatformError",
          (error): Effect.Effect<{ kind: "missing" } | { kind: "unreadable"; message: string }> =>
            Predicate.isTagged(error.reason, "NotFound")
              ? Effect.succeed({ kind: "missing" })
              : Effect.succeed({ kind: "unreadable", message: error.message }),
        ),
      )

    if (read.kind === "missing") return { ...DEFAULT_ALLOWLIST, retain: false }

    if (read.kind === "unreadable")
      return {
        operations: new Set<string>(),
        problems: [`vibest.json could not be read (${read.message}); the last valid codemode.vibest allowlist is kept`],
        retain: true,
      }

    const parsed = yield* Effect.try(() => parseConfigText(read.text)).pipe(Effect.result)

    if (Result.isFailure(parsed))
      return {
        operations: new Set<string>(),
        problems: [
          `vibest.json could not be read (${parsed.failure instanceof Error ? parsed.failure.message : String(parsed.failure)}); the last valid codemode.vibest allowlist is kept`,
        ],
        retain: true,
      }

    const found = diagnose(parsed.success)

    if (found.codemodeProblem !== undefined)
      return { operations: new Set<string>(), problems: [found.codemodeProblem], retain: true }

    if (found.codemode === undefined) return { ...DEFAULT_ALLOWLIST, retain: false }

    const allowlist = allowlistOf(found.codemode.vibest)

    return { ...allowlist, retain: false }
  })

const compileAllReadOnlyPlans = (): ReadonlyArray<OperationPlan> => {
  const decodedSpec = parseJsonOption(JSON.stringify(OpenApi.fromApi(VibestApi)))

  if (Option.isNone(decodedSpec) || !isJsonObject(decodedSpec.value) || !isJsonObject(decodedSpec.value.paths)) {
    return []
  }

  const componentsObj = decodedSpec.value.components
  const schemasObj = isJsonObject(componentsObj) ? componentsObj.schemas : undefined
  const components: Schema.JsonObject = isJsonObject(schemasObj) ? schemasObj : {}
  const plans: Array<OperationPlan> = []

  for (const [routePath, pathItem] of Object.entries(decodedSpec.value.paths)) {
    if (!isJsonObject(pathItem)) continue

    for (const [methodKey, method] of HTTP_METHODS) {
      const op = pathItem[methodKey]

      if (!isJsonObject(op) || !Predicate.isString(op.operationId) || !ALLOWED_VIBEST_OPERATIONS.has(op.operationId)) {
        continue
      }

      const pathParams: Array<ParamPlan> = []
      const queryParams: Array<ParamPlan> = []
      const properties: Record<string, Schema.Json> = {}
      const required: Array<string> = []

      if (Array.isArray(op.parameters)) {
        for (const param of op.parameters) {
          if (!isJsonObject(param) || !Predicate.isString(param.name) || !Predicate.isString(param.in)) continue

          if (param.in !== "path" && param.in !== "query") continue
          const isReq = param.required === true || param.in === "path"

          if (param.in === "path") pathParams.push({ name: param.name, required: isReq })
          else queryParams.push({ name: param.name, required: isReq })

          const paramSchema = dereferenceSchema(param.schema, components)

          if (Predicate.isString(param.description) && paramSchema.description === undefined) {
            properties[param.name] = { ...paramSchema, description: param.description }
          } else {
            properties[param.name] = paramSchema
          }

          if (isReq && !required.includes(param.name)) required.push(param.name)
        }
      }

      let hasJsonBody = false

      if (
        isJsonObject(op.requestBody) &&
        isJsonObject(op.requestBody.content) &&
        isJsonObject(op.requestBody.content["application/json"])
      ) {
        const bodySchema = dereferenceSchema(op.requestBody.content["application/json"].schema, components)
        hasJsonBody = true

        if (isJsonObject(bodySchema.properties)) {
          for (const [key, propSchema] of Object.entries(bodySchema.properties)) {
            if (propSchema !== undefined && !(key in properties)) {
              properties[key] = propSchema
            }
          }
        }

        if (Array.isArray(bodySchema.required)) {
          for (const key of bodySchema.required) {
            if (Predicate.isString(key) && !required.includes(key)) required.push(key)
          }
        }
      }

      const description = Predicate.isString(op.summary)
        ? op.summary
        : Predicate.isString(op.description)
          ? op.description
          : undefined

      const inputSchema: Schema.JsonObject = {
        type: "object",
        properties,
        ...(required.length > 0 && { required }),
      }

      const stated = Output.stated(decodedSpec.value, op)

      plans.push({
        toolName: op.operationId.replaceAll(".", "_"),
        operationId: op.operationId,
        method,
        routePath,
        pathParams,
        queryParams,
        hasJsonBody,
        ...(description !== undefined && { description }),
        inputSchema,
        output: SchemaType.declareAt(stated.schema, decodedSpec.value, Output.COMPONENTS),
      })
    }
  }

  return plans.toSorted((a, b) => a.toolName.localeCompare(b.toolName))
}

const ALL_READ_ONLY_PLANS: ReadonlyArray<OperationPlan> = compileAllReadOnlyPlans()

const buildOperationPlans = (allowlist: ReadonlySet<string>): ReadonlyArray<OperationPlan> =>
  allowlist.size === 0 ? [] : ALL_READ_ONLY_PLANS.filter((plan) => allowlist.has(plan.operationId))

export const declaredTools = (allowlist: ReadonlySet<string>) =>
  buildOperationPlans(allowlist).map((plan) => ({
    server: VIBEST_NAMESPACE,
    name: plan.toolName,
    description: plan.description,
    inputSchema: plan.inputSchema,
  }))

const formatHttpError = (status: number, text: string): string => {
  const parsed = parseJsonOption(text)

  if (Option.isSome(parsed) && isJsonObject(parsed.value) && Predicate.isString(parsed.value.message)) {
    return parsed.value.message
  }

  const trimmed = text.trim()

  return trimmed.length > 0 ? trimmed : `HTTP ${status}`
}

export const httpConnectorNode = LayerNode.unbound(HttpConnector.Service)

export const make = Effect.fn("VibestApiTools.make")(function* (): Effect.fn.Return<
  BuiltinToolsProvider,
  never,
  Layout | FileSystem.FileSystem | Path.Path | HttpConnector.Service
> {
  const layout = yield* Layout
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const makeHttp = yield* HttpConnector.Service
  const httpClient = makeHttp(layout.socket)
  let current: Allowlist = { operations: new Set(), problems: [] }
  let settled = false

  const offer = Effect.fn("VibestApiTools.offer")(function* () {
    const read = yield* readConfiguredAllowlist(fs, path, layout.home)

    current = read.retain
      ? { operations: settled ? current.operations : new Set(), problems: read.problems }
      : { operations: read.operations, problems: read.problems }

    if (!read.retain) settled = true

    return { plans: buildOperationPlans(current.operations), problems: current.problems }
  })

  const toolOf = (plan: OperationPlan): CodeModeTool => ({
    server: VIBEST_NAMESPACE,
    name: plan.toolName,
    ...(plan.description !== undefined && { description: plan.description }),
    inputSchema: plan.inputSchema,
    output: plan.output,
    execute: (args) => execute({ tool: plan.toolName, args }),
  })

  const allowlist = Effect.gen(function* () {
    const offered = yield* offer()

    return { tools: offered.plans.map(toolOf), problems: offered.problems }
  })

  const execute: BuiltinToolsProvider["execute"] = ({ tool, args, headers }) =>
    Effect.gen(function* () {
      const plan = (yield* offer()).plans.find((item) => item.toolName === tool)

      if (!plan) {
        return yield* Effect.fail({ message: `Unknown built-in tool "${VIBEST_NAMESPACE}.${tool}"` })
      }

      const argsObj = isJsonObject(args) ? args : {}
      let resolvedPath = plan.routePath
      const consumedKeys = new Set<string>()

      for (const param of plan.pathParams) {
        const value = argsObj[param.name]

        if (value === undefined || value === null) {
          return yield* Effect.fail({
            message: `tools.${VIBEST_NAMESPACE}.${tool} requires parameter "${param.name}"`,
          })
        }

        consumedKeys.add(param.name)
        resolvedPath = resolvedPath.replaceAll(`{${param.name}}`, encodeURIComponent(String(value)))
      }

      const queryParts: Array<string> = []

      for (const param of plan.queryParams) {
        const value = argsObj[param.name]

        if (value === undefined || value === null) {
          if (param.required) {
            return yield* Effect.fail({
              message: `tools.${VIBEST_NAMESPACE}.${tool} requires parameter "${param.name}"`,
            })
          }

          continue
        }

        consumedKeys.add(param.name)
        queryParts.push(`${encodeURIComponent(param.name)}=${encodeURIComponent(String(value))}`)
      }

      const queryString = queryParts.join("&")
      const url = `http://localhost${resolvedPath}${queryString.length > 0 ? `?${queryString}` : ""}`

      const baseHeaders: Record<string, string> =
        headers !== undefined && Object.keys(headers).length > 0
          ? { [PROTOCOL_HEADER]: String(PROTOCOL), ...headers }
          : { [PROTOCOL_HEADER]: String(PROTOCOL) }

      let req = HttpClientRequest.make(plan.method)(url).pipe(HttpClientRequest.setHeaders(baseHeaders))

      if (plan.hasJsonBody) {
        const body: Record<string, Schema.Json> = {}

        for (const [key, value] of Object.entries(argsObj)) {
          if (!consumedKeys.has(key) && value !== undefined) {
            body[key] = value
          }
        }

        req = HttpClientRequest.bodyJsonUnsafe(req, body)
      }

      const response = yield* httpClient.execute(req).pipe(Effect.mapError((error) => ({ message: error.message })))

      const text = yield* response.text.pipe(Effect.mapError((error) => ({ message: error.message })))

      if (response.status < 200 || response.status >= 300) {
        return yield* Effect.fail({ message: formatHttpError(response.status, text) })
      }

      if (response.status === 204 || text.trim().length === 0) {
        return undefined
      }

      const decoded = parseJsonOption(text)

      return Option.isSome(decoded) ? decoded.value : text
    })

  return {
    namespace: VIBEST_NAMESPACE,
    allowlist,
    execute,
  }
})

export const layer = Layer.effect(CodeMode.BuiltinTools, make())

export const node = LayerNode.make({
  service: CodeMode.BuiltinTools,
  layer,
  deps: [PlatformNode.layout, PlatformNode.fileSystem, PlatformNode.path, httpConnectorNode],
})
