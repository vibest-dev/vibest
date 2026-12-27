import { assert, describe, it } from "@effect/vitest"
import { DIRECTORY_HEADER, ENVIRONMENT_ID_HEADER, PREFER_HEADER } from "@vibest/schema/headers"
import { SPILL_BYTES } from "@vibest/schema/spill"
import { HttpApiEndpoint, type HttpApiGroup, OpenApi } from "effect/http-api"

import { forwarded, STABLE_CALLS } from "../src/access.ts"
import { VibestApi } from "../src/api.ts"
import { callerGroup, described, group, protocolGroup } from "../src/endpoint.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../src/middleware.ts"

const METHODS = ["get", "post", "put", "patch", "delete"] as const

const spec = OpenApi.fromApi(VibestApi)

const operations = () =>
  Object.values(spec.paths).flatMap((item) =>
    METHODS.flatMap((method) => {
      const operation = item[method]

      return operation === undefined ? [] : [operation]
    }),
  )

const operation = (id: string) => {
  const found = operations().find((item) => item.operationId === id)

  if (found === undefined) throw new Error(`missing ${id}`)

  return found
}

const prefer = (id: string) => operation(id).parameters.find((parameter) => parameter.name === PREFER_HEADER)

const success = (id: string) => JSON.stringify(operation(id).responses[200]?.content ?? {})

describe("conditional HTTP transport", () => {
  it("keeps bearer optional and names the TCP requirement without a listener script", () => {
    assert.include(spec.components.securitySchemes?.bearer?.description, "401 Unauthorized")
    assert.include(spec.components.securitySchemes?.bearer?.description, "WWW-Authenticate: Bearer")
    assert.notInclude(spec.components.securitySchemes?.bearer?.description, "invalid bearer token")
    assert.include(spec.info.description, "403 Forbidden")
    assert.include(spec.info.description, "503 ServerStopping")
    assert.include(spec.info.description, "EnvironmentUnavailable")
    assert.include(spec.info.description, "EnvironmentNotFound")
    assert.include(spec.info.description, "EnvironmentIncompatible")
    assert.include(spec.info.description, "ProtocolRejected")
    assert.include(spec.info.description, "without rewriting session IDs")
    assert.include(spec.info.description, "prefer is not forwarded")
    assert.notInclude(spec.info.description, "invalid bearer token")
    assert.notInclude(spec.info.description, "browser page")

    for (const item of operations()) assert.deepStrictEqual(item.security, [{}, { bearer: [] }, { cookie: [] }])

    assert.notInclude(JSON.stringify(operation("project.list").responses), "Unauthorized")
  })

  it("declares one optional destination header only on forwarded calls and keeps run placement in the body", () => {
    for (const item of operations()) {
      const targets = item.parameters.filter((parameter) => parameter.name === ENVIRONMENT_ID_HEADER)

      assert.strictEqual(targets.length, forwarded(item.operationId) ? 1 : 0, item.operationId)

      for (const target of targets) {
        assert.strictEqual(target.in, "header")
        assert.isFalse(target.required)
      }
    }

    assert.deepStrictEqual(operation("session.run").requestBody?.content["application/json"]?.schema, {
      $ref: "#/components/schemas/SessionRunInput",
    })
    assert.property(spec.components.schemas.SessionRunInput?.properties, "environmentId")
  })

  it("documents directory bytes on the header and prefer only on buffered JSON 200s", () => {
    const directory = operation("project.list").parameters.find((parameter) => parameter.name === DIRECTORY_HEADER)

    assert.include(directory?.description ?? "", "raw UTF-8")
    assert.include(directory?.description ?? "", "not percent-encoded")
    assert.strictEqual(SPILL_BYTES, 20 * 1024)

    const listed = prefer("project.list")

    assert.strictEqual(listed?.in, "header")
    assert.isFalse(listed?.required)
    assert.include(listed?.description ?? "", "20 KiB")
    assert.include(listed?.description ?? "", "Spilled")

    for (const id of ["server.ping", "server.stop", "event.subscribe", "mcp.remove"]) assert.isUndefined(prefer(id), id)

    for (const item of operations()) {
      const json = item.responses[200]?.content?.["application/json"]
      const stream = item.responses[200]?.content?.["text/event-stream"]
      const stable = STABLE_CALLS.has(item.operationId)
      const has = item.parameters.some((parameter) => parameter.name === PREFER_HEADER)

      assert.strictEqual(has, json !== undefined && stream === undefined && !stable, item.operationId)
    }
  })

  it("adds Spilled once and leaves ordinary and stable success schemas unchanged", () => {
    const spilled = spec.components.schemas.Spilled

    assert.isDefined(spilled)
    assert.include(JSON.stringify(spilled), "truncated")
    assert.include(JSON.stringify(spilled), "outputFile")
    assert.notInclude(success("server.ping"), "Spilled")
    assert.notInclude(success("server.ping"), "truncated")
    assert.notInclude(success("server.stop"), "Spilled")
    assert.notInclude(success("project.list"), "Spilled")
    assert.notInclude(success("event.subscribe"), "Spilled")
    assert.strictEqual(operation("server.ping").responses[200]?.description, "ServerInfo")
    assert.strictEqual(operation("server.stop").responses[200]?.description, "ServerStopped")
  })

  it("group helpers preserve each group's exact middleware type", () => {
    const endpoint = HttpApiEndpoint.get("sample.get", "/api/sample").pipe(described("Sample", "open"))
    const bare = group("sample", "Sample", endpoint)
    const proto = protocolGroup("sample", "Sample", endpoint)
    const called = callerGroup("sample", "Sample", endpoint)

    const hasMiddleware =
      <M>() =>
      <G extends HttpApiGroup.Constraint>(
        _group: G,
        ..._proof: [M] extends [HttpApiEndpoint.Middleware<HttpApiGroup.Endpoints<G>>] ? [] : [never]
      ) =>
        undefined

    hasMiddleware<ProtocolMiddleware>()(proto)
    hasMiddleware<ProtocolMiddleware>()(called)
    hasMiddleware<CallerMiddleware>()(called)

    // @ts-expect-error -- group attaches no ProtocolMiddleware
    hasMiddleware<ProtocolMiddleware>()(bare)

    // @ts-expect-error -- protocolGroup attaches no CallerMiddleware
    hasMiddleware<CallerMiddleware>()(proto)

    assert.strictEqual(bare.endpoints["sample.get"].middlewares.size, 0)
    assert.deepStrictEqual([...proto.endpoints["sample.get"].middlewares], [ProtocolMiddleware])
    assert.deepStrictEqual([...called.endpoints["sample.get"].middlewares], [CallerMiddleware, ProtocolMiddleware])
  })
})
