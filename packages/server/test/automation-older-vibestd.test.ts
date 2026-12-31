import { assert, describe, it } from "@effect/vitest"
import { InvalidRequest, Unknown } from "@vibest/protocol/errors"
import { SchemaErrorMiddleware } from "@vibest/protocol/middleware"
import { Automation } from "@vibest/schema/automation"
import { Effect, Layer, Result, Schema } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"

import { schemaErrorLayer } from "../src/middleware/schema-error.ts"

const OlderRunTarget = Schema.Struct({
  type: Schema.tag("run"),
  agent: Schema.NonEmptyString,
})

const OlderTarget = Schema.Union([Automation.SendTarget, OlderRunTarget]).pipe(Schema.toTaggedUnion("type"))

const OlderCreateInput = Schema.Struct({
  name: Schema.NonEmptyString,
  trigger: Automation.Trigger,
  action: Automation.Action,
  target: Schema.optionalKey(OlderTarget),
})

const OlderCodeResult = Schema.Struct({
  state: Schema.optionalKey(Schema.Json),
  done: Schema.optionalKey(Schema.Boolean),
  send: Schema.optionalKey(
    Schema.Struct({
      prompt: Schema.String.check(Schema.isPattern(/\S/)),
      target: Schema.optionalKey(OlderTarget),
    }),
  ),
})

const OlderApi = HttpApi.make("older").add(
  HttpApiGroup.make("automation")
    .add(
      HttpApiEndpoint.post("create", "/api/automation", {
        payload: OlderCreateInput,
        success: Schema.Struct({ target: Schema.optionalKey(OlderTarget) }),
        error: [InvalidRequest, Unknown],
      }),
    )
    .middleware(SchemaErrorMiddleware),
)

describe("older vibestd receiving RunTarget.session", () => {
  it.effect("strips the unknown session field on HTTP input and decodes as the older run target without error", () =>
    Effect.gen(function* () {
      const received: Array<typeof OlderCreateInput.Type> = []

      const handlers = HttpApiBuilder.group(OlderApi, "automation", (group) =>
        group.handle("create", ({ payload }) =>
          Effect.sync(() => {
            received.push(payload)

            return payload.target === undefined ? {} : { target: payload.target }
          }),
        ),
      )

      const apiLayer = HttpApiBuilder.layer(OlderApi).pipe(
        Layer.provide(handlers),
        Layer.provide(schemaErrorLayer),
        Layer.provide(HttpServer.layerServices),
      )

      const { handler, dispose } = HttpRouter.toWebHandler(apiLayer)

      try {
        const response = yield* Effect.promise(() =>
          handler(
            new Request("http://vibest/api/automation", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                name: "nightly",
                trigger: { type: "every", every: "1h" },
                action: { type: "prompt", prompt: "check" },
                target: { type: "run", agent: "general", session: "same" },
              }),
            }),
          ),
        )

        const body = yield* Effect.promise(() => response.json())

        assert.strictEqual(response.status, 200)
        assert.deepStrictEqual(received[0]?.target, { type: "run", agent: "general" })
        assert.deepStrictEqual(body, { target: { type: "run", agent: "general" } })
      } finally {
        yield* Effect.promise(dispose)
      }
    }),
  )

  it("rejects the unknown session field in a code gate result because decodeCodeResult checks excess properties", () => {
    const decode = Schema.decodeUnknownResult(Schema.NullOr(OlderCodeResult), { onExcessProperty: "error" })

    const result = decode({
      send: { prompt: "check", target: { type: "run", agent: "general", session: "same" } },
    })

    assert.isTrue(Result.isFailure(result))
  })
})
