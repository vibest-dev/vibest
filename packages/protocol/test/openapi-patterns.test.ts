import fs from "node:fs"

import { assert, describe, it } from "@effect/vitest"
import { OPENAPI_JSON } from "@vibest/protocol/script/contract"
import { HarnessTools } from "@vibest/schema/harness-tools"
import { Predicate, SchemaAST } from "effect"
import { HttpApi, OpenApi } from "effect/http-api"

import { STABLE_CALLS } from "../src/access.ts"
import { VibestApi } from "../src/api.ts"

const ENDPOINT_NAME = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*){1,2}$/
const EXPERIMENTAL_ENDPOINT_NAME = /^experimental\.[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*){1,2}$/

const endpointNameFor = (path: string) =>
  path.startsWith("/api/experimental/") ? EXPERIMENTAL_ENDPOINT_NAME : ENDPOINT_NAME

const GROUP_NAME = /^server\.[a-z]+$/
const PATH_SEGMENT = /^(:[a-zA-Z]+|[a-z][a-z0-9]*(-[a-z0-9]+)*)$/
const VERSION_SEGMENT = /^v[0-9]+$/

const HTTP_STATUS = /^[1-5][0-9]{2}$/

const isStreamType = ({ where, field }: { readonly where: string; readonly field: string }) =>
  where.includes("(event.subscribe)") && field === "type"

const STORED_BEFORE_R11 = new Set(["project.repositories_changed", "session.directory_changed"])

describe("openapi patterns", () => {
  it("every endpoint uses a <group>.<action> or <group>.<resource>.<action> identifier, prefixed experimental. under /api/experimental/, in a server.<domain> group, under /api/ with kebab-case segments", () => {
    const endpoints: Array<{
      readonly group: string
      readonly name: string
      readonly path: string
    }> = []

    HttpApi.reflect(VibestApi, {
      onGroup: () => undefined,
      onEndpoint: ({ group, endpoint }) => {
        endpoints.push({
          group: group.identifier,
          name: endpoint.identifier,
          path: endpoint.path,
        })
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
    const generated = OpenApi.fromApi(VibestApi, {})
    const regenerated = OpenApi.fromApi(VibestApi, {})
    assert.deepStrictEqual(generated, regenerated)

    const committed = JSON.parse(fs.readFileSync(OPENAPI_JSON, "utf8")) as OpenApi.OpenAPISpec

    assert.deepStrictEqual(generated, committed)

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

const ONE_ITEM_IN_DATA = new Set([
  "experimental.session.message.get",
  "experimental.session.inbox.cancel",
  "experimental.session.contextUsage",
])

const PATH_PARAMETERS = new Set([
  "sessionId",
  "projectId",
  "automationId",
  "workflowRunId",
  "issueId",
  "attentionId",
  "messageId",
  "requestId",
  "inboxId",
  "formId",
  "harness",
  "environmentId",
  "deviceId",
  "secret",
  "server",
  "tool",
  "integrationId",
  "attemptId",
  "credentialId",
])

const ACTOR_TYPES = new Set(["session", "user", "plugin", "vibest"])

const ENTITIES = new Set([
  "session",
  "project",
  "remote",
  "environment",
  "device",
  "issue",
  "attention",
  "execution",
  "automation",
  "workflowRun",
  "workflowStep",
  "credential",
  "attempt",
])

const NOT_ENTITY_REF = new Set(["AutomationTargetRun.session"])

const RULES = ".agents/rules/http-api-and-naming.md"

const AI_SDK_SCHEMAS = ["VibestUIMessage.", "SessionMessagePart."]

const HARNESS_TOOLS = HarnessTools.SCHEMAS.map((schema) => `${SchemaAST.resolveIdentifier(schema.ast)}.`)

const fixedByOthers = (at: string) => [...AI_SDK_SCHEMAS, ...HARNESS_TOOLS].some((prefix) => at.startsWith(prefix))

const storedUnderOldName = new Set([
  "AutomationEventPosition.id",
  "AutomationInfo.tz",
  "AutomationTriggerAt.tz",
  "AutomationTriggerEvery.tz",
  "AutomationTriggerCron.tz",
])

type JsonSchema = {
  readonly $ref?: string
  readonly type?: string
  readonly properties?: Record<string, JsonSchema>
  readonly required?: ReadonlyArray<string>
  readonly anyOf?: ReadonlyArray<JsonSchema>
  readonly enum?: ReadonlyArray<string>
  readonly items?: JsonSchema
  readonly additionalProperties?: JsonSchema | boolean
  readonly oneOf?: ReadonlyArray<JsonSchema>
  readonly contentSchema?: JsonSchema
}

type JsonResponse = {
  readonly content?: Record<string, { readonly schema?: JsonSchema }>
}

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

          if (data !== undefined && !ONE_ITEM_IN_DATA.has(operation.operationId ?? ""))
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
        | {
            readonly requestBody?: JsonResponse
            readonly responses?: Record<string, JsonResponse>
          }
        | undefined

      return [operation?.requestBody, ...Object.values(operation?.responses ?? {})].flatMap((body) =>
        Object.values(body?.content ?? {}).flatMap(({ schema }) =>
          schema === undefined ? [] : [{ name: `${method.toUpperCase()} ${route}`, schema }],
        ),
      )
    }),
  )

  const named = Object.entries(schemas).map(([name, schema]) => ({
    name,
    schema,
  }))

  const objectsOf = (from: ReadonlyArray<{ readonly name: string; readonly schema: JsonSchema }>) =>
    from.flatMap(({ name, schema }) => objects(schema).map((object) => ({ name, object })))

  const everywhere = objectsOf([...named, ...inline])

  const resolve = (schema: JsonSchema | undefined): JsonSchema | undefined =>
    schema?.$ref === undefined ? schema : resolve(schemas[schema.$ref.split("/").pop()!])

  const isActor = (schema: JsonSchema | undefined): boolean => {
    const at = resolve(schema)
    const members = (at?.anyOf ?? at?.oneOf)?.filter((member) => member.type !== "null")

    if (members !== undefined) return members.length > 0 && members.every(isActor)
    const type = at?.properties?.type?.enum

    if (at?.properties?.payload !== undefined) return false

    return type?.length === 1 && ACTOR_TYPES.has(type[0]!) && (type[0] !== "session" || "sessionId" in at!.properties!)
  }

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
          ENTITIES.has(field) && isReference(value) && !NOT_ENTITY_REF.has(`${name}.${field}`),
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

const OPENCODE = /^(Credential|Connection|Generate|Integration|Model|Form|Money)\./

const NAMED_AS_IN_OPENCODE = new Set([
  "SessionInboxItem",
  "SessionInboxItemCancelled",
  "SessionPermission",
  "SessionForm",
  "SessionModel",
  "SessionModelChoice",
  "HookState",
  "InboxSwitchModel",
  "Harness.Variant",
])

const FROZEN_FIELDS = new Set([
  "ServerInfo.remote",
  "ServerUpdate.checked",
  "NoSuchSessionEncoded.id",
  "ServerBusyEncoded.blockers.id",
])

const FROZEN_SCHEMAS = new Set(["InvalidRequestErrorEncoded"])

const SSE_ENVELOPE = new Set(["id", "event", "data", "retry"])
const GUIDE = new Set(["_tag", "message", "action", "actionBy"])

const INSTANTS = new Set(["created", "updated", "started", "ended", "checked", "expires", "since", "lastActive"])

const SNAKE = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/
const DATE = /^\d{4}-\d{2}-\d{2}$/
const NUMBER_WORDS = new Set(["Infinity", "-Infinity", "NaN"])
const ADD_GROUPS = new Set(["device", "environment", "mcp", "project"])

const NOT_FOUND_FIELDS = new Set([
  "command",
  "codeFile",
  "known",
  "directory",
  "agent",
  "invalid",
  "providerId",
  "modelId",
  "methodId",
  "method",
  "path",
])

const pick = <A>(items: Iterable<A>, test: (item: A) => boolean, show: (item: A) => string) =>
  [...items].flatMap((item) => (test(item) ? [show(item)] : []))

describe("naming rules R1 to R12", () => {
  const spec = OpenApi.fromApi(VibestApi)
  const schemas = (spec.components?.schemas ?? {}) as Record<string, JsonSchema>
  const methods = ["get", "post", "put", "patch", "delete"] as const

  const resolve = (schema: JsonSchema | undefined): JsonSchema | undefined =>
    schema?.$ref === undefined ? schema : resolve(schemas[schema.$ref.split("/").pop()!])

  type Operation = {
    readonly operationId?: string
    readonly parameters?: ReadonlyArray<{ readonly name: string; readonly in: string }>
    readonly requestBody?: JsonResponse
    readonly responses?: Record<string, JsonResponse>
  }

  const refsOf = (body: Operation | JsonResponse | JsonSchema, into: Set<string>): Set<string> => {
    for (const [, name] of JSON.stringify(body).matchAll(/"#\/components\/schemas\/([^"]+)"/g))
      if (!into.has(name!)) {
        into.add(name!)
        refsOf(schemas[name!] ?? {}, into)
      }

    return into
  }

  const operations = Object.entries(spec.paths).flatMap(([route, item]) =>
    methods.flatMap((method) => {
      const operation = item[method] as Operation | undefined

      return operation === undefined ? [] : [{ route, method, id: operation.operationId ?? "", operation }]
    }),
  )

  const errorNames = new Set<string>()

  for (const { operation } of operations)
    for (const [status, response] of Object.entries(operation.responses ?? {}))
      if (Number(status) >= 400) refsOf(response, errorNames)

  type Site = { readonly name: string; readonly error: boolean; readonly body: JsonSchema }

  const sites: Array<Site> = [
    ...Object.entries(schemas).flatMap(([name, body]) =>
      OPENCODE.test(name) || NAMED_AS_IN_OPENCODE.has(name) ? [] : [{ name, error: errorNames.has(name), body }],
    ),
    ...operations.flatMap(({ route, method, id, operation }) =>
      [
        { body: operation.requestBody, error: false },
        ...Object.entries(operation.responses ?? {}).map(([status, body]) => ({
          body,
          error: Number(status) >= 400,
        })),
      ].flatMap(({ body, error }) =>
        Object.values(body?.content ?? {}).flatMap(({ schema }) =>
          schema === undefined ? [] : [{ name: `${method.toUpperCase()} ${route} (${id})`, error, body: schema }],
        ),
      ),
    ),
  ]

  type Field = {
    readonly where: string
    readonly field: string
    readonly value: JsonSchema
    readonly error: boolean
    readonly parent: string
  }

  type Union = { readonly where: string; readonly members: ReadonlyArray<JsonSchema>; readonly error: boolean }

  const fields: Array<Field> = []
  const unions: Array<Union> = []

  const visit = (schema: JsonSchema | undefined, site: Site, at: string, parent: string, seen: Set<JsonSchema>) => {
    if (schema === undefined || seen.has(schema) || schema.$ref !== undefined) return
    seen.add(schema)
    const keys = Object.keys(schema.properties ?? {})
    const envelope = keys.includes("event") && keys.every((key) => SSE_ENVELOPE.has(key))

    for (const [field, value] of Object.entries(schema.properties ?? {})) {
      if (!envelope) fields.push({ where: `${at}.${field}`, field, value, error: site.error, parent })
      visit(value, site, `${at}.${field}`, field, seen)
    }

    const members = (schema.anyOf ?? schema.oneOf ?? []).flatMap((member) => {
      const at = resolve(member)

      return at === undefined || at.type === "null" ? [] : [at]
    })

    if (members.length > 1) unions.push({ where: at, members, error: site.error })

    for (const inner of [schema.items, ...(schema.anyOf ?? []), ...(schema.oneOf ?? []), schema.contentSchema])
      visit(inner, site, at, parent, seen)

    if (schema.additionalProperties !== true && schema.additionalProperties !== false)
      visit(schema.additionalProperties, site, at, parent, seen)
  }

  for (const site of sites) visit(site.body, site, site.name, "", new Set())

  const parameters = operations.flatMap(({ route, method, id, operation }) =>
    (operation.parameters ?? []).map(({ name }) => ({
      where: `${method.toUpperCase()} ${route} (${id}) ?${name}`,
      name,
    })),
  )

  const types = (schema: JsonSchema | undefined): ReadonlyArray<string> => {
    const at = resolve(schema)

    return (at?.anyOf ?? at?.oneOf ?? [at]).flatMap((member) => {
      const type = resolve(member)?.type

      return type === undefined ? [] : [type]
    })
  }

  const isNumber = (schema: JsonSchema) => types(schema).some((type) => type === "number" || type === "integer")
  const enumOf = (schema: JsonSchema | undefined): ReadonlyArray<unknown> => resolve(schema)?.enum ?? []
  const OUTCOMES = new Set<unknown>(["completed", "succeeded", "failed", "interrupted", "lost", "not_started"])
  const where = ({ where }: { readonly where: string }) => where

  const refuse = (found: ReadonlyArray<string>, rule: string) =>
    assert.deepStrictEqual(
      found.filter((at) => !FROZEN_FIELDS.has(at)),
      [],
      `${rule} (${RULES} section 4)`,
    )

  it("the peer list and every event envelope require the source environment UUID", () => {
    const stream = operations.find(({ id }) => id === "event.subscribe")?.operation.responses?.[200]
    const events = stream?.content?.["text/event-stream"]?.schema?.properties?.data?.contentSchema?.anyOf ?? []

    assert.isNotEmpty(events)

    for (const envelope of [schemas.EnvironmentPage, ...events]) {
      assert.include(envelope?.required ?? [], "environmentId")
      assert.deepStrictEqual(envelope?.properties?.environmentId, { $ref: "#/components/schemas/EnvironmentId" })
    }
  })

  it("R1: environmentId identifies an environment; remote is never a field", () => {
    const remote = ({ field = "", name = field }: { readonly field?: string; readonly name?: string }) =>
      name === "remote" || name === "remoteId"

    refuse([...pick(fields, remote, where), ...pick(parameters, remote, where)], "R1")
  })

  it("R2: one field, one concept: origin is a session's origin, project.* from is a directory, a note's text is message, a shortened content is truncated", () => {
    refuse(
      pick(
        fields,
        ({ field, value, where }) =>
          (field === "origin" && !types(value).includes("object")) ||
          (field === "from" && where.includes("(project.") && !types(value).every((type) => type === "string")) ||
          field === "cut" ||
          (field === "text" &&
            fields.some((other) => other.field === "fix" && other.where === where.replace(/text$/, "fix"))),
        where,
      ),
      "R2",
    )
  })

  it("R3: a resource's own id is <entity>Id, on the resource object too; id is never a field", () => {
    refuse(
      pick(fields, ({ field }) => field === "id", where).filter(
        (at) => !storedUnderOldName.has(at) && !fixedByOthers(at),
      ),
      "R3",
    )
  })

  it("R4: a lifecycle enum is status, never state or activity; a session's lifecycle is SessionInfo.state", () => {
    refuse(
      pick(
        fields,
        ({ field, value, where }) =>
          (field === "state" || field === "activity") && enumOf(value).length > 0 && where !== "SessionInfo.state",
        where,
      ).filter((at) => !fixedByOthers(at)),
      "R4",
    )
  })

  it("R5: a union body is discriminated by type, or by outcome when it is how something ended; _tag is only an error's tag", () => {
    const discriminators = ({ members }: Union) =>
      Object.keys(members[0]?.properties ?? {}).filter((key) =>
        members.every((member) => {
          const values = enumOf(member.properties?.[key])

          return values.length === 1 && Predicate.isString(values[0])
        }),
      )

    refuse(
      [
        ...pick(fields, ({ field, error }) => field === "_tag" && !error, where),
        ...pick(
          unions,
          (union) => {
            const found = discriminators(union)

            return (
              union.members.every((member) => member.properties !== undefined) &&
              found.length > 0 &&
              !found.includes("type") &&
              !(
                found.includes("outcome") &&
                union.members.every((member) => OUTCOMES.has(enumOf(member.properties?.outcome)[0]))
              ) &&
              !(union.error && found.includes("_tag"))
            )
          },
          (union) => `${union.where} is discriminated by ${discriminators(union).join(", ")}`,
        ),
      ],
      "R5",
    )
  })

  it("R6: an instant is <event>At, a duration <name>Ms", () => {
    refuse(
      pick(
        fields,
        ({ field, value, parent }) =>
          isNumber(value) &&
          (INSTANTS.has(field) ||
            field.endsWith("Time") ||
            field === "ms" ||
            ((field === "timeout" || parent === "timeout") && !field.endsWith("Ms"))),
        where,
      ),
      "R6",
    )
  })

  it("R7: all only acts on every item (attention.resolve); a filter names what it adds", () => {
    refuse(
      [
        ...pick(fields, ({ field, where }) => field === "all" && !where.startsWith("AttentionResolveInput"), where),
        ...pick(parameters, ({ name }) => name === "all", where),
      ],
      "R7",
    )
  })

  it("R8: no abbreviations (query, directory, timeZone, workingDirectory)", () => {
    const short = ({ field = "", name = field }: { readonly field?: string; readonly name?: string }) =>
      ["q", "dir", "cwd", "tz"].includes(name) || /[a-z]Dir$/.test(name)

    refuse(
      [...pick(fields, short, where), ...pick(parameters, short, where)].filter((at) => !storedUnderOldName.has(at)),
      "R8",
    )
  })

  it("R9: an error tag has no Error suffix; a not-found error names the missing entity by its path parameter and the choices known", () => {
    const tags = [...errorNames].flatMap((name) => {
      const tag = schemas[name]?.properties?._tag?.enum?.[0]

      return tag === undefined || FROZEN_SCHEMAS.has(name) ? [] : [{ name, tag }]
    })

    refuse(
      [
        ...pick(
          tags,
          ({ tag }) => tag.endsWith("Error"),
          ({ tag }) => tag,
        ),
        ...tags.flatMap(({ name, tag }) =>
          tag.endsWith("NotFound")
            ? pick(
                Object.keys(schemas[name]?.properties ?? {}),
                (field) => !GUIDE.has(field) && !PATH_PARAMETERS.has(field) && !NOT_FOUND_FIELDS.has(field),
                (field) => `${tag}.${field}`,
              )
            : [],
        ),
      ],
      "R9",
    )
  })

  it("R10: enum values are snake_case; event types follow R11", () => {
    refuse(
      fields.flatMap(({ where, field, value }) =>
        field === "_tag" || isStreamType({ where, field }) || fixedByOthers(where)
          ? []
          : pick(
              enumOf(value),
              (entry) =>
                Predicate.isString(entry) && !SNAKE.test(entry) && !DATE.test(entry) && !NUMBER_WORDS.has(entry),
              (entry) => `${where}: ${String(entry)}`,
            ),
      ),
      "R10",
    )
  })

  it("R11: an event type on the stream is lowercase words separated by dots", () => {
    const stream = fields.filter(isStreamType)

    assert.isNotEmpty(stream, "the event stream discriminates its events by type")
    refuse(
      stream.flatMap(({ where, value }) =>
        pick(
          enumOf(value),
          (entry) =>
            !Predicate.isString(entry) || (!/^[a-z]+(\.[a-z]+)*$/.test(entry) && !STORED_BEFORE_R11.has(entry)),
          (entry) => `${where}: ${String(entry)}`,
        ),
      ),
      "R11",
    )
  })

  it("R12: create when vibest makes it, add when it registers what exists elsewhere, set for PUT by name, open only for attention and the web UI, never info", () => {
    refuse(
      pick(
        operations,
        ({ id, method }) => {
          const [group = "", action = ""] = id.split(".")

          return (
            (action === "open" && group !== "attention" && group !== "web") ||
            (action === "add" && !ADD_GROUPS.has(group)) ||
            (action === "set" && method !== "put") ||
            action === "info"
          )
        },
        ({ id, method, route }) => `${method.toUpperCase()} ${route} (${id})`,
      ),
      "R12",
    )
  })

  it("a fixed path segment never takes the place of a path parameter of the same method", () => {
    const parameter = (segment: string) => segment.startsWith("{")
    const fromOpenCode = new Set(["/api/session/status"])

    refuse(
      operations.flatMap((one) =>
        pick(
          operations,
          (other) => {
            const a = one.route.split("/")
            const b = other.route.split("/")

            return (
              !fromOpenCode.has(one.route) &&
              one.method === other.method &&
              a.length === b.length &&
              a.every((segment, index) => segment === b[index] || parameter(segment) !== parameter(b[index]!)) &&
              a.some((segment, index) => !parameter(segment) && parameter(b[index]!))
            )
          },
          (other) => `${one.method.toUpperCase()} ${one.route} shadows ${other.route}`,
        ),
      ),
      "section 3",
    )
  })

  it("many items are {data, cursor} in every answer, never a bare array", () => {
    refuse(
      operations.flatMap(({ route, method, id, operation }) =>
        pick(
          Object.entries(operation.responses ?? {}),
          ([status, response]) =>
            Number(status) < 400 && resolve(response.content?.["application/json"]?.schema)?.type === "array",
          () => `${method.toUpperCase()} ${route} (${id})`,
        ),
      ),
      "list result",
    )
  })
})
