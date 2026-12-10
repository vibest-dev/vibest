import fs from "node:fs/promises"
import path from "node:path"

import type { Schema } from "effect"

import type { Check } from "../check.ts"
import { vibestd } from "../world-http.ts"
import { expect, type World } from "../world.ts"

export const FAKE_KEY = "vbe-fake-decision-key"
const CATALOG_PATH = "/experimental/v2.0/api.json"

type Seen = { readonly authorization: string | null; readonly questions: ReadonlyArray<string> }

export const decisionServer = () => {
  const seen: Array<Seen> = []

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (req) => {
      const body = (await req.json()) as { questions?: Record<string, Schema.Json> }
      const questions = Object.keys(body.questions ?? {})
      seen.push({ authorization: req.headers.get("authorization"), questions })

      return Response.json({
        model: "judge-1",
        answers: Object.fromEntries(questions.map((name) => [name, { type: "noul", noul: 0.875 }])),
        usage: { input_tokens: 12, output_tokens: 1, cost: 0.0004 },
      })
    },
  })

  return { seen, url: `http://127.0.0.1:${server.port}/v1`, stop: () => server.stop(true) }
}

export const catalogServer = (decisionURL: string) => {
  const requests: Array<string> = []

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (req) => {
      requests.push(new URL(req.url).pathname)

      return Response.json({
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
      })
    },
  })

  return { requests, url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) }
}

export const UNREACHABLE = "http://127.0.0.1:9"

type Integration = {
  id: string
  name: string
  methods: Array<{ type: string }>
  connections: Array<{ type: string; label?: string; name?: string }>
}

export const integrations = async (w: World) =>
  (JSON.parse(await w.ok(["auth", "ls"])) as { data: Array<Integration> }).data

export const authRows = async (w: World) =>
  (await integrations(w))
    .flatMap((i) =>
      i.connections.length === 0
        ? [`${i.name} ${i.id} not connected`]
        : i.connections.map((c) =>
            c.type === "credential" ? `${i.name} ${c.label} stored` : `${i.name} ${c.name} environment`,
          ),
    )
    .join("\n")

export const writeConfig = (w: World, config: Schema.JsonObject) =>
  fs.writeFile(path.join(w.vibestHome, "vibest.json"), JSON.stringify(config, null, 2))

export const localProvider = (decisionURL: string) => ({
  local: {
    name: "Local judge",
    package: "@opencode/ai/providers/typesafe-ai/decisions",
    settings: { baseURL: decisionURL },
    models: { judge: { type: "decision", modelID: "judge-1" } },
  },
})

export const start = async (w: World, modelsURL: string) => {
  const file = path.join(w.vibestHome, "vibest.json")
  const config = JSON.parse(await fs.readFile(file, "utf8").catch(() => "{}")) as Schema.JsonObject
  await fs.writeFile(file, JSON.stringify({ ...config, modelsUrl: modelsURL }, null, 2))

  return w.ok(["server", "start"], { env: { TYPESAFE_API_KEY: "" } })
}

export const saveKey = async (w: World, integrationID: string) => {
  const login = await w.tty(["auth", "login", integrationID], `${FAKE_KEY}\n`)
  expect(login.code === 0, `auth login ${integrationID}: ${login.stdout}`)
}

const question = { type: "predicate", name: "is_ready", instructions: "Is the build ready to ship?" }

const decide = (w: World, providerID: string, modelID: string, questions: ReadonlyArray<Schema.JsonObject>) =>
  vibestd(w, w.repository, "POST", "/api/experimental/generate/decisions", {
    model: { providerID, id: modelID },
    input: [{ type: "text", text: "CI is green and the changelog is written." }],
    questions: [...questions],
  })

export const decisionCall = `tools.vibest.experimental_generate_decisions({
  model: { providerID: "local", id: "judge" },
  input: [{ type: "text", text: "CI is green." }],
  questions: [{ type: "predicate", name: "is_ready", instructions: "Is the build ready to ship?" }],
})`

const checks: ReadonlyArray<Check> = [
  {
    id: "PRV1",
    title: "integrations come from models.dev on demand and from vibest.json, fetched once while fresh",
    run: async (w) => {
      const decisions = decisionServer()
      const catalog = catalogServer(decisions.url)

      try {
        await writeConfig(w, { providers: localProvider(decisions.url) })
        await start(w, catalog.url)

        const integrations = await w.api<{
          data: Array<{ id: string; name: string; methods: Array<{ type: string }> }>
        }>("/api/integration")

        const ids = integrations.data.map((i) => i.id)
        expect(ids.includes("typesafe-ai") && ids.includes("local"), `integrations: ${ids.join(", ")}`)
        const typesafe = integrations.data.find((i) => i.id === "typesafe-ai")!

        expect(
          typesafe.methods.map((m) => m.type).join(",") === "key,env",
          `typesafe methods: ${JSON.stringify(typesafe.methods)}`,
        )

        await w.api("/api/integration")
        expect(
          catalog.requests.filter((p) => p === CATALOG_PATH).length === 1,
          `catalog fetched ${catalog.requests.length} times: ${catalog.requests.join(", ")}`,
        )

        const cached = await fs.readFile(path.join(w.vibestHome, "cache", "models-dev.json"), "utf8")
        expect(cached.includes("typesafe-ai"), "models.dev catalog cached under the vibest home")
      } finally {
        catalog.stop()
        decisions.stop()
      }
    },
  },
  {
    id: "PRV3",
    title: "experimental.generate.decisions answers through a saved key and the models.dev route",
    run: async (w) => {
      const decisions = decisionServer()
      const catalog = catalogServer(decisions.url)

      try {
        await start(w, catalog.url)
        await saveKey(w, "typesafe-ai")

        const reply = await decide(w, "typesafe-ai", "judge-1", [question])
        expect("result" in reply, `experimental.generate.decisions: ${JSON.stringify(reply)}`)

        const data = (
          reply as {
            result: { answers: Array<{ name: string; probability: number }>; tokens?: { input?: number } }
          }
        ).result

        expect(
          data.answers[0]?.name === "is_ready" && data.answers[0].probability === 0.875 && data.tokens?.input === 12,
          `answers: ${JSON.stringify(data)}`,
        )

        expect(decisions.seen[0]?.authorization === `Bearer ${FAKE_KEY}`, "the saved key reaches the provider")

        const chat = await decide(w, "typesafe-ai", "chat-1", [question])
        expect(
          JSON.stringify(chat).includes("is a chat model, not a decision model"),
          `chat model: ${JSON.stringify(chat)}`,
        )

        const missing = await decide(w, "typesafe-ai", "nope", [question])
        expect(
          JSON.stringify(missing).includes("Model not found: typesafe-ai/nope"),
          `missing: ${JSON.stringify(missing)}`,
        )

        const twice = await decide(w, "typesafe-ai", "judge-1", [question, question])
        expect(
          JSON.stringify(twice).includes("Decision question names must be unique"),
          `duplicates: ${JSON.stringify(twice)}`,
        )
      } finally {
        catalog.stop()
        decisions.stop()
      }
    },
  },
  {
    id: "PRV4",
    title: "with models.dev unreachable, a provider from vibest.json still answers",
    run: async (w) => {
      const decisions = decisionServer()

      try {
        await writeConfig(w, { providers: localProvider(decisions.url) })
        await start(w, UNREACHABLE)
        await saveKey(w, "local")

        const listed = await authRows(w)
        expect(/^Local judge\s+Local judge\s+stored$/m.test(listed), `auth ls offline: ${listed}`)
        const reply = await decide(w, "local", "judge", [question])
        expect("result" in reply, `experimental.generate.decisions offline: ${JSON.stringify(reply)}`)
        expect(
          decisions.seen[0]?.authorization === `Bearer ${FAKE_KEY}`,
          "the saved key reaches the configured provider",
        )
      } finally {
        decisions.stop()
      }
    },
  },
]

export default checks
