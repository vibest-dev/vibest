import fs from "node:fs/promises"
import path from "node:path"

import type { Schema } from "effect"

import { expect, type World } from "../world.ts"

export const FAKE_KEY = "vbe-fake-decision-key"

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

export const saveKey = async (w: World, integrationID: string) => {
  const login = await w.tty(["auth", "login", integrationID], `${FAKE_KEY}\n`)
  expect(login.code === 0, `auth login ${integrationID}: ${login.stdout}`)
}

export const decisionCall = `tools.vibest.experimental_generate_decisions({
  model: { providerID: "local", id: "judge" },
  input: [{ type: "text", text: "CI is green." }],
  questions: [{ type: "predicate", name: "is_ready", instructions: "Is the build ready to ship?" }],
})`
