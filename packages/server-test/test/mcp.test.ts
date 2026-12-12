import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { cliHeaders, connect } from "@vibest/client/client"
import { projectOf } from "@vibest/core/fakes/directory"
import { SessionStore } from "@vibest/core/session/store"
import { Layout } from "@vibest/schema/layout"
import { authed } from "@vibest/testkit/fakes"
import { asCli, asSession, servedOnTestLayer } from "@vibest/testkit/rpc-helpers"
import { fakeMcpScript } from "@vibest/util/fakes/fake-mcp"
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
    "exposes mcp capability on server.ping and serves full MCP lifecycle, search, call truncation, events, and skill sync",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-mcp-srv-"))
        const script = path.join(workDir, "mcp-server.mjs")
        fs.writeFileSync(script, FAKE_STDIO_MCP, "utf8")

        try {
          const rawClient = yield* connect(layout.socket)
          const client = yield* asCli(rawClient, workDir)

          const ping = yield* rawClient["server.server"]["server.ping"]()
          assert.strictEqual(ping.capabilities?.mcp, true)

          const added = yield* client["server.mcp"]["mcp.add"]({
            params: { server: "demo" },
            payload: {
              type: "local",
              command: [process.execPath, script],
              directory: workDir,
              protocol: "legacy",
              exposure: "skill",
            },
          })

          assert.strictEqual(added.name, "demo")
          assert.strictEqual(added.exposure, "skill")

          const connected = yield* client["server.mcp"]["mcp.connect"]({ params: { server: "demo" } })

          assert.strictEqual(connected.status.type, "connected")
          assert.strictEqual(connected.toolCount, 2)

          const { data: found } = yield* client["server.mcp"]["mcp.search"]({ query: { query: "greet" } })
          assert.strictEqual(found.length, 1)
          assert.strictEqual(found[0]?.name, "greet")
          assert.strictEqual(found[0]?.signature, "{ name: string; }")

          const described = yield* client["server.mcp"]["mcp.describe"]({
            params: { server: "demo", tool: "greet" },
          })

          assert.strictEqual(described.description, "Greet a user by name")

          const callResult = yield* client["server.mcp"]["mcp.call"]({
            params: { server: "demo", tool: "greet" },
            payload: { arguments: { name: "Vibest" } },
          })

          assert.strictEqual(callResult.isError, false)
          assert.deepStrictEqual(callResult.content, [{ type: "text", text: "Hello, Vibest" }])

          const truncated = yield* client["server.mcp"]["mcp.call"]({
            params: { server: "demo", tool: "big_blob" },
            payload: {
              arguments: {},
              maxBytes: 1024,
            },
          })

          assert.strictEqual(truncated.truncated, true)
          assert.isString(truncated.outputFile)
          assert.strictEqual(fs.readFileSync(truncated.outputFile!, "utf8").length, 4096)

          const { data: events } = yield* client["server.mcp"]["mcp.events"]({ params: { server: "demo" } })

          assert.strictEqual(events.length, 1)
          assert.strictEqual(events[0]?.name, "ping.event")

          const { data: skills } = yield* client["server.mcp"]["mcp.skills"]({ params: { server: "demo" } })

          assert.strictEqual(skills.length, 1)
          assert.strictEqual(skills[0]?.uri, "skill://pdf-processing/SKILL.md")
          assert.strictEqual(skills[0]?.frontmatter.name, "pdf-processing")
          assert.strictEqual(skills[0]?.resources.length, 2)

          const readOk = yield* client["server.mcp"]["mcp.read"]({
            params: { server: "demo" },
            payload: { uri: "skill://pdf-processing/SKILL.md" },
          })

          assert.strictEqual(readOk.contents[0]?.text, VALID_SKILL_BODY)

          const readTampered = yield* client["server.mcp"]
            ["mcp.read"]({
              params: { server: "demo" },
              payload: { uri: "skill://pdf-processing/tampered.md" },
            })
            .pipe(Effect.exit)

          assert.isTrue(Exit.isFailure(readTampered))

          yield* client["server.mcp"]["mcp.disconnect"]({ params: { server: "demo" } })
          yield* client["server.mcp"]["mcp.remove"]({ params: { server: "demo" } })

          const { data: remaining } = yield* client["server.mcp"]["mcp.list"]()
          assert.strictEqual(remaining.length, 0)
        } finally {
          fs.rmSync(workDir, { recursive: true, force: true })
        }
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )

  it.effect(
    "runs a local server without cwd in ~/.vibest, whoever calls it",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vibest-mcp-dir-")))
        const project = path.join(root, "project")
        const script = path.join(root, "cwd-mcp.mjs")
        fs.mkdirSync(project)

        fs.writeFileSync(
          script,
          fakeMcpScript({
            capabilities: { tools: {} },
            serverInfo: { name: "cwd-mcp", version: "1.0.0" },
            tools: [
              {
                name: "cwd",
                description: "Its working directory",
                inputSchema: { type: "object" },
                call: "return process.cwd()",
              },
            ],
          }),
        )

        try {
          const raw = yield* connect(layout.socket)
          const projectId = yield* projectOf(project)
          const person = yield* asCli(raw, project)

          yield* person["server.mcp"]["mcp.add"]({
            params: { server: "here" },
            payload: { type: "local", command: [process.execPath, script], protocol: "legacy" },
          })

          const session = yield* (yield* SessionStore.Service).startRoot(
            projectId,
            "pi",
            { runtime: "herdr", target: { id: "test/mcp-dir" } },
            { agent: "coordinator", projectDirectory: project },
          )

          const cwd = (client: Effect.Success<ReturnType<typeof asCli>>) =>
            Effect.map(
              client["server.mcp"]["mcp.call"]({ params: { server: "here", tool: "cwd" }, payload: {} }),
              (result) => JSON.stringify(result),
            )

          const home = fs.realpathSync(layout.home)

          for (const caller of [person, yield* asSession(raw, session.sessionId), authed(raw, cliHeaders())]) {
            const answer = yield* cwd(caller)
            assert.include(answer, home)
            assert.notInclude(answer, project)
          }
        } finally {
          fs.rmSync(root, { recursive: true, force: true })
        }
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )

  it.effect(
    "a server that exits with a long stderr: the session sees its start, and all of it, its secret redacted, is saved in its project scratchpad",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vibest-mcp-stderr-")))
        const project = path.join(root, "project")
        const script = path.join(root, "crash.mjs")
        const vault = "vault-value-7f3a9c2e5b1d"
        const stderr = `CAUSE: bad config\n${"noise line\n".repeat(3_000)}token ${vault}\nlast words`
        fs.mkdirSync(project)
        fs.writeFileSync(script, `process.stderr.write(${JSON.stringify(stderr)}, () => process.exit(3))\n`)

        try {
          const raw = yield* connect(layout.socket)
          const projectId = yield* projectOf(project)
          const person = yield* asCli(raw, project)

          yield* person["server.secret"]["secret.set"]({ params: { secret: "deploy-key" }, payload: { value: vault } })
          yield* person["server.mcp"]["mcp.add"]({
            params: { server: "crash" },
            payload: { type: "local", command: [process.execPath, script], protocol: "legacy", pool: false },
          })

          const session = yield* (yield* SessionStore.Service).startRoot(
            projectId,
            "pi",
            { runtime: "herdr", target: { id: "test/mcp-stderr" } },
            { agent: "coordinator", projectDirectory: project },
          )

          const agent = yield* asSession(raw, session.sessionId)
          yield* Effect.exit(agent["server.mcp"]["mcp.connect"]({ params: { server: "crash" } }))
          const listed = (yield* agent["server.mcp"]["mcp.list"]({})).data.find((info) => info.name === "crash")
          const error = listed?.status.type === "failed" ? listed.status.error : ""
          const savedTo = /full output saved to (\S+)\]$/.exec(error)?.[1]

          assert.include(error.split("\n")[0], "MCP server process exited with code 3: CAUSE: bad config")
          assert.isDefined(savedTo)
          assert.isTrue(savedTo!.startsWith(layout.scratchpadDir(projectId)))
          const kept = fs.readFileSync(savedTo!, "utf8")
          assert.notInclude(kept, vault)
          assert.include(kept, "token <vibest-secret:deploy-key>\nlast words")
        } finally {
          fs.rmSync(root, { recursive: true, force: true })
        }
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )
})
