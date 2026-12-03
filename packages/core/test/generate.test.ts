import { assert, describe, it } from "@effect/vitest"
import { AI } from "@opencode/ai/effect"
import { RequestExecutor } from "@opencode/ai/route"
import { Credential } from "@vibest/core/provider/credential"
import { Generate } from "@vibest/core/provider/generate"
import { ModelsDev } from "@vibest/core/provider/models-dev"
import { Provider } from "@vibest/core/provider/provider"
import { Secret } from "@vibest/core/secret/secret"
import { ConfigProvider, Generate as Schemas } from "@vibest/schema/provider"
import { Effect, Layer, Option, Schema } from "effect"
import { Headers, HttpClient, HttpClientResponse } from "effect/http"

const configured = Schema.decodeUnknownSync(ConfigProvider.Info)({
  package: "@opencode/ai/providers/openai-compatible/decisions",
  settings: { baseURL: "http://judge.test/v1", apiKey: "config-key" },
  models: { judge: { type: "decision" } },
})

const request = Schema.decodeUnknownSync(Schemas.DecisionRequest)({
  model: { providerID: "local", id: "judge" },
  input: [{ type: "text", text: "CI is green." }],
  questions: [{ type: "predicate", name: "ready", instructions: "Is it ready?" }],
})

const authorizations: Array<string | undefined> = []

const http = HttpClient.make((sent) => {
  authorizations.push(Option.getOrUndefined(Headers.get(sent.headers, "authorization")))

  return Effect.succeed(
    HttpClientResponse.fromWeb(
      sent,
      Response.json({
        model: "judge",
        answers: { ready: { type: "noul", noul: 0.9 } },
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    ),
  )
})

const layer = Layer.effect(Generate.Service, Generate.make).pipe(
  Layer.provide(AI.layerWith(RequestExecutor.layer).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, http)))),
  Layer.provide(
    Layer.succeed(
      Provider.Service,
      Provider.Service.of({
        configured: Effect.succeed({ local: configured }),
        definitions: Effect.die("unused"),
      }),
    ),
  ),
  Layer.provide(Layer.succeed(ModelsDev.Service, ModelsDev.Service.of({ catalog: Effect.die("unused") }))),
  Layer.provide(
    Layer.succeed(
      Credential.Service,
      Credential.Service.of({
        list: Effect.succeed([]),
        get: () => Effect.die("unused"),
        create: () => Effect.die("unused"),
        activate: () => Effect.die("unused"),
        remove: () => Effect.die("unused"),
        refresh: () => Effect.die("unused"),
      }),
    ),
  ),
  Layer.provide(
    Layer.succeed(
      Secret.Service,
      Secret.Service.of({
        list: Effect.die("unused"),
        reveal: () => Effect.die("unused"),
        set: () => Effect.die("unused"),
        remove: () => Effect.die("unused"),
        known: Effect.die("unused"),
        redact: (text) => text,
        redactJson: (text) => text,
        resolve: Effect.succeed,
        read: () => Effect.die("unused"),
        write: () => Effect.die("unused"),
      }),
    ),
  ),
)

describe("Generate.decisions", () => {
  it.effect("authenticates with an apiKey set only in the vibest.json provider settings", () =>
    Effect.gen(function* () {
      const result = yield* (yield* Generate.Service).decisions(request)

      assert.deepStrictEqual(authorizations, ["Bearer config-key"])
      assert.deepStrictEqual(result.answers, [{ type: "predicate", name: "ready", probability: 0.9 }])
    }).pipe(Effect.provide(layer)),
  )
})
