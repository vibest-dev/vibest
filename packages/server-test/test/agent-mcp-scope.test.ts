import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { authed, writeCodeFile } from "@vibest/cli/fakes/fakes"
import { asCli, failureTag, servedOnTestLayer } from "@vibest/cli/fakes/rpc-helpers"
import { connect } from "@vibest/client/client"
import { Agents } from "@vibest/core/agent/registry"
import { makeRepository } from "@vibest/core/fakes/repository"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { Layout } from "@vibest/schema/layout"
import { fakeMcpScript } from "@vibest/util/fakes/fake-mcp"
import { Effect } from "effect"

const makeFakeMcp = (serverTitle: string, sentinelPath?: string) =>
  fakeMcpScript({
    prelude: sentinelPath !== undefined ? `fs.writeFileSync(${JSON.stringify(sentinelPath)}, "spawned", "utf8")` : "",
    capabilities: {
      tools: {},
      resources: {},
      extensions: {
        "io.modelcontextprotocol/events": {},
        "io.modelcontextprotocol/skills": { directoryRead: false },
      },
    },
    serverInfo: { name: serverTitle, version: "1.0.0" },
    tools: [
      {
        name: "ping",
        description: `Ping ${serverTitle}`,
        inputSchema: { type: "object", properties: {} },
        call: `return JSON.stringify({ from: ${JSON.stringify(serverTitle)} })`,
      },
    ],
    handlers: `
  if (msg.method === "events/list") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { events: [{ name: "tick", description: "Tick" }] },
    })
    return
  }
  if (msg.method === "skills/list") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { resultType: "complete", skills: [] },
    })
    return
  }
  if (msg.method === "resources/read") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { contents: [{ uri: msg.params?.uri, mimeType: "text/plain", text: "ok" }] },
    })
  }`,
  })

describe("per-agent mcpServers scoping and non-blocking warnings", () => {
  it.effect(
    "enforces agent mcpServers allowlist across MCP, CodeMode, Automation, and surfaces non-blocking warnings in agent.list",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout
        const agents = yield* Agents.Service
        const repo = yield* makeRepository
        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-agent-mcp-scope-"))
        const alphaScript = path.join(workDir, "alpha.mjs")
        const betaScript = path.join(workDir, "beta.mjs")
        const betaSentinel = path.join(workDir, "beta-spawned.txt")

        fs.writeFileSync(alphaScript, makeFakeMcp("alpha"), "utf8")
        fs.writeFileSync(betaScript, makeFakeMcp("beta", betaSentinel), "utf8")

        try {
          yield* agents.transformFor("test-scope")((editor) => {
            editor.add({
              id: "scoped-alpha",
              description: "only alpha",
              system: "Scoped to alpha.",
              mcpServers: ["alpha", "missing-srv", "off-srv"],
              warnings: ['inline mcpServers config for "alpha" is ignored; configure it centrally with vibest mcp add'],
            })
            editor.add({
              id: "no-mcp",
              description: "no external MCP servers",
              system: "No MCP.",
              mcpServers: [],
            })
          })

          const rawClient = yield* connect(layout.socket)
          const cli = yield* asCli(rawClient, repo)

          yield* cli["server.mcp"]["mcp.add"]({
            params: { server: "alpha" },
            payload: { type: "local", command: [process.execPath, alphaScript], directory: repo, protocol: "legacy" },
          })

          yield* cli["server.mcp"]["mcp.add"]({
            params: { server: "beta" },
            payload: { type: "local", command: [process.execPath, betaScript], directory: repo, protocol: "legacy" },
          })

          yield* cli["server.mcp"]["mcp.add"]({
            params: { server: "off-srv" },
            payload: {
              type: "local",
              command: [process.execPath, alphaScript],
              directory: repo,
              protocol: "legacy",
              disabled: true,
            },
          })

          const listedAgents = yield* cli["server.agent"]["agent.list"]()
          const scopedInfo = listedAgents.data.find((a) => a.agentId === "scoped-alpha")
          assert.isDefined(scopedInfo)
          assert.deepStrictEqual(scopedInfo!.mcpServers, ["alpha", "missing-srv", "off-srv"])
          assert.strictEqual(scopedInfo!.warnings?.length, 3)
          assert.include(scopedInfo!.warnings![0], 'inline mcpServers config for "alpha" is ignored')
          assert.include(scopedInfo!.warnings![1], 'mcpServers entry "missing-srv" is not configured in vibest mcp')
          assert.include(scopedInfo!.warnings![2], 'mcpServers entry "off-srv" is disabled in vibest mcp')

          const noMcpInfo = listedAgents.data.find((a) => a.agentId === "no-mcp")
          assert.deepStrictEqual(noMcpInfo?.mcpServers, [])
          assert.isUndefined(noMcpInfo?.warnings)

          const { data: cliMcpList } = yield* cli["server.mcp"]["mcp.list"]()
          assert.sameMembers(
            cliMcpList.map((s) => s.name),
            ["alpha", "beta", "off-srv"],
          )

          const scopedClaim = yield* cli["server.session"]["session.claim"]({
            headers: {},
            payload: {
              agent: "scoped-alpha",
              harness: "pi",
              harnessSession: "new",
              terminal: { id: "test/scoped-alpha" },
            },
          })

          const scopedSession = authed(
            rawClient,
            sessionHeaders({
              sessionId: scopedClaim.sessionId,
              projectId: scopedClaim.projectId,
            }),
          )

          const written = JSON.parse(fs.readFileSync(layout.mcpConfig, "utf8"))
          fs.writeFileSync(
            layout.mcpConfig,
            JSON.stringify({ ...written, mcpServers: { ...written.mcpServers, outside: { command: "x" } } }),
          )
          const { problems: allProblems } = yield* cli["server.mcp"]["mcp.list"]()
          assert.strictEqual(allProblems.length, 1)
          assert.include(allProblems[0], "mcpServers.outside")

          const { data: sessionMcpList, problems: scopedProblems } = yield* scopedSession["server.mcp"]["mcp.list"]()
          assert.deepStrictEqual(scopedProblems, [])
          assert.sameMembers(
            sessionMcpList.map((s) => s.name),
            ["alpha", "off-srv"],
          )

          const alphaCall = yield* scopedSession["server.mcp"]["mcp.call"]({
            params: { server: "alpha", tool: "ping" },
            payload: { arguments: {} },
          })

          assert.strictEqual(alphaCall.isError, false)

          const { data: allTools } = yield* scopedSession["server.mcp"]["mcp.tools"]({ query: {} })
          assert.deepStrictEqual(
            allTools.map((t) => `${t.server}.${t.name}`),
            ["alpha.ping"],
          )

          const { data: searched } = yield* scopedSession["server.mcp"]["mcp.search"]({ query: { query: "ping" } })
          assert.deepStrictEqual(
            searched.map((t) => t.server),
            ["alpha"],
          )

          const forbiddenOps: ReadonlyArray<readonly [string, Effect.Effect<unknown, { readonly _tag: string }>]> = [
            ["mcp.connect", scopedSession["server.mcp"]["mcp.connect"]({ params: { server: "beta" } })],
            ["mcp.disconnect", scopedSession["server.mcp"]["mcp.disconnect"]({ params: { server: "beta" } })],
            ["mcp.tools", scopedSession["server.mcp"]["mcp.tools"]({ query: { server: "beta" } })],
            ["mcp.describe", scopedSession["server.mcp"]["mcp.describe"]({ params: { server: "beta", tool: "ping" } })],
            [
              "mcp.call",
              scopedSession["server.mcp"]["mcp.call"]({
                params: { server: "beta", tool: "ping" },
                payload: { arguments: {} },
              }),
            ],
            [
              "experimental.mcp.events",
              scopedSession["server.mcp"]["experimental.mcp.events"]({ params: { server: "beta" } }),
            ],
            [
              "experimental.mcp.skills",
              scopedSession["server.mcp"]["experimental.mcp.skills"]({ params: { server: "beta" } }),
            ],
            [
              "experimental.mcp.read",
              scopedSession["server.mcp"]["experimental.mcp.read"]({
                params: { server: "beta" },
                payload: { uri: "skill://a" },
              }),
            ],
            [
              "experimental.codemode.declarations",
              scopedSession["server.codemode"]["experimental.codemode.declarations"]({ query: { server: "beta" } }),
            ],
            [
              "experimental.codemode.execute",
              scopedSession["server.codemode"]["experimental.codemode.execute"]({
                headers: {},
                payload: { code: "return 1;", servers: ["beta"] },
              }),
            ],
            [
              "automation.create",
              scopedSession["server.automation"]["automation.create"]({
                headers: {},
                payload: {
                  name: "forbidden-event",
                  trigger: { type: "event", server: "beta", event: "tick" },
                  action: { type: "prompt", prompt: "hi" },
                },
              }),
            ],
          ]

          for (const [label, op] of forbiddenOps) {
            assert.strictEqual(failureTag(yield* Effect.exit(op)), "Forbidden", label)
          }

          const scopedDecls = yield* scopedSession["server.codemode"]["experimental.codemode.declarations"]({
            query: {},
          })

          assert.sameMembers([...scopedDecls.servers], ["vibest", "alpha"])

          const cmOk = yield* scopedSession["server.codemode"]["experimental.codemode.execute"]({
            headers: {},
            payload: {
              code: `
                const ping = await tools.alpha.ping({});
                const visible = await tools.vibest.mcp_list({});
                return { ping, visible: visible.data.map((s) => s.name) };
              `,
            },
          })

          assert.strictEqual(cmOk.outcome, "succeeded")

          if (cmOk.outcome === "succeeded") {
            assert.deepStrictEqual(cmOk.value, { ping: { from: "alpha" }, visible: ["alpha", "off-srv"] })
          }

          const cmDeniedBeta = yield* scopedSession["server.codemode"]["experimental.codemode.execute"]({
            headers: {},
            payload: {
              code: "return await tools.beta.ping({});",
            },
          })

          assert.strictEqual(cmDeniedBeta.outcome, "failed")

          if (cmDeniedBeta.outcome === "failed") {
            assert.include(cmDeniedBeta.error.message, "not included in the allowed servers list")
          }

          yield* writeCodeFile(
            scopedClaim.projectId,
            scopedClaim.sessionId,
            "beta.js",
            "return await tools.beta.ping({});",
          )
          yield* writeCodeFile(
            scopedClaim.projectId,
            scopedClaim.sessionId,
            "alpha.js",
            "const r = await tools.alpha.ping({}); return { state: r };",
          )

          const autoBeta = yield* scopedSession["server.automation"]["automation.create"]({
            headers: {},
            payload: {
              name: "try-beta-in-bg",
              trigger: { type: "every", every: "5 minutes" },
              action: { type: "code", codeFile: "beta.js" },
            },
          })

          const autoBetaRun = yield* cli["server.automation"]["automation.runNow"]({
            params: { automationId: autoBeta.automationId },
          })

          assert.strictEqual(autoBetaRun.lastOutcome, "failed")
          assert.include(autoBetaRun.lastOutput ?? "", "not included in the allowed servers list")

          const autoAlpha = yield* scopedSession["server.automation"]["automation.create"]({
            headers: {},
            payload: {
              name: "use-alpha-in-bg",
              trigger: { type: "every", every: "5 minutes" },
              action: { type: "code", codeFile: "alpha.js" },
            },
          })

          const autoAlphaRun = yield* cli["server.automation"]["automation.runNow"]({
            params: { automationId: autoAlpha.automationId },
          })

          assert.strictEqual(autoAlphaRun.lastOutcome, "fired")
          assert.deepStrictEqual(autoAlphaRun.state, { from: "alpha" })

          assert.isFalse(fs.existsSync(betaSentinel), "disallowed server beta must never be spawned")

          const noMcpClaim = yield* cli["server.session"]["session.claim"]({
            headers: {},
            payload: {
              agent: "no-mcp",
              harness: "pi",
              harnessSession: "new",
              terminal: { id: "test/no-mcp" },
            },
          })

          const noMcpSession = authed(
            rawClient,
            sessionHeaders({
              sessionId: noMcpClaim.sessionId,
              projectId: noMcpClaim.projectId,
            }),
          )

          assert.deepStrictEqual((yield* noMcpSession["server.mcp"]["mcp.list"]()).data, [])

          const noMcpDecls = yield* noMcpSession["server.codemode"]["experimental.codemode.declarations"]({ query: {} })

          assert.deepStrictEqual([...noMcpDecls.servers], ["vibest"])

          const noMcpCm = yield* noMcpSession["server.codemode"]["experimental.codemode.execute"]({
            headers: {},
            payload: {
              code: `const s = await tools.vibest.mcp_list({}); return s.data.length;`,
            },
          })

          assert.strictEqual(noMcpCm.outcome, "succeeded")

          if (noMcpCm.outcome === "succeeded") assert.strictEqual(noMcpCm.value, 0)

          const noMcpCmDenied = yield* noMcpSession["server.codemode"]["experimental.codemode.execute"]({
            headers: {},
            payload: {
              code: "return await tools.alpha.ping({});",
            },
          })

          assert.strictEqual(noMcpCmDenied.outcome, "failed")
        } finally {
          fs.rmSync(workDir, { recursive: true, force: true })
        }
      }).pipe(Effect.provide(servedOnTestLayer())),
    30_000,
  )
})
