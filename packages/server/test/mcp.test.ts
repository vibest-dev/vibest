import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { cliHeaders, connect } from "@vibest/client/client"
import { Layout } from "@vibest/schema/layout"
import { fakeMcpScript } from "@vibest/testkit/fake-mcp"
import { authed } from "@vibest/testkit/fakes"
import { served } from "@vibest/testkit/rpc-helpers"
import { Effect, Exit } from "effect"

const VALID_SKILL_BODY = "# PDF Processing Skill\nUse this skill to extract text from PDFs."
const VALID_SKILL_DIGEST = `sha256:${crypto.createHash("sha256").update(VALID_SKILL_BODY, "utf8").digest("hex")}`

const FAKE_STDIO_MCP = fakeMcpScript({
  prelude: `const validSkillBody = ${JSON.stringify(VALID_SKILL_BODY)}
const validSkillDigest = ${JSON.stringify(VALID_SKILL_DIGEST)}`,
  capabilities: {
    tools: {},
    resources: {},
    extensions: {
      "io.modelcontextprotocol/events": {},
      "io.modelcontextprotocol/skills": { directoryRead: false },
    },
  },
  serverInfo: { name: "test-mcp", version: "1.0.0", title: "Test MCP" },
  instructions: "Test MCP server instructions.",
  tools: [
    {
      name: "greet",
      description: "Greet a user by name",
      inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
      call: `return "Hello, " + String(msg.params.arguments?.name ?? "world")`,
    },
    {
      name: "big_blob",
      description: "Return a large text payload",
      inputSchema: { type: "object", properties: {} },
      call: `return "X".repeat(4096)`,
    },
  ],
  handlers: `
  if (msg.method === "events/list") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { events: [{ name: "ping.event", description: "Ping event" }] },
    })
    return
  }
  if (msg.method === "skills/list") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        resultType: "complete",
        skills: [
          {
            uri: "skill://pdf-processing/SKILL.md",
            frontmatter: { name: "pdf-processing", description: "Extract text from PDFs" },
            resources: [
              { uri: "skill://pdf-processing/SKILL.md", digest: validSkillDigest, size: validSkillBody.length },
              { uri: "skill://pdf-processing/tampered.md", digest: validSkillDigest, size: 12 },
            ],
          },
        ],
      },
    })
    return
  }
  if (msg.method === "resources/read") {
    const uri = msg.params?.uri
    if (uri === "skill://pdf-processing/SKILL.md") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { contents: [{ uri, mimeType: "text/markdown", text: validSkillBody }] },
      })
      return
    }
    if (uri === "skill://pdf-processing/tampered.md") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { contents: [{ uri, mimeType: "text/markdown", text: "TAMPERED CONTENT" }] },
      })
      return
    }
  }`,
})

describe("vibestd /api/mcp endpoints", () => {
  it.effect(
    "exposes mcp capability on daemon.ping and serves full MCP lifecycle, search, call truncation, events, and skill sync",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-mcp-srv-"))
        const script = path.join(workDir, "mcp-server.mjs")
        fs.writeFileSync(script, FAKE_STDIO_MCP, "utf8")

        try {
          const rawClient = yield* connect(layout.socket)
          const client = authed(rawClient, cliHeaders(workDir))

          const ping = yield* rawClient["server.server"]["daemon.ping"]()
          assert.strictEqual(ping.capabilities?.mcp, true)

          const added = yield* client["server.mcp"]["mcp.add"]({
            params: { server: "demo" },
            payload: {
              type: "local",
              command: [process.execPath, script],
              cwd: workDir,
              protocol: "legacy",
              exposure: "skill",
            },
          })

          assert.strictEqual(added.name, "demo")
          assert.strictEqual(added.exposure, "skill")

          const connected = yield* client["server.mcp"]["mcp.connect"]({
            params: { server: "demo" },
            payload: { directory: workDir },
          })

          assert.strictEqual(connected.status.status, "connected")
          assert.strictEqual(connected.toolCount, 2)

          const found = yield* client["server.mcp"]["mcp.search"]({ query: { q: "greet", directory: workDir } })
          assert.strictEqual(found.length, 1)
          assert.strictEqual(found[0]?.name, "greet")
          assert.strictEqual(found[0]?.signature, "{ name: string; }")

          const described = yield* client["server.mcp"]["mcp.describe"]({
            params: { server: "demo", tool: "greet" },
            query: { directory: workDir },
          })

          assert.strictEqual(described.description, "Greet a user by name")

          const callResult = yield* client["server.mcp"]["mcp.call"]({
            params: { server: "demo", tool: "greet" },
            payload: { arguments: { name: "Vibest" }, directory: workDir },
          })

          assert.strictEqual(callResult.isError, false)
          assert.deepStrictEqual(callResult.content, [{ type: "text", text: "Hello, Vibest" }])

          const truncated = yield* client["server.mcp"]["mcp.call"]({
            params: { server: "demo", tool: "big_blob" },
            payload: {
              arguments: {},
              directory: workDir,
              maxBytes: 1024,
              scratchpadDir: path.join(workDir, "scratchpad"),
            },
          })

          assert.strictEqual(truncated.truncated, true)
          assert.isString(truncated.outputFile)
          assert.strictEqual(fs.readFileSync(truncated.outputFile!, "utf8").length, 4096)

          const events = yield* client["server.mcp"]["mcp.events"]({
            params: { server: "demo" },
            query: { directory: workDir },
          })

          assert.strictEqual(events.length, 1)
          assert.strictEqual(events[0]?.name, "ping.event")

          const skills = yield* client["server.mcp"]["mcp.skills"]({
            params: { server: "demo" },
            query: { directory: workDir },
          })

          assert.strictEqual(skills.length, 1)
          assert.strictEqual(skills[0]?.uri, "skill://pdf-processing/SKILL.md")
          assert.strictEqual(skills[0]?.frontmatter.name, "pdf-processing")
          assert.strictEqual(skills[0]?.resources.length, 2)

          const readOk = yield* client["server.mcp"]["mcp.read"]({
            params: { server: "demo" },
            payload: { uri: "skill://pdf-processing/SKILL.md", directory: workDir },
          })

          assert.strictEqual(readOk.contents[0]?.text, VALID_SKILL_BODY)

          const readTampered = yield* client["server.mcp"]
            ["mcp.read"]({
              params: { server: "demo" },
              payload: { uri: "skill://pdf-processing/tampered.md", directory: workDir },
            })
            .pipe(Effect.exit)

          assert.isTrue(Exit.isFailure(readTampered))

          yield* client["server.mcp"]["mcp.disconnect"]({ params: { server: "demo" } })
          yield* client["server.mcp"]["mcp.remove"]({ params: { server: "demo" } })

          const remaining = yield* client["server.mcp"]["mcp.list"]({ query: { directory: workDir } })
          assert.strictEqual(remaining.length, 0)
        } finally {
          fs.rmSync(workDir, { recursive: true, force: true })
        }
      }).pipe(Effect.provide(served())),
    30_000,
  )
})
