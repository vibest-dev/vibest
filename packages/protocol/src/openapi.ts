import { HarnessTools } from "@vibest/schema/harness-tools"
import {
  APP_HEADER,
  AUTHORIZATION_HEADER,
  DIRECTORY_HEADER,
  GENERATION_HEADER,
  HARNESS_HEADER,
  HEADERS,
  ENVIRONMENT_ID_HEADER,
  PREFER_HEADER,
  PROTOCOL_HEADER,
  SESSION_HEADER,
  VIA_HEADER,
} from "@vibest/schema/headers"
import { ID } from "@vibest/schema/id"
import { Spilled } from "@vibest/schema/spill"
import { Context, type JsonSchema, Option, Schema } from "effect"
import { HttpApi, type HttpApiGroup, type HttpApiMiddleware, OpenApi } from "effect/http-api"

import { AccessAnnotation, type AccessLevel, type Here, HereAnnotation } from "./endpoint.ts"
import { AgentMiddleware, ProtocolMiddleware } from "./middleware.ts"
import { GENERATION } from "./protocol.ts"

const CALLER_HEADERS = [SESSION_HEADER, HARNESS_HEADER, APP_HEADER, DIRECTORY_HEADER]
const PEER_HEADERS = [GENERATION_HEADER, VIA_HEADER]
const STABLE = new Set(["server.ping", "server.stop", "server.upgrade"])
const METHODS: ReadonlyArray<OpenApi.OpenAPISpecMethodName> = ["get", "post", "put", "patch", "delete"]

const described = (name: string) => HEADERS.find((header) => header.name === name)?.description ?? name

const parameter = (name: string, required: boolean): OpenApi.OpenAPISpecParameter => ({
  name,
  in: "header",
  required,
  description: described(name),
  schema: { type: "string", ...(name === ENVIRONMENT_ID_HEADER && { pattern: ID.source }) },
})

interface Declared {
  readonly headers: ReadonlyArray<OpenApi.OpenAPISpecParameter>
  readonly extensions: {
    readonly "x-vibest-access": AccessLevel
    readonly "x-vibest-here"?: Here
    readonly "x-vibest-header-sets"?: ReadonlyArray<ReadonlyArray<string>>
  }
}

const runs = (middleware: ReadonlySet<HttpApiMiddleware.AnyService>, wanted: { readonly key: string }) =>
  [...middleware].some((service) => service.key === wanted.key)

const declared = <Id extends string, Groups extends HttpApiGroup.Constraint>(api: HttpApi.HttpApi<Id, Groups>) => {
  const operations = new Map<string, Declared>()

  HttpApi.reflect(api, {
    onGroup: () => undefined,
    onEndpoint: ({ endpoint, middleware }) => {
      const access = Option.getOrThrow(Context.getOption(endpoint.annotations, AccessAnnotation))
      const here = Option.getOrUndefined(Context.getOption(endpoint.annotations, HereAnnotation))
      const remote = here === undefined || [access].flat().includes("remote")
      const ping = endpoint.identifier === "server.ping"
      const peer = access === "remote"
      const agent = runs(middleware, AgentMiddleware)
      const protocol = runs(middleware, ProtocolMiddleware) && !peer
      const either = protocol && remote && !ping

      operations.set(endpoint.identifier, {
        headers: [
          ...(protocol ? [parameter(PROTOCOL_HEADER, !either)] : []),
          ...(ping ? [] : CALLER_HEADERS.map((name) => parameter(name, agent && name === SESSION_HEADER))),
          ...(here === undefined ? [parameter(ENVIRONMENT_ID_HEADER, false)] : []),
          ...(remote && !ping
            ? PEER_HEADERS.map((name) => parameter(name, peer && !STABLE.has(endpoint.identifier)))
            : []),
        ],
        extensions: {
          "x-vibest-access": access,
          ...(here !== undefined && { "x-vibest-here": here }),
          ...(either && { "x-vibest-header-sets": [[PROTOCOL_HEADER], PEER_HEADERS] }),
        },
      })
    },
  })

  return operations
}

const opened = (schema: JsonSchema.JsonSchema): JsonSchema.JsonSchema =>
  JSON.parse(JSON.stringify(schema, (key, value) => (key === "additionalProperties" ? undefined : value)))

const spilled = JSON.parse(JSON.stringify(Schema.toJsonSchemaDocument(Spilled, { onExcessProperty: "error" }).schema))

const withPrefer = (operation: OpenApi.OpenAPISpecOperation) => {
  const content = operation.responses[200]?.content

  if (
    STABLE.has(operation.operationId) ||
    content?.["application/json"] === undefined ||
    content?.["text/event-stream"] !== undefined ||
    operation.parameters.some((header) => header.name === PREFER_HEADER)
  )
    return operation

  return { ...operation, parameters: [...operation.parameters, parameter(PREFER_HEADER, false)] }
}

const withHeaders = (operation: OpenApi.OpenAPISpecOperation, own: Declared | undefined) => {
  if (own === undefined) return operation
  const named = new Set(operation.parameters.map((p) => p.name))

  return {
    ...operation,
    parameters: [...operation.parameters, ...own.headers.filter((header) => !named.has(header.name))],
    security: [{}, { bearer: [] }, { cookie: [] }],
    ...own.extensions,
  }
}

export const withContract =
  <Id extends string, Groups extends HttpApiGroup.Constraint>(api: HttpApi.HttpApi<Id, Groups>) =>
  (spec: Partial<OpenApi.OpenAPISpec>) => {
    const operations = declared(api)

    const paths = Object.fromEntries(
      Object.entries(spec.paths ?? {}).map(([route, item]) => [
        route,
        Object.fromEntries(
          Object.entries(item).map(([key, value]) => {
            const method = METHODS.find((m) => m === key)
            const operation = method === undefined ? undefined : item[method]

            return [
              key,
              operation === undefined
                ? value
                : withPrefer(withHeaders(operation, operations.get(operation.operationId))),
            ]
          }),
        ),
      ]),
    )

    const info = {
      ...spec.info,
      description:
        "On TCP, an Origin header is refused with 403 Forbidden, except from the web UI's own page: a call that carries its sign-in cookie, Host and Origin (when sent) 127.0.0.1:<port>, Sec-Fetch-Site: same-origin and vibest-protocol is the user, as a bearer call is. A closing listener answers 503 ServerStopping. An unknown environment is 404 EnvironmentNotFound. A local generation preflight that refuses the peer is EnvironmentIncompatible; a peer that refuses the protocol answers 409 ProtocolRejected. A forwarded call returns the peer's status and body without rewriting session IDs; prefer is not forwarded, and a Prefer: return=minimal spill is written on the caller. No HTTP answer is EnvironmentUnavailable.",
      "x-vibest-generation": GENERATION,
    }

    const bearer = {
      type: "http",
      scheme: "bearer",
      description: `${described(AUTHORIZATION_HEADER)} (401 Unauthorized, WWW-Authenticate: Bearer)`,
    }

    const cookie = {
      type: "apiKey",
      in: "cookie",
      name: "vibest_web_<port>",
      description:
        "TCP only: the web UI's sign-in, set by GET /auth/enter with a one-time ticket from web.open (HttpOnly, SameSite=Strict, valid until vibestd stops)",
    }

    return {
      ...spec,
      info,
      paths,
      components: {
        ...spec.components,
        schemas: {
          ...Object.fromEntries(
            Object.entries(spec.components?.schemas ?? {}).map(([name, schema]) => [
              name,
              HarnessTools.OPEN.has(name) ? opened(schema) : schema,
            ]),
          ),
          Spilled: spilled,
        },
        securitySchemes: { ...spec.components?.securitySchemes, bearer, cookie },
      },
    }
  }
