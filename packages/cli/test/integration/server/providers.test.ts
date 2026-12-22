import fs from "node:fs"
import http from "node:http"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { asCli, servedOnTestLayer } from "@vibest/cli/fakes/rpc-helpers"
import { connect } from "@vibest/client/client"
import { ModelsDev } from "@vibest/core/provider/models-dev"
import { Layout } from "@vibest/schema/layout"
import { Generate, Integration } from "@vibest/schema/provider"
import { Effect, Layer, Schema } from "effect"

const KEY = "vbe-fake-decision-key"
const CATALOG_PATH = "/experimental/v2.0/api.json"
const UNREACHABLE = "http://127.0.0.1:9"

type Seen = { readonly path: string; readonly authorization: string | undefined; readonly body: string }

const listen = (answer: (body: string) => Schema.Json) =>
  Effect.acquireRelease(
    Effect.callback<{ readonly server: http.Server; readonly url: string; readonly seen: Array<Seen> }>((resume) => {
      const seen: Array<Seen> = []

      const server = http.createServer(async (req, res) => {
        const chunks: Array<Buffer> = []

        for await (const chunk of req) chunks.push(chunk as Buffer)
        const body = Buffer.concat(chunks).toString("utf8")

        seen.push({
          path: new URL(req.url ?? "/", "http://x").pathname,
          authorization: req.headers.authorization,
          body,
        })
        res.setHeader("content-type", "application/json")
        res.end(JSON.stringify(answer(body)))
      })

      server.listen(0, "127.0.0.1", () => {
        const { port } = server.address() as { port: number }

        resume(Effect.succeed({ server, url: `http://127.0.0.1:${port}`, seen }))
      })
    }),
    ({ server }) => Effect.callback<void>((resume) => void server.close(() => resume(Effect.void))),
  )

const decisionServer = listen((body) => {
  const questions = Object.keys((JSON.parse(body) as { questions?: Record<string, Schema.Json> }).questions ?? {})

  return {
    model: "judge-1",
    answers: Object.fromEntries(questions.map((name) => [name, { type: "noul", noul: 0.875 }])),
    usage: { input_tokens: 12, output_tokens: 1, cost: 0.0004 },
  }
})

const catalogServer = (decisionURL: string) =>
  listen(() => ({
    "typesafe-ai": {
      id: "typesafe-ai",
      name: "TypeSafe",
      env: ["TYPESAFE_API_KEY"],
      models: {
        "judge-1": {
          id: "judge-1",
          type: "decision",
          name: "Judge 1",
          api: {
            systemone: {
              base_url: decisionURL,
              sdk: { opencodeai: "@opencode-ai/ai/providers/typesafe-ai/decisions" },
            },
          },
          recommended_api: "systemone",
        },
        "chat-1": { id: "chat-1", type: "chat", name: "Chat 1", api: {} },
      },
    },
  }))

const localProvider = (decisionURL: string) => ({
  local: {
    name: "Local judge",
    package: "@opencode/ai/providers/typesafe-ai/decisions",
    settings: { baseURL: decisionURL },
    models: { judge: { type: "decision", modelID: "judge-1" } },
  },
})

const question = { type: "predicate", name: "is_ready", instructions: "Is the build ready to ship?" } as const

const cliFor = Effect.gen(function* () {
  const layout = yield* Layout
  const workDir = fs.mkdtempSync(path.join(layout.home, "work-"))

  return yield* asCli(yield* connect(layout.socket), workDir)
})

type Cli = Effect.Success<typeof cliFor>

const withCatalog = <A, E, R>(
  source: string,
  providers: Schema.JsonObject | undefined,
  program: (cli: Cli) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const layout = yield* Layout

    if (providers !== undefined) fs.writeFileSync(layout.config, JSON.stringify({ providers }))

    return yield* program(yield* cliFor)
  }).pipe(Effect.provide(servedOnTestLayer().pipe(Layer.provide(Layer.succeed(ModelsDev.Source, source)))))

const decide = (cli: Cli, providerID: string, id: string, questions = [question]) =>
  cli["server.generate"]["experimental.generate.decisions"]({
    payload: Schema.decodeUnknownSync(Generate.DecisionRequest)({
      model: { providerID, id },
      input: [{ type: "text", text: "CI is green and the changelog is written." }],
      questions,
    }),
  })

const probability = (result: Effect.Success<ReturnType<typeof decide>>) => {
  const answer = result.answers[0]

  return answer?.type === "predicate" ? answer.probability : undefined
}

describe("models.dev catalog and vibest.json providers", () => {
  it.live(
    "integrations come from the catalog and from vibest.json; the catalog is fetched once while fresh and cached; auth ls shows no key",
    () =>
      Effect.gen(function* () {
        const decisions = yield* decisionServer
        const catalog = yield* catalogServer(`${decisions.url}/v1`)

        yield* withCatalog(catalog.url, localProvider(`${decisions.url}/v1`), (cli) =>
          Effect.gen(function* () {
            const layout = yield* Layout
            const before = (yield* cli["server.integration"]["integration.list"]({})).data
            const typesafe = before.find((i) => i.id === "typesafe-ai")

            assert.deepStrictEqual(before.map((i) => i.id).toSorted(), ["local", "typesafe-ai"])
            assert.deepStrictEqual(
              typesafe?.methods.map((m) => m.type),
              ["key", "env"],
            )
            assert.strictEqual(typesafe?.connections.length, 0)

            yield* cli["server.integration"]["integration.list"]({})
            assert.strictEqual(catalog.seen.filter((r) => r.path === CATALOG_PATH).length, 1)
            assert.include(fs.readFileSync(path.join(layout.cache, ModelsDev.CACHE_FILE), "utf8"), "typesafe-ai")

            yield* cli["server.integration"]["integration.connectKey"]({
              params: { integrationId: Integration.ID.make("local") },
              payload: { key: KEY },
            })
            const after = (yield* cli["server.integration"]["integration.list"]({})).data

            assert.strictEqual(after.find((i) => i.id === "local")?.connections.length, 1)
            assert.strictEqual(after.find((i) => i.id === "typesafe-ai")?.connections.length, 0)
            assert.notInclude(JSON.stringify(after), KEY)
          }),
        )
      }).pipe(Effect.scoped),
  )

  it.live(
    "experimental.generate.decisions answers through a saved key and the catalog route, and refuses a chat model, a missing model and duplicate names",
    () =>
      Effect.gen(function* () {
        const decisions = yield* decisionServer
        const catalog = yield* catalogServer(`${decisions.url}/v1`)

        yield* withCatalog(catalog.url, undefined, (cli) =>
          Effect.gen(function* () {
            yield* cli["server.integration"]["integration.connectKey"]({
              params: { integrationId: Integration.ID.make("typesafe-ai") },
              payload: { key: KEY },
            })
            const result = yield* decide(cli, "typesafe-ai", "judge-1")

            assert.strictEqual(result.answers[0]?.name, "is_ready")
            assert.strictEqual(probability(result), 0.875)
            assert.strictEqual(result.tokens?.input, 12)
            assert.strictEqual(decisions.seen[0]?.authorization, `Bearer ${KEY}`)

            assert.include(
              String((yield* Effect.flip(decide(cli, "typesafe-ai", "chat-1"))).message),
              "is a chat model, not a decision model",
            )
            assert.include(
              String((yield* Effect.flip(decide(cli, "typesafe-ai", "nope"))).message),
              "Model not found: typesafe-ai/nope",
            )
            assert.include(
              String((yield* Effect.flip(decide(cli, "typesafe-ai", "judge-1", [question, question]))).message),
              "Decision question names must be unique",
            )
          }),
        )
      }).pipe(Effect.scoped),
  )

  it.live(
    "a mistake in vibest.json providers leaves MCP servers and catalog providers to sign in to; only decisions name it",
    () =>
      Effect.gen(function* () {
        const decisions = yield* decisionServer
        const catalog = yield* catalogServer(`${decisions.url}/v1`)

        yield* withCatalog(catalog.url, { local: { name: 3 } }, (cli) =>
          Effect.gen(function* () {
            const layout = yield* Layout

            fs.writeFileSync(
              layout.mcpConfig,
              JSON.stringify({ mcpServers: { docs: { type: "remote", url: "http://127.0.0.1:9/mcp" } } }),
            )
            const listed = (yield* cli["server.integration"]["integration.list"]({})).data

            assert.isTrue(listed.some((i) => i.name === "docs"))
            yield* cli["server.integration"]["integration.connectKey"]({
              params: { integrationId: Integration.ID.make("typesafe-ai") },
              payload: { key: KEY },
            })
            assert.include(
              String((yield* Effect.flip(decide(cli, "typesafe-ai", "judge-1"))).message),
              "vibest.json providers",
            )
          }),
        )
      }).pipe(Effect.scoped),
  )

  it.live(
    "with the catalog unreachable, a provider from vibest.json is listed and answers",
    () =>
      Effect.gen(function* () {
        const decisions = yield* decisionServer

        yield* withCatalog(UNREACHABLE, localProvider(`${decisions.url}/v1`), (cli) =>
          Effect.gen(function* () {
            yield* cli["server.integration"]["integration.connectKey"]({
              params: { integrationId: Integration.ID.make("local") },
              payload: { key: KEY },
            })
            const listed = (yield* cli["server.integration"]["integration.list"]({})).data

            assert.deepStrictEqual(
              listed.map((i) => i.id),
              ["local"],
            )
            assert.strictEqual(probability(yield* decide(cli, "local", "judge")), 0.875)
            assert.strictEqual(decisions.seen[0]?.authorization, `Bearer ${KEY}`)
          }),
        )
      }).pipe(Effect.scoped),
    30_000,
  )
})
