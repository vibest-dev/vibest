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

const catalogServer = (decisionURL: string) => {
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

export const start = (w: World, modelsURL: string) =>
  w.ok(["server", "start"], { env: { VIBEST_MODELS_URL: modelsURL, TYPESAFE_API_KEY: "" } })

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

export const decisionCall = `tools.vibest.generate_decisions({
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
        const empty = await w.ok(["auth", "list"])
        expect(empty.trim() === "No authenticated integrations", `auth list before any key: ${empty}`)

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
    id: "PRV2",
    title: "vibest auth saves keys encrypted, lists, switches and logs out like OpenCode, and never shows a key",
    run: async (w) => {
      const decisions = decisionServer()
      const catalog = catalogServer(decisions.url)

      try {
        await start(w, catalog.url)
        const refused = await w.vibest(["auth", "login", "typesafe-ai"])

        expect(
          refused.code !== 0 && refused.stderr.includes("API key input requires an interactive terminal"),
          `login without a terminal: ${refused.stderr}`,
        )

        const agent = await w.vibest(["auth", "login", "typesafe-ai"], { env: { VIBEST_SESSION_ID: "ses_agent" } })

        expect(
          agent.code !== 0 &&
            agent.stderr.trim() ===
              "Forbidden: vibest auth login is for the user, and agents never handle secret values.\nTell the user to run this in a terminal of their own:\n  vibest auth login typesafe-ai",
          `login from an agent: ${agent.stderr}`,
        )

        const login = await w.tty(["auth", "login", "typesafe-ai"], `${FAKE_KEY}\n`)
        expect(login.code === 0 && login.stdout.includes("Connected to TypeSafe"), `auth login: ${login.stdout}`)
        expect(!login.stdout.includes(FAKE_KEY), "the typed key is not echoed")

        const sealed = path.join(w.vibestHome, "secrets.enc")
        const stat = await fs.stat(sealed)
        expect((stat.mode & 0o777) === 0o600, `secrets.enc mode ${(stat.mode & 0o777).toString(8)}`)
        expect(!(await fs.readFile(sealed, "utf8")).includes(FAKE_KEY), "secrets.enc holds no plaintext key")

        const listed = await w.ok(["auth", "list"])
        expect(/^TypeSafe\s+TypeSafe\s+stored$/m.test(listed), `auth list: ${listed}`)

        const second = await w.tty(["auth", "login", "typesafe-ai"], `${FAKE_KEY}\n`)
        expect(second.code === 0, `second auth login: ${second.stdout}`)
        const switched = await w.ok(["auth", "switch", "typesafe-ai", "TypeSafe"])
        expect(switched.includes("Switched account for TypeSafe"), `switch: ${switched}`)

        const jsonText = await w.ok(["auth", "list", "--format", "json"])
        const json = JSON.parse(jsonText) as Array<{ connections: Array<{ label: string }> }>
        expect(json[0]?.connections[0]?.label === "TypeSafe", `active first: ${jsonText}`)

        const credentials = JSON.stringify(await w.api("/api/credential"))

        for (const [where, text] of [
          ["auth list --format json", jsonText],
          ["credential.list", credentials],
        ] as const)
          expect(!text.includes(FAKE_KEY) && !text.includes('"value"'), `${where} carries no key: ${text}`)

        const exported = await w.vibest(["auth", "export"])
        expect(exported.code !== 0 && !exported.stdout.includes(FAKE_KEY), `auth export is gone: ${exported.stdout}`)

        const ambiguous = await w.vibest(["auth", "logout", "typesafe-ai"])
        expect(ambiguous.code !== 0, "logout without a credential needs a terminal")
        const out = await w.ok(["auth", "logout", "typesafe-ai", "TypeSafe 2"])
        expect(out.includes("Removed account from TypeSafe"), `logout: ${out}`)
        const left = await w.ok(["auth", "list"])
        expect(/^TypeSafe\s+TypeSafe\s+stored$/m.test(left) && !left.includes("TypeSafe 2"), `after logout: ${left}`)
      } finally {
        catalog.stop()
        decisions.stop()
      }
    },
  },
  {
    id: "PRV3",
    title: "generate.decisions answers through a saved key and the models.dev route",
    run: async (w) => {
      const decisions = decisionServer()
      const catalog = catalogServer(decisions.url)

      try {
        await start(w, catalog.url)
        await saveKey(w, "typesafe-ai")

        const reply = await decide(w, "typesafe-ai", "judge-1", [question])
        expect("result" in reply, `generate.decisions: ${JSON.stringify(reply)}`)

        const data = (
          reply as {
            result: { data: { answers: Array<{ name: string; probability: number }>; tokens?: { input?: number } } }
          }
        ).result.data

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

        const listed = await w.ok(["auth", "list"])
        expect(/^Local judge\s+Local judge\s+stored$/m.test(listed), `auth list offline: ${listed}`)
        const reply = await decide(w, "local", "judge", [question])
        expect("result" in reply, `generate.decisions offline: ${JSON.stringify(reply)}`)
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
