import fs from "node:fs"

import { assert, describe, it } from "@effect/vitest"
import { OPENAPI_JSON } from "@vibest/protocol/script/contract"
import { HttpApi, OpenApi } from "effect/http-api"

import { STABLE_CALLS } from "../src/access.ts"
import { VibestApi } from "../src/api.ts"

const ENDPOINT_NAME = /^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/
const EXPERIMENTAL_ENDPOINT_NAME = /^experimental\.[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/

const endpointNameFor = (path: string) =>
  path.startsWith("/api/experimental/") ? EXPERIMENTAL_ENDPOINT_NAME : ENDPOINT_NAME

const GROUP_NAME = /^server\.[a-z]+$/
const PATH_SEGMENT = /^(:[a-zA-Z]+|[a-z][a-z0-9]*(-[a-z0-9]+)*)$/
const VERSION_SEGMENT = /^v[0-9]+$/

const HTTP_STATUS = /^[1-5][0-9]{2}$/

describe("openapi patterns", () => {
  it("every endpoint uses a <group>.<action> identifier, prefixed experimental. under /api/experimental/, in a server.<domain> group, under /api/ with kebab-case segments", () => {
    const endpoints: Array<{ readonly group: string; readonly name: string; readonly path: string }> = []

    HttpApi.reflect(VibestApi, {
      onGroup: () => undefined,
      onEndpoint: ({ group, endpoint }) => {
        endpoints.push({ group: group.identifier, name: endpoint.identifier, path: endpoint.path })
      },
    })

    assert.isAbove(endpoints.length, 0)

    for (const endpoint of endpoints) {
      assert.match(
        endpoint.name,
        endpointNameFor(endpoint.path),
        `endpoint ${endpoint.name} must match <group>.<action>`,
      )
      assert.isTrue(
        endpoint.path.startsWith("/api/"),
        `endpoint ${endpoint.name} path ${endpoint.path} must start with /api/`,
      )
      assert.match(endpoint.group, GROUP_NAME, `endpoint ${endpoint.name} group must be server.<domain>`)

      for (const segment of endpoint.path.split("/").slice(2))
        assert.match(
          segment,
          PATH_SEGMENT,
          `endpoint ${endpoint.name} path ${endpoint.path} segment must be kebab-case`,
        )

      assert.notMatch(
        endpoint.path.split("/")[2] ?? "",
        VERSION_SEGMENT,
        `endpoint ${endpoint.name} path ${endpoint.path} is versioned`,
      )
    }
  })

  it("every operation in OpenApi has explicit numeric HTTP status codes and matches openapi.json deterministically", () => {
    const generated = OpenApi.fromApi(VibestApi)
    const regenerated = OpenApi.fromApi(VibestApi)
    assert.deepStrictEqual(generated, regenerated)

    const committed = JSON.parse(fs.readFileSync(OPENAPI_JSON, "utf8")) as { readonly openapi: OpenApi.OpenAPISpec }
    assert.deepStrictEqual(generated, committed.openapi)

    const paths = Object.entries(generated.paths)
    assert.isAbove(paths.length, 0)

    for (const [route, item] of paths) {
      assert.isTrue(route.startsWith("/api/"), `route ${route} must start with /api/`)

      for (const method of ["get", "post", "put", "patch", "delete"] as const) {
        const operation = item[method]

        if (operation === undefined) continue
        assert.match(
          operation.operationId ?? "",
          endpointNameFor(route),
          `${method.toUpperCase()} ${route} operationId`,
        )
        const statuses = Object.keys(operation.responses)
        assert.isAbove(statuses.length, 0, `${method.toUpperCase()} ${route} must declare responses`)

        for (const status of statuses) {
          assert.match(status, HTTP_STATUS, `${method.toUpperCase()} ${route} response status ${status}`)
        }
      }
    }
  })
})

const PATH_PARAMETERS = new Set([
  "sessionId",
  "projectId",
  "automationId",
  "issueId",
  "attentionId",
  "harness",
  "machine",
  "secret",
  "server",
  "tool",
  "integrationId",
  "attemptId",
  "credentialId",
])

const RETIRED = new Set(["conversation", "executionState", "latest", "by", "ids", "session", "booked", "bookedAt"])

const ACTOR_TYPES = new Set(["session", "user", "plugin", "vibest"])

const ENTITIES = new Set([
  "session",
  "project",
  "remote",
  "issue",
  "attention",
  "execution",
  "automation",
  "credential",
  "attempt",
])

const RULES = ".agents/rules/http-api-and-naming.md"

type JsonSchema = {
  readonly $ref?: string
  readonly type?: string
  readonly properties?: Record<string, JsonSchema>
  readonly anyOf?: ReadonlyArray<JsonSchema>
  readonly enum?: ReadonlyArray<string>
  readonly items?: JsonSchema
  readonly additionalProperties?: JsonSchema | boolean
  readonly oneOf?: ReadonlyArray<JsonSchema>
  readonly contentSchema?: JsonSchema
}

type JsonResponse = { readonly content?: Record<string, { readonly schema?: JsonSchema }> }

describe("vocabulary", () => {
  it("path parameters are named after their entity, a read of many items answers {data, cursor}, one item answers bare, not found is <Entity>NotFound", () => {
    const spec = OpenApi.fromApi(VibestApi)
    const schemas = (spec.components?.schemas ?? {}) as Record<string, JsonSchema>

    const resolve = (schema: JsonSchema | undefined): JsonSchema | undefined => {
      let at = schema

      while (at?.$ref !== undefined) at = schemas[at.$ref.split("/").pop()!]

      return at
    }

    const json = (response: JsonResponse) => resolve(response.content?.["application/json"]?.schema)

    for (const [route, item] of Object.entries(spec.paths)) {
      for (const name of route.match(/\{[^}]+\}/g) ?? [])
        assert.isTrue(
          PATH_PARAMETERS.has(name.slice(1, -1)),
          `${route}: path parameter ${name} is not named after its entity`,
        )

      for (const method of ["get", "post", "put", "patch", "delete"] as const) {
        const operation = item[method]

        if (operation === undefined) continue
        const where = `${method.toUpperCase()} ${route} (${operation.operationId})`

        for (const [status, response] of Object.entries(operation.responses as Record<string, JsonResponse>)) {
          const schema = json(response)

          if (Number(status) >= 400) {
            for (const error of schema?.anyOf ?? [schema]) {
              const tag = resolve(error)?.properties?._tag?.enum?.[0]

              if (tag === undefined) continue

              if (status === "404" && !(tag === "NoSuchSession" && STABLE_CALLS.has(operation.operationId)))
                assert.match(tag, /^[A-Z][A-Za-z]*NotFound$/, `${where}: ${tag}`)
            }

            continue
          }

          const data = resolve(schema?.properties?.data)

          if (data !== undefined)
            assert.isTrue(
              data.type === "array" && schema?.properties?.cursor !== undefined,
              `${where} answers {data} without a cursor, or one item inside {data}`,
            )

          if (method === "get") assert.notStrictEqual(schema?.type, "array", `${where} answers a bare array`)

          if ((operation.operationId ?? "").endsWith(".list"))
            assert.isDefined(data, `${where} lists without {data, cursor}`)
        }
      }
    }
  })
})

describe("one spelling per concept", () => {
  const spec = OpenApi.fromApi(VibestApi)
  const schemas = (spec.components?.schemas ?? {}) as Record<string, JsonSchema>

  const objects = (schema: JsonSchema | undefined, seen = new Set<JsonSchema>()): ReadonlyArray<JsonSchema> => {
    if (schema === undefined || seen.has(schema)) return []
    seen.add(schema)

    const nested = [
      ...Object.values(schema.properties ?? {}),
      ...(schema.items === undefined ? [] : [schema.items]),
      ...(schema.additionalProperties === undefined ||
      schema.additionalProperties === true ||
      schema.additionalProperties === false
        ? []
        : [schema.additionalProperties]),
      ...(schema.anyOf ?? []),
      ...(schema.oneOf ?? []),
      ...(schema.contentSchema === undefined ? [] : [schema.contentSchema]),
    ]

    return [...(schema.properties === undefined ? [] : [schema]), ...nested.flatMap((inner) => objects(inner, seen))]
  }

  const inline = Object.entries(spec.paths).flatMap(([route, item]) =>
    (["get", "post", "put", "patch", "delete"] as const).flatMap((method) => {
      const operation = item[method] as
        | { readonly requestBody?: JsonResponse; readonly responses?: Record<string, JsonResponse> }
        | undefined

      return [operation?.requestBody, ...Object.values(operation?.responses ?? {})].flatMap((body) =>
        Object.values(body?.content ?? {}).flatMap(({ schema }) =>
          schema === undefined ? [] : [{ name: `${method.toUpperCase()} ${route}`, schema }],
        ),
      )
    }),
  )

  const named = Object.entries(schemas).map(([name, schema]) => ({ name, schema }))

  const objectsOf = (from: ReadonlyArray<{ readonly name: string; readonly schema: JsonSchema }>) =>
    from.flatMap(({ name, schema }) => objects(schema).map((object) => ({ name, object })))

  const all = objectsOf(named)
  const everywhere = objectsOf([...named, ...inline])

  const resolve = (schema: JsonSchema | undefined): JsonSchema | undefined =>
    schema?.$ref === undefined ? schema : resolve(schemas[schema.$ref.split("/").pop()!])

  const isActor = (schema: JsonSchema | undefined): boolean => {
    const at = resolve(schema)
    const members = (at?.anyOf ?? at?.oneOf)?.filter((member) => member.type !== "null")

    if (members !== undefined) return members.length > 0 && members.every(isActor)
    const type = at?.properties?.type?.enum

    return type?.length === 1 && ACTOR_TYPES.has(type[0]!) && (type[0] !== "session" || "sessionId" in at!.properties!)
  }

  it(`uses the spellings of ${RULES} section 4, not the retired ones`, () => {
    for (const { name, object } of all) {
      const fields = Object.keys(object.properties ?? {})

      for (const field of fields)
        assert.isFalse(RETIRED.has(field), `${name}.${field} is a retired spelling (${RULES} section 4)`)

      for (const value of Object.values(object.properties ?? {}))
        assert.notInclude(value.enum ?? [], "completed", `${name}: the good end of an execution is succeeded`)
    }
  })

  const isReference = (schema: JsonSchema | undefined): boolean => {
    const at = resolve(schema)
    const members = (at?.anyOf ?? at?.oneOf ?? [at]).map(resolve).filter((member) => member?.type !== "null")

    return (
      members.length > 0 &&
      (members.every((member) => member?.type === "string") ||
        (members.length === 1 && ["number", "integer"].includes(members[0]?.type ?? "")))
    )
  }

  it(`refers to an entity by its id or number in a field or parameter named <entity>Id, per ${RULES} section 4`, () => {
    for (const { name, object } of everywhere)
      for (const [field, value] of Object.entries(object.properties ?? {}))
        assert.isFalse(
          ENTITIES.has(field) && isReference(value),
          `${name}.${field} refers to a ${field} by its id or number; spell it ${field}Id`,
        )

    for (const [route, item] of Object.entries(spec.paths))
      for (const method of ["get", "post", "put", "patch", "delete"] as const)
        for (const parameter of (item[method]?.parameters ?? []) as ReadonlyArray<{ readonly name: string }>)
          assert.isFalse(
            ENTITIES.has(parameter.name),
            `${method.toUpperCase()} ${route}: parameter ${parameter.name} refers to an entity; spell it ${parameter.name}Id`,
          )
  })

  it(`names who acted actor in every body and result (an inbox message keeps sender), per ${RULES} section 4`, () => {
    const actors = everywhere.flatMap(({ name, object }) =>
      Object.entries(object.properties ?? {}).flatMap(([field, value]) => (isActor(value) ? [{ name, field }] : [])),
    )

    assert.isNotEmpty(actors)

    for (const { name, field } of actors)
      assert.include(["actor", "sender"], field, `${name}.${field} is who acted; spell it actor`)
  })

  it(`lists every group in ${RULES} section 2`, () => {
    const text = fs.readFileSync(new URL(`../../../${RULES}`, import.meta.url), "utf8")
    const line = text.split("\n").find((entry) => entry.startsWith("2. "))

    const listed = [...(line?.split("The groups:")[1] ?? "").matchAll(/`([a-z]+)`/g)]
      .map((match) => match[1])
      .toSorted()

    const groups = Object.keys(VibestApi.groups)
      .map((group) => group.replace(/^server\./, ""))
      .toSorted()

    assert.deepStrictEqual(listed, groups)
  })
})
