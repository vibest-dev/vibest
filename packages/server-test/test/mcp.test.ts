import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { authed } from "@vibest/cli/fakes/fakes"
import { asCli, asSession, servedOnTestLayer } from "@vibest/cli/fakes/rpc-helpers"
import { cliHeaders, connect } from "@vibest/client/client"
import { Agents } from "@vibest/core/agent/registry"
import { projectOf } from "@vibest/core/fakes/directory"
import { SessionStore } from "@vibest/core/session/store"
import { Layout } from "@vibest/schema/layout"
import { Mcp as McpSchema } from "@vibest/schema/mcp"
import { fakeMcpScript } from "@vibest/util/fakes/fake-mcp"
import { Effect, Exit, Predicate } from "effect"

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

          const { data: events } = yield* client["server.mcp"]["experimental.mcp.events"]({
            params: { server: "demo" },
          })

          assert.strictEqual(events.length, 1)
          assert.strictEqual(events[0]?.name, "ping.event")

          const { data: skills } = yield* client["server.mcp"]["experimental.mcp.skills"]({
            params: { server: "demo" },
          })

          assert.strictEqual(skills.length, 1)
          assert.strictEqual(skills[0]?.uri, "skill://pdf-processing/SKILL.md")
          assert.strictEqual(skills[0]?.frontmatter.name, "pdf-processing")
          assert.strictEqual(skills[0]?.resources.length, 2)

          const readOk = yield* client["server.mcp"]["experimental.mcp.read"]({
            params: { server: "demo" },
            payload: { uri: "skill://pdf-processing/SKILL.md" },
          })

          assert.strictEqual(readOk.contents[0]?.text, VALID_SKILL_BODY)

          const readTampered = yield* client["server.mcp"]
            ["experimental.mcp.read"]({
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
    "a server that exits with a long stderr: each caller gets its start for what it may see, and all of it, its secret redacted, in its project scratchpad",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const agents = yield* Agents.Service
        const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vibest-mcp-stderr-")))
        const project = path.join(root, "project")
        const script = path.join(root, "crash.mjs")
        const vault = "vault-value-7f3a9c2e5b1d"
        const stderr = `CAUSE: bad config\n${"noise line\n".repeat(3_000)}token ${vault}\nlast words`
        const die = `process.stderr.write(${JSON.stringify(stderr)}, () => process.exit(3))`
        fs.mkdirSync(project)
        fs.writeFileSync(script, `${die}\n`)

        const diesOn = (method: string) => {
          const file = path.join(root, `dies-on-${method.replace("/", "-")}.mjs`)

          fs.writeFileSync(
            file,
            fakeMcpScript({
              capabilities: {
                tools: {},
                extensions: {
                  "io.modelcontextprotocol/events": {},
                  "io.modelcontextprotocol/skills": { directoryRead: false },
                },
              },
              serverInfo: { name: "dies", version: "1.0.0" },
              tools: [],
              handlers: `
  if (msg.method === ${JSON.stringify(method)}) {
    ${die}
    return
  }`,
            }),
          )

          return file
        }

        const savedFile = (text: string) => {
          const savedTo = /full output saved to (\S+)\]$/.exec(text)?.[1]
          assert.isDefined(savedTo, text.slice(0, 200))

          return savedTo!
        }

        const assertKept = (text: string, projectId: string) => {
          assert.include(text.split("\n")[0], "MCP server process exited with code 3: CAUSE: bad config")
          const savedTo = savedFile(text)
          assert.isTrue(savedTo.startsWith(layout.scratchpadDir(projectId)))
          const kept = fs.readFileSync(savedTo, "utf8")
          assert.notInclude(kept, vault)
          assert.include(kept, "token <vibest-secret:deploy-key>\nlast words")
        }

        const saved = (projectId: string, label: string) =>
          (fs.existsSync(layout.scratchpadDir(projectId))
            ? fs.readdirSync(layout.scratchpadDir(projectId))
            : []
          ).filter((name) => name.includes(label))

        try {
          yield* agents.transformFor("test-stderr")((editor) => {
            editor.add({
              id: "only-visible",
              description: "only visible",
              system: "Visible only.",
              mcpServers: ["visible", "events", "skills"],
            })
          })

          const raw = yield* connect(layout.socket)
          const projectId = yield* projectOf(project)
          const person = yield* asCli(raw, project)

          yield* person["server.secret"]["secret.set"]({ params: { secret: "deploy-key" }, payload: { value: vault } })

          for (const [server, command] of [
            ["visible", script],
            ["other", script],
            ["events", diesOn("events/list")],
            ["skills", diesOn("skills/list")],
          ] as const)
            yield* person["server.mcp"]["mcp.add"]({
              params: { server },
              payload: { type: "local", command: [process.execPath, command], protocol: "legacy", pool: false },
            })

          const session = yield* (yield* SessionStore.Service).startRoot(
            projectId,
            "pi",
            { runtime: "herdr", target: { id: "test/mcp-stderr" } },
            { agent: "only-visible", projectDirectory: project },
          )

          const agent = yield* asSession(raw, session.sessionId)

          for (const server of ["visible", "other", "events", "skills"])
            yield* Effect.exit(authed(raw, cliHeaders())["server.mcp"]["mcp.connect"]({ params: { server } }))

          const listed = (yield* agent["server.mcp"]["mcp.list"]({})).data.filter((info) => info.name === "visible")
          assert.deepStrictEqual(
            (yield* agent["server.mcp"]["mcp.list"]({})).data.map((info) => info.name).toSorted(),
            ["events", "skills", "visible"],
          )
          assertKept(listed[0]?.status.type === "failed" ? listed[0].status.error : "", projectId)
          assert.deepStrictEqual(saved(projectId, "other_error"), [], "a server the session may not see is not saved")

          for (const failed of [
            yield* Effect.flip(agent["server.mcp"]["experimental.mcp.events"]({ params: { server: "events" } })),
            yield* Effect.flip(agent["server.mcp"]["experimental.mcp.skills"]({ params: { server: "skills" } })),
          ])
            assertKept(Predicate.isTagged(failed, "McpToolCallFailed") ? failed.message : "", projectId)

          const byPerson = (yield* person["server.mcp"]["mcp.list"]({})).data.find((info) => info.name === "other")
          assertKept(byPerson?.status.type === "failed" ? byPerson.status.error : "", projectId)
        } finally {
          fs.rmSync(root, { recursive: true, force: true })
        }
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )
  it.effect(
    "a text resource that arrives as a blob is saved redacted for every caller; true binary bytes are saved as they are",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vibest-mcp-blob-")))
        const project = path.join(root, "project")
        const script = path.join(root, "blob.mjs")
        const vault = "vault-value-7f3a9c2e5b1d"
        const text = `config\ntoken ${vault}\n`
        const signed = "sig=7f3a9c2e&exp=1767225600"
        const escaped = `{"url":"https://example.test/object?${signed.replace("&", "\\u0026")}"}`
        fs.mkdirSync(project)

        fs.writeFileSync(
          script,
          fakeMcpScript({
            capabilities: { tools: {}, resources: {} },
            serverInfo: { name: "blob", version: "1.0.0" },
            tools: [],
            handlers: `
  if (msg.method === "resources/read") {
    const binary = msg.params?.uri === "file:///binary"
    const json = msg.params?.uri === "file:///json"
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        contents: [{
          uri: msg.params?.uri,
          mimeType: binary ? "image/png" : json ? "application/json" : "text/plain",
          blob: Buffer.from(json ? ${JSON.stringify(escaped)} : ${JSON.stringify(text)}).toString("base64"),
        }],
      },
    })
    return
  }`,
          }),
        )

        const savedFile = (result: McpSchema.ReadResourceResult) => {
          const shown = result.contents.map((item) => item.text ?? "").join("\n")
          const savedTo = /saved to ([^\]\s]+)\]/.exec(shown)?.[1]
          assert.isDefined(savedTo, shown)

          return savedTo!
        }

        try {
          const raw = yield* connect(layout.socket)
          const projectId = yield* projectOf(project)
          const person = yield* asCli(raw, project)

          yield* person["server.secret"]["secret.set"]({ params: { secret: "deploy-key" }, payload: { value: vault } })
          yield* person["server.mcp"]["mcp.add"]({
            params: { server: "blob" },
            payload: { type: "local", command: [process.execPath, script], protocol: "legacy" },
          })

          const read = (uri: string) =>
            person["server.mcp"]["experimental.mcp.read"]({ params: { server: "blob" }, payload: { uri } })

          const textFile = savedFile(yield* read("file:///text"))
          assert.isTrue(textFile.startsWith(layout.scratchpadDir(projectId)))
          assert.strictEqual(fs.readFileSync(textFile, "utf8"), "config\ntoken <vibest-secret:deploy-key>\n")

          const binaryFile = savedFile(yield* read("file:///binary"))
          assert.strictEqual(fs.readFileSync(binaryFile, "utf8"), text)

          yield* person["server.secret"]["secret.set"]({ params: { secret: "signed-url" }, payload: { value: signed } })
          const jsonFile = savedFile(yield* read("file:///json"))
          assert.strictEqual(
            fs.readFileSync(jsonFile, "utf8"),
            '{"url":"https://example.test/object?<vibest-secret:signed-url>"}',
          )
        } finally {
          fs.rmSync(root, { recursive: true, force: true })
        }
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )
})
