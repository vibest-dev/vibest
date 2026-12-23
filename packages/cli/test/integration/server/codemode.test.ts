import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { writeCodeFile } from "@vibest/cli/fakes/fakes"
import { asCli, servedOnTestLayer } from "@vibest/cli/fakes/rpc-helpers"
import { cliHeaders, connect, HttpConnector, withHeaders } from "@vibest/client/client"
import { Config } from "@vibest/core/config"
import { session as draftSession } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { newSessionId } from "@vibest/core/fakes/ids"
import { makeRepository } from "@vibest/core/fakes/repository"
import { SessionStore } from "@vibest/core/session/store"
import { DIRECTORY_HEADER } from "@vibest/schema/headers"
import { Layout } from "@vibest/schema/layout"
import { VibestApiTools } from "@vibest/server/codemode/vibest-api-tools"
import { fakeMcpScript } from "@vibest/util/fakes/fake-mcp"
import { Effect } from "effect"
import { HttpClient } from "effect/http"

const FAKE_ISSUES_MCP = fakeMcpScript({
  capabilities: { tools: {} },
  serverInfo: { name: "issues-mcp", version: "1.0.0" },
  tools: [
    {
      name: "list_issues",
      description: "List issues",
      inputSchema: { type: "object", properties: { state: { type: "string" } }, required: ["state"] },
      call: `const items = [
      { id: 1, title: "Fix QuickJS", priority: "high", state: "open" },
      { id: 2, title: "Update docs", priority: "low", state: "open" },
      { id: 3, title: "Old bug", priority: "high", state: "closed" },
    ].filter((i) => i.state === (msg.params.arguments?.state ?? "open"))
    return JSON.stringify(items)`,
    },
  ],
})

const FAKE_NOTIFY_MCP = fakeMcpScript({
  capabilities: { tools: {} },
  serverInfo: { name: "notify-mcp", version: "1.0.0" },
  tools: [
    {
      name: "summarize",
      description: "Summarize a title",
      inputSchema: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
      call: `return JSON.stringify({ tag: "ALERT:" + String(msg.params.arguments?.title) })`,
    },
  ],
})

describe("vibestd /api/experimental/codemode endpoints", () => {
  it.effect(
    "chains tools across two fake MCP servers with Promise.all, respects codemode:false, and serves declarations",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-cm-srv-"))
        const issuesScript = path.join(workDir, "issues.mjs")
        const notifyScript = path.join(workDir, "notify.mjs")
        fs.writeFileSync(issuesScript, FAKE_ISSUES_MCP, "utf8")
        fs.writeFileSync(notifyScript, FAKE_NOTIFY_MCP, "utf8")

        try {
          const rawClient = yield* connect(layout.socket)
          const client = yield* asCli(rawClient, workDir)

          const ping = yield* rawClient["server.server"]["server.ping"]()
          assert.strictEqual(ping.capabilities?.codemode, true)

          yield* client["server.mcp"]["mcp.add"]({
            params: { server: "issues" },
            payload: {
              type: "local",
              command: [process.execPath, issuesScript],
              directory: workDir,
              protocol: "legacy",
            },
          })

          yield* client["server.mcp"]["mcp.add"]({
            params: { server: "notify" },
            payload: {
              type: "local",
              command: [process.execPath, notifyScript],
              directory: workDir,
              protocol: "legacy",
            },
          })

          yield* client["server.mcp"]["mcp.add"]({
            params: { server: "hidden" },
            payload: {
              type: "local",
              command: [process.execPath, notifyScript],
              directory: workDir,
              protocol: "legacy",
              codemode: false,
            },
          })

          const decls = yield* client["server.codemode"]["experimental.codemode.declarations"]({ query: {} })

          assert.sameMembers([...decls.servers], ["vibest", "issues", "notify"])
          assert.isAtLeast(decls.toolCount, 12)
          assert.include(decls.declarations, "list_issues")
          assert.include(decls.declarations, "summarize")
          assert.include(decls.declarations, "session_list")
          assert.include(decls.declarations, "session_get")
          assert.include(decls.declarations, "project_search")
          assert.include(decls.declarations, "experimental_mcp_skills")
          assert.include(decls.declarations, "experimental_mcp_read")
          assert.notInclude(decls.declarations, "hidden")

          const execResult = yield* client["server.codemode"]["experimental.codemode.execute"]({
            headers: {},
            payload: {
              code: `
                const open = await tools.issues.list_issues({ state: "open" });
                const high = open.filter((item) => item.priority === "high");
                const alerts = await Promise.all(high.map((item) => tools.notify.summarize({ title: item.title })));
                return { count: alerts.length, tags: alerts.map((a) => a.tag) };
              `,
            },
          })

          assert.strictEqual(execResult.outcome, "succeeded")

          if (execResult.outcome === "succeeded") {
            assert.deepStrictEqual(execResult.value, { count: 1, tags: ["ALERT:Fix QuickJS"] })
            assert.strictEqual(execResult.calls.length, 2)
            assert.strictEqual(execResult.calls[0]?.path, "issues.list_issues")
            assert.strictEqual(execResult.calls[1]?.path, "notify.summarize")
          }

          const hiddenResult = yield* client["server.codemode"]["experimental.codemode.execute"]({
            headers: {},
            payload: {
              code: 'return await tools.hidden.summarize({ title: "secret" });',
            },
          })

          assert.strictEqual(hiddenResult.outcome, "failed")

          if (hiddenResult.outcome === "failed") {
            assert.include(hiddenResult.error.message, "not enabled for CodeMode")
          }
        } finally {
          fs.rmSync(workDir, { recursive: true, force: true })
        }
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )

  it.effect(
    "does not eagerly spawn uncalled MCP servers during experimental.codemode.execute",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-cm-lazy-"))
        const issuesScript = path.join(workDir, "issues.mjs")
        const sentinelMarker = path.join(workDir, "unused-spawned.txt")
        const unusedScript = path.join(workDir, "unused.mjs")
        fs.writeFileSync(issuesScript, FAKE_ISSUES_MCP, "utf8")
        fs.writeFileSync(
          unusedScript,
          `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(sentinelMarker)}, "spawned");`,
          "utf8",
        )

        try {
          const rawClient = yield* connect(layout.socket)
          const client = yield* asCli(rawClient, workDir)

          yield* client["server.mcp"]["mcp.add"]({
            params: { server: "issues" },
            payload: {
              type: "local",
              command: [process.execPath, issuesScript],
              directory: workDir,
              protocol: "legacy",
            },
          })

          yield* client["server.mcp"]["mcp.add"]({
            params: { server: "unused" },
            payload: {
              type: "local",
              command: [process.execPath, unusedScript],
              directory: workDir,
              protocol: "legacy",
            },
          })

          const execResult = yield* client["server.codemode"]["experimental.codemode.execute"]({
            headers: {},
            payload: {
              code: 'const open = await tools.issues.list_issues({ state: "open" }); return open.length;',
            },
          })

          assert.strictEqual(execResult.outcome, "succeeded")

          if (execResult.outcome === "succeeded") {
            assert.strictEqual(execResult.value, 2)
          }

          assert.isFalse(fs.existsSync(sentinelMarker))
        } finally {
          fs.rmSync(workDir, { recursive: true, force: true })
        }
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )

  it.effect(
    "derives tools.vibest.* directly from OpenApi.fromApi(VibestApi) and dispatches through unified HTTP API",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const repo = yield* makeRepository
        const skillBody = "# Release Skill\nCheck CI before tagging."
        const skillDigest = `sha256:${crypto.createHash("sha256").update(skillBody, "utf8").digest("hex")}`

        const skillMcpScript = path.join(repo, "skill-mcp.mjs")

        fs.writeFileSync(
          skillMcpScript,
          fakeMcpScript({
            prelude: `const body = ${JSON.stringify(skillBody)}
const digest = ${JSON.stringify(skillDigest)}`,
            capabilities: { resources: {}, extensions: { "io.modelcontextprotocol/skills": {} } },
            serverInfo: { name: "skill-mcp", version: "1.0.0" },
            handlers: `
  if (msg.method === "skills/list") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        resultType: "complete",
        skills: [
          {
            uri: "skill://release/SKILL.md",
            frontmatter: { name: "release", description: "Release checklist" },
            resources: [{ uri: "skill://release/SKILL.md", digest, size: body.length }],
          },
        ],
      },
    })
    return
  }
  if (msg.method === "resources/read") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { contents: [{ uri: msg.params?.uri, mimeType: "text/markdown", text: body }] },
    })
  }`,
          }),
          "utf8",
        )

        const rawClient = yield* connect(layout.socket)
        const cli = yield* asCli(rawClient, repo)

        const claimed = yield* cli["server.session"]["session.claim"]({
          headers: {},
          payload: {
            agent: "coordinator",
            harness: "pi",
            terminal: { id: "test/vibest-api-tools" },
          },
        })

        const memoryDir = path.join(layout.project(claimed.projectId), "memory")
        fs.mkdirSync(memoryDir, { recursive: true })
        fs.writeFileSync(path.join(memoryDir, "note.md"), "Remember: single source of truth via VibestApi\n", "utf8")

        yield* cli["server.mcp"]["mcp.add"]({
          params: { server: "docs-mcp" },
          payload: {
            type: "local",
            command: [process.execPath, skillMcpScript],
            directory: repo,
            protocol: "legacy",
          },
        })

        const vibestDecls = yield* cli["server.codemode"]["experimental.codemode.declarations"]({
          query: { server: "vibest" },
        })

        assert.deepStrictEqual([...vibestDecls.servers], ["vibest"])
        assert.include(vibestDecls.declarations, "session_list")
        assert.include(vibestDecls.declarations, "session_get")
        assert.include(vibestDecls.declarations, "project_search")
        assert.include(vibestDecls.declarations, "experimental_mcp_read")

        const execResult = yield* cli["server.codemode"]["experimental.codemode.execute"]({
          headers: {},
          payload: {
            bindings: { targetId: claimed.sessionId, repoDir: repo },
            code: `
              const [listed, detail, hits, skills, skillDoc] = await Promise.all([
                tools.vibest.session_list({}),
                tools.vibest.session_get({ sessionId: targetId }),
                tools.vibest.project_search({ query: "single source of truth" }),
                tools.vibest.experimental_mcp_skills({ server: "docs-mcp" }),
                tools.vibest.experimental_mcp_read({ server: "docs-mcp", uri: "skill://release/SKILL.md" }),
              ]);
              return {
                sessionCount: listed.data.length,
                gotId: detail.session.sessionId,
                hit: hits.data[0] ?? null,
                skillName: skills.data[0]?.frontmatter?.name ?? null,
                skillText: skillDoc.contents[0]?.text ?? null,
              };
            `,
          },
        })

        assert.strictEqual(execResult.outcome, "succeeded")

        if (execResult.outcome === "succeeded") {
          assert.deepStrictEqual(execResult.value, {
            sessionCount: 1,
            gotId: claimed.sessionId,
            hit: "memory/note.md:1: Remember: single source of truth via VibestApi",
            skillName: "release",
            skillText: skillBody,
          })
        }
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )

  it.effect(
    "receives full untruncated >64 KiB JSON inside CodeMode while outer HTTP mcp.call truncates via ToolOutput",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-cm-big-"))
        const bigScript = path.join(workDir, "big-mcp.mjs")

        fs.writeFileSync(
          bigScript,
          fakeMcpScript({
            prelude: `const items = Array.from({ length: 1500 }, (_, i) => ({
  id: i + 1,
  tag: i === 42 || i === 1337 ? "critical" : "normal",
  payload: "x".repeat(48),
}))`,
            capabilities: { tools: {} },
            serverInfo: { name: "big-mcp", version: "1.0.0" },
            tools: [
              {
                name: "dump_items",
                description: "Return 1500 items",
                inputSchema: { type: "object", properties: {} },
                call: `return JSON.stringify(items)`,
              },
            ],
          }),
          "utf8",
        )

        try {
          const rawClient = yield* connect(layout.socket)
          const client = yield* asCli(rawClient, workDir)

          yield* client["server.mcp"]["mcp.add"]({
            params: { server: "big" },
            payload: {
              type: "local",
              command: [process.execPath, bigScript],
              directory: workDir,
              protocol: "legacy",
            },
          })

          const cmRes = yield* client["server.codemode"]["experimental.codemode.execute"]({
            headers: {},
            payload: {
              code: `
                const all = await tools.big.dump_items({});
                const critical = all.filter((item) => item.tag === "critical").map((item) => item.id);
                return { total: all.length, critical };
              `,
            },
          })

          assert.strictEqual(cmRes.outcome, "succeeded")

          if (cmRes.outcome === "succeeded") {
            assert.deepStrictEqual(cmRes.value, { total: 1500, critical: [43, 1338] })
          }

          const httpRes = yield* client["server.mcp"]["mcp.call"]({
            params: { server: "big", tool: "dump_items" },
            payload: { arguments: {} },
          })

          assert.strictEqual(httpRes.truncated, true)
          assert.isDefined(httpRes.outputFile)
          const saved = fs.readFileSync(httpRes.outputFile!, "utf8")
          const parsedSaved = JSON.parse(saved) as Array<{ readonly id: number }>
          assert.strictEqual(parsedSaved.length, 1500)

          const unfilteredCm = yield* client["server.codemode"]["experimental.codemode.execute"]({
            headers: {},
            payload: {
              code: "return await tools.big.dump_items({});",
            },
          })

          assert.strictEqual(unfilteredCm.outcome, "succeeded")

          if (unfilteredCm.outcome === "succeeded") {
            assert.strictEqual(unfilteredCm.truncated, true)
            assert.isDefined(unfilteredCm.outputFile)
            const savedCm = fs.readFileSync(unfilteredCm.outputFile!, "utf8")
            const parsedCm = JSON.parse(savedCm) as Array<{ readonly id: number }>
            assert.strictEqual(parsedCm.length, 1500)
          }
        } finally {
          fs.rmSync(workDir, { recursive: true, force: true })
        }
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )

  it.effect(
    "filters mutating operations out of vibest.json codemode.vibest allowlist and supports hyphenated MCP server filtering",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-cm-r2-"))
        const docsScript = path.join(workDir, "docs-mcp.mjs")
        fs.writeFileSync(docsScript, FAKE_ISSUES_MCP, "utf8")

        try {
          fs.writeFileSync(
            path.join(layout.home, "vibest.json"),
            JSON.stringify({
              codemode: {
                vibest: ["session.list", "session.run", "session.send", "server.stop", "automation.remove"],
              },
            }),
            "utf8",
          )

          const provider = yield* VibestApiTools.make().pipe(
            Effect.provideService(HttpConnector.Service, () => HttpClient.make(() => Effect.die("unused"))),
            Effect.provide(Config.layer),
          )

          assert.deepStrictEqual(
            (yield* provider.allowlist).tools.map((tool) => tool.name),
            ["session_list"],
          )

          const rawClient = yield* connect(layout.socket)
          const client = yield* asCli(rawClient, workDir)

          yield* client["server.mcp"]["mcp.add"]({
            params: { server: "docs-mcp" },
            payload: {
              type: "local",
              command: [process.execPath, docsScript],
              directory: workDir,
              protocol: "legacy",
            },
          })

          const hyphenRes = yield* client["server.codemode"]["experimental.codemode.execute"]({
            headers: {},
            payload: {
              servers: ["docs-mcp"],
              code: 'const open = await tools.docs_mcp.list_issues({ state: "open" }); return open.length;',
            },
          })

          assert.strictEqual(hyphenRes.outcome, "succeeded")

          if (hyphenRes.outcome === "succeeded") {
            assert.strictEqual(hyphenRes.value, 2)
          }

          const deniedExternal = yield* client["server.codemode"]["experimental.codemode.execute"]({
            headers: {},
            payload: {
              servers: ["vibest"],
              code: 'return await tools.docs_mcp.list_issues({ state: "open" });',
            },
          })

          assert.strictEqual(deniedExternal.outcome, "failed")

          if (deniedExternal.outcome === "failed") {
            assert.include(deniedExternal.error.message, "not included in the allowed servers list")
          }

          const allowedBuiltin = yield* client["server.codemode"]["experimental.codemode.execute"]({
            headers: {},
            payload: {
              servers: ["vibest"],
              code: "const listed = await tools.vibest.session_list({}); return Array.isArray(listed.data);",
            },
          })

          assert.strictEqual(allowedBuiltin.outcome, "succeeded")

          if (allowedBuiltin.outcome === "succeeded") {
            assert.strictEqual(allowedBuiltin.value, true)
          }
        } finally {
          fs.rmSync(workDir, { recursive: true, force: true })
        }
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )

  it.effect("a user's script asks tools.vibest about the project of its folder, and needs no project of its own", () =>
    Effect.gen(function* () {
      const layout = yield* Layout
      const store = yield* SessionStore.Service
      const raw = yield* connect(layout.socket)
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)
      const sessionId = newSessionId()
      yield* store.insertSession(draftSession(sessionId), projectId)
      yield* store.insertSession(draftSession(newSessionId()), yield* projectOf(yield* makeRepository))

      const run = (directory: string, code: string) =>
        withHeaders(raw["server.codemode"]["experimental.codemode.execute"]({ headers: {}, payload: { code } }), {
          ...cliHeaders(),
          [DIRECTORY_HEADER]: directory,
        }).pipe(Effect.map((ran) => (ran.outcome === "succeeded" ? ran.value : ran)))

      const asked = yield* run(
        repo,
        `const [listed, project] = await Promise.all([tools.vibest.session_list({}), tools.vibest.project_current({})]);
           return { sessions: listed.data.map((row) => row.sessionId), project: project.directory };`,
      )

      assert.deepStrictEqual(asked, { sessions: [sessionId], project: layout.project(projectId) })
      assert.strictEqual(yield* run(yield* makeRepository, "return 1;"), 1)
    }).pipe(Effect.provide(servedOnTestLayer())),
  )

  it.effect(
    "runs a code file of the project's codemode folder by name, and refuses a missing one naming the folder",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const repo = yield* makeRepository
        const client = yield* asCli(yield* connect(layout.socket), repo)
        const { projectId } = yield* client["server.project"]["project.add"]({ payload: { directory: repo } })
        yield* writeCodeFile(projectId, undefined, "one.js", "return 1;")

        const ran = yield* client["server.codemode"]["experimental.codemode.execute"]({
          headers: {},
          payload: { codeFile: "one.js" },
        })

        assert.deepStrictEqual(ran.outcome === "succeeded" && ran.value, 1)

        const missing = yield* Effect.flip(
          client["server.codemode"]["experimental.codemode.execute"]({ headers: {}, payload: { codeFile: "two.js" } }),
        )

        assert.strictEqual(missing._tag, "CodeFileNotFound")
        assert.include(missing.message, layout.codemodeFolder(projectId))

        const both = yield* Effect.flip(
          client["server.codemode"]["experimental.codemode.execute"]({
            headers: {},
            payload: { code: "return 1;", codeFile: "one.js" },
          }),
        )

        assert.strictEqual(both._tag, "InvalidRequest")
      }).pipe(Effect.provide(servedOnTestLayer())),
  )

  it.effect(
    "reads codemode.vibest again, keeps the last allowlist when the section or the file cannot be used, and does not restore the default",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const file = path.join(layout.home, "vibest.json")

        const declarations = Effect.gen(function* () {
          const rawClient = yield* connect(layout.socket)
          const client = yield* asCli(rawClient, layout.home)

          return yield* client["server.codemode"]["experimental.codemode.declarations"]({ query: { server: "vibest" } })
        })

        const initial = yield* declarations

        fs.writeFileSync(file, JSON.stringify({ codemode: { vibest: ["session.list"] } }))

        const narrowed = yield* declarations
        assert.include(narrowed.declarations, "session_list")
        assert.notInclude(narrowed.declarations, "project_search")
        assert.notStrictEqual(narrowed.toolCount, initial.toolCount)

        fs.writeFileSync(file, JSON.stringify({ codemode: { vibest: { bad: true } } }))
        const invalid = yield* declarations
        assert.include(invalid.declarations, "session_list")
        assert.notInclude(invalid.declarations, "project_search")
        assert.strictEqual(invalid.toolCount, narrowed.toolCount)
        assert.ok(invalid.problems.some((problem) => problem.includes("codemode")))

        fs.rmSync(file)
        fs.mkdirSync(file)
        const unreadable = yield* declarations
        assert.strictEqual(unreadable.toolCount, narrowed.toolCount)
        assert.ok(unreadable.problems.some((problem) => problem.includes("could not be read")))
        fs.rmSync(file, { recursive: true })
      }).pipe(Effect.provide(servedOnTestLayer())),
  )

  it.effect("automation validation reads the current codemode.vibest allowlist", () =>
    Effect.gen(function* () {
      const layout = yield* Layout
      const file = path.join(layout.home, "vibest.json")
      const repo = yield* makeRepository
      const client = yield* asCli(yield* connect(layout.socket), repo)
      const { projectId } = yield* client["server.project"]["project.add"]({ payload: { directory: repo } })

      fs.writeFileSync(file, JSON.stringify({ codemode: { vibest: ["plugin.list"] } }))
      yield* writeCodeFile(projectId, undefined, "list.js", "return await tools.vibest.plugin_list({});")

      const created = yield* client["server.automation"]["automation.create"]({
        headers: {},
        payload: {
          name: "see-plugins",
          trigger: { type: "every", every: "5 minutes" },
          action: { type: "code", codeFile: "list.js" },
        },
      })

      assert.strictEqual(created.status, "active")

      fs.writeFileSync(file, JSON.stringify({ codemode: { vibest: ["session.list"] } }))

      const refused = yield* Effect.flip(
        client["server.automation"]["automation.create"]({
          headers: {},
          payload: {
            name: "stale",
            trigger: { type: "every", every: "5 minutes" },
            action: { type: "code", codeFile: "list.js" },
          },
        }),
      )

      assert.strictEqual(refused._tag, "InvalidAutomation")
      assert.include(refused.message, "plugin_list")
    }).pipe(Effect.provide(servedOnTestLayer())),
  )
})
