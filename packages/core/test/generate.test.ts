import { assert, describe, it } from "@effect/vitest"
import { AI } from "@opencode/ai/effect"
import { inertSecret } from "@vibest/core/fakes/secret"
import { Credential } from "@vibest/core/provider/credential"
import { Generate } from "@vibest/core/provider/generate"
import { ModelsDev } from "@vibest/core/provider/models-dev"
import { Provider } from "@vibest/core/provider/provider"
import { Secret } from "@vibest/core/secret/secret"
import { ConfigProvider, Generate as Schemas } from "@vibest/schema/provider"
import { ConfigProvider as Environment, Deferred, Effect, Fiber, Layer, Option, Schema } from "effect"
import { Headers, HttpClient, HttpClientResponse } from "effect/http"

const configured = Schema.decodeUnknownSync(ConfigProvider.Info)({
  package: "@opencode/ai/providers/openai-compatible/decisions",
  settings: { baseURL: "http://judge.test/v1", apiKey: "config-key" },
  models: { judge: { type: "decision" } },
})

const catalog = ModelsDev.normalize({
  azure: {
    id: "azure",
    name: "Azure",
    env: ["AZURE_RESOURCE_NAME", "AZURE_API_KEY"],
    models: {
      judge: {
        id: "judge",
        type: "decision",
        name: "Judge",
        api: {
          systemone: {
            base_url: "https://${AZURE_RESOURCE_NAME}.services.ai.azure.com/providers/microsoft/v1",
            sdk: { opencodeai: "@opencode/ai/providers/typesafe-ai/decisions" },
          },
        },
        recommended_api: "systemone",
      },
    },
  },
  "cloudflare-workers-ai": {
    id: "cloudflare-workers-ai",
    name: "Cloudflare Workers AI",
    env: ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_KEY"],
    models: {
      clef: {
        id: "clef",
        type: "decision",
        name: "Clef",
        api: {
          "workers-ai-run": {
            base_url: "https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/ai/run",
            sdk: { opencodeai: "@opencode/ai/providers/cloudflare-workers-ai/decisions" },
          },
        },
        recommended_api: "workers-ai-run",
      },
    },
  },
  "google-vertex": {
    id: "google-vertex",
    name: "Vertex",
    env: ["GOOGLE_VERTEX_PROJECT", "GOOGLE_VERTEX_LOCATION", "GOOGLE_APPLICATION_CREDENTIALS"],
    models: {
      gemini: {
        id: "gemini",
        type: "decision",
        name: "Gemini",
        api: {
          "gemini-decisions": {
            base_url:
              "https://${GOOGLE_VERTEX_ENDPOINT}/v1beta1/projects/${GOOGLE_VERTEX_PROJECT}/locations/${GOOGLE_VERTEX_LOCATION}",
            sdk: { opencodeai: "@opencode/ai/providers/google-vertex/decisions" },
          },
        },
        recommended_api: "gemini-decisions",
      },
    },
  },
})

const request = (providerID: string, id: string) =>
  Schema.decodeUnknownSync(Schemas.DecisionRequest)({
    model: { providerID, id },
    input: [{ type: "text", text: "CI is green." }],
    questions: [{ type: "predicate", name: "ready", instructions: "Is it ready?" }],
  })

const systemOneAnswer = {
  model: "judge",
  answers: { ready: { type: "noul", noul: 0.9 } },
  usage: { input_tokens: 1, output_tokens: 1 },
}

type Sent = {
  readonly url: string
  readonly authorization: string | undefined
  readonly apiKey: string | undefined
}

const generateWith = (input: {
  readonly configured: Provider.Configured
  readonly catalog: ModelsDev.Interface["catalog"]
  readonly answer: Schema.JsonObject
  readonly sent: Array<Sent>
  readonly hold?: Effect.Effect<never>
}) => {
  const http = HttpClient.make((outgoing) => {
    input.sent.push({
      url: outgoing.url,
      authorization: Option.getOrUndefined(Headers.get(outgoing.headers, "authorization")),
      apiKey: Option.getOrUndefined(Headers.get(outgoing.headers, "api-key")),
    })

    return input.hold ?? Effect.succeed(HttpClientResponse.fromWeb(outgoing, Response.json(input.answer)))
  })

  return Layer.effect(
    Generate.Service,
    Generate.make(() => AI.layerWith(Layer.succeed(HttpClient.HttpClient, http))),
  ).pipe(
    Layer.provide(
      Layer.succeed(
        Provider.Service,
        Provider.Service.of({
          configured: Effect.succeed(input.configured),
          definitions: Effect.die("unused"),
        }),
      ),
    ),
    Layer.provide(Layer.succeed(ModelsDev.Service, ModelsDev.Service.of({ catalog: input.catalog }))),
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
    Layer.provide(Layer.succeed(Secret.Service, inertSecret)),
  )
}

describe("Generate.decisions", () => {
  it.effect("authenticates with an apiKey set only in the vibest.json provider settings", () => {
    const sent: Array<Sent> = []

    return Effect.gen(function* () {
      const result = yield* (yield* Generate.Service).decisions(request("local", "judge"))

      assert.deepStrictEqual(
        sent.map((call) => call.authorization),
        ["Bearer config-key"],
      )
      assert.deepStrictEqual(result.answers, [{ type: "predicate", name: "ready", probability: 0.9 }])
    }).pipe(
      Effect.provide(
        generateWith({
          configured: { local: configured },
          catalog: Effect.die("unused"),
          answer: systemOneAnswer,
          sent,
        }),
      ),
    )
  })

  it.effect("a caller that stops waiting ends the request", () =>
    Effect.gen(function* () {
      const asked = yield* Deferred.make<void>()
      const ended = yield* Deferred.make<void>()

      const hold = Deferred.succeed(asked, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.onInterrupt(() => Deferred.succeed(ended, undefined)),
      )

      yield* Effect.gen(function* () {
        const { decisions } = yield* Generate.Service
        const asking = yield* Effect.forkChild(decisions(request("local", "judge")))
        yield* Deferred.await(asked)
        yield* Fiber.interrupt(asking)

        assert.isTrue(yield* Deferred.isDone(ended))
      }).pipe(
        Effect.provide(
          generateWith({
            configured: { local: configured },
            catalog: Effect.die("unused"),
            answer: systemOneAnswer,
            sent: [],
            hold,
          }),
        ),
      )
    }),
  )

  it.effect("with only environment variables, sends the key as the key and the account in the address", () => {
    const sent: Array<Sent> = []

    return Effect.gen(function* () {
      const result = yield* (yield* Generate.Service).decisions(request("cloudflare-workers-ai", "clef"))

      assert.deepStrictEqual(sent, [
        {
          url: "https://api.cloudflare.com/client/v4/accounts/test-account/ai/run",
          authorization: "Bearer test-key",
          apiKey: undefined,
        },
      ])
      assert.deepStrictEqual(result.answers, [{ type: "predicate", name: "ready", probability: 0.9 }])
    }).pipe(
      Effect.provide(
        generateWith({
          configured: {},
          catalog: Effect.succeed(catalog),
          answer: { result: systemOneAnswer },
          sent,
        }),
      ),
      Effect.provide(
        Environment.layer(
          Environment.fromUnknown({ CLOUDFLARE_ACCOUNT_ID: "test-account", CLOUDFLARE_API_KEY: "test-key" }),
        ),
      ),
    )
  })

  it.effect("without a key, sends only the configured headers and no key the package finds in the environment", () => {
    const sent: Array<Sent> = []

    return Effect.gen(function* () {
      yield* (yield* Generate.Service).decisions(request("azure", "judge"))

      assert.deepStrictEqual(sent, [
        {
          url: "https://test-resource.services.ai.azure.com/providers/microsoft/v1/systemone",
          authorization: undefined,
          apiKey: "azure-key",
        },
      ])
    }).pipe(
      Effect.provide(
        generateWith({
          configured: {
            azure: Schema.decodeUnknownSync(ConfigProvider.Info)({ headers: { "api-key": "azure-key" } }),
          },
          catalog: Effect.succeed(catalog),
          answer: systemOneAnswer,
          sent,
        }),
      ),
      Effect.provide(
        Environment.layer(
          Environment.fromUnknown({ AZURE_RESOURCE_NAME: "test-resource", TYPESAFE_API_KEY: "typesafe-key" }),
        ),
      ),
    )
  })

  it.effect("lets Google Vertex build its address and never sends the credentials file's path as a key", () => {
    const sent: Array<Sent> = []

    return Effect.gen(function* () {
      const result = yield* (yield* Generate.Service).decisions(request("google-vertex", "gemini"))

      assert.deepStrictEqual(sent, [
        {
          url: "https://us-central1-aiplatform.googleapis.com/v1beta1/projects/test-project/locations/us-central1/decisions",
          authorization: "Bearer test-token",
          apiKey: undefined,
        },
      ])
      assert.deepStrictEqual(result.answers, [{ type: "predicate", name: "ready", probability: 0.9 }])
    }).pipe(
      Effect.provide(
        generateWith({
          configured: {
            "google-vertex": Schema.decodeUnknownSync(ConfigProvider.Info)({
              env: ["GOOGLE_APPLICATION_CREDENTIALS"],
              settings: { project: "test-project", location: "us-central1", accessToken: "test-token" },
            }),
          },
          catalog: Effect.succeed(catalog),
          answer: systemOneAnswer,
          sent,
        }),
      ),
      Effect.provide(
        Environment.layer(Environment.fromUnknown({ GOOGLE_APPLICATION_CREDENTIALS: "/test/credentials.json" })),
      ),
    )
  })

  it.effect("a provider defined fully in vibest.json sends the key from the variable that auth ls shows for it", () => {
    const sent: Array<Sent> = []

    const complete = {
      azure: Schema.decodeUnknownSync(ConfigProvider.Info)({
        package: "@opencode/ai/providers/typesafe-ai/decisions",
        settings: { baseURL: "http://judge.test/v1" },
        models: { own: { type: "decision" } },
      }),
    }

    return Effect.gen(function* () {
      yield* (yield* Generate.Service).decisions(request("azure", "own"))

      assert.deepStrictEqual(Provider.entries(catalog, complete).find((entry) => entry.id === "azure")?.methods, [
        { type: "key" },
        { type: "env", names: ["AZURE_API_KEY"] },
      ])
      assert.deepStrictEqual(sent, [
        { url: "http://judge.test/v1/systemone", authorization: "Bearer azure-key", apiKey: undefined },
      ])
    }).pipe(
      Effect.provide(
        generateWith({ configured: complete, catalog: Effect.succeed(catalog), answer: systemOneAnswer, sent }),
      ),
      Effect.provide(Environment.layer(Environment.fromUnknown({ AZURE_API_KEY: "azure-key" }))),
    )
  })
})
