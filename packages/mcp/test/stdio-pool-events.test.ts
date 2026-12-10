import fs from "node:fs"
import path from "node:path"

import type { Mcp as McpSchema } from "@vibest/schema/mcp"
import { Deferred, Effect, Exit, Fiber, FiberSet, Scope, Stream } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"

import { McpClient } from "../src/client.ts"
import { Mcp } from "../src/index.ts"
import { McpPool } from "../src/pool.ts"
import { testMcpEnv, withoutSecrets, withTempDirAsync } from "./support.ts"

const FAKE_STDIO_SERVER = `
import child_process from "node:child_process"
import readline from "node:readline"
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\\n")
let isModern = false
rl.on("line", (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: msg.params?.protocolVersion ?? "2025-03-26",
        capabilities: {
          tools: {},
          extensions: { "io.modelcontextprotocol/events": {} },
        },
        serverInfo: { name: "fake-stdio", version: "1.0.0", title: "Fake Stdio" },
        instructions: "Fake stdio server for testing.",
      },
    })
    return
  }
  if (msg.method === "server/discover") {
    isModern = true
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        supportedVersions: ["2026-07-28"],
        capabilities: {
          tools: {},
          extensions: { "io.modelcontextprotocol/events": {} },
        },
        serverInfo: { name: "fake-stdio", version: "1.0.0", title: "Fake Stdio" },
        instructions: "Fake stdio server for testing.",
      },
    })
    return
  }
  if (msg.method === "tools/list") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        ...(isModern ? { resultType: "complete", ttlMs: 60000, cacheScope: "public" } : {}),
        tools: [
          {
            name: "pid",
            description: "Return server process PID",
            inputSchema: { type: "object", properties: {} },
          },
          {
            name: "echo",
            description: "Echo input text",
            inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
          },
        ],
      },
    })
    return
  }
  if (msg.method === "tools/call") {
    if (msg.params?.name === "pid") {
      send({ jsonrpc: "2.0", id: msg.id, result: { ...(isModern ? { resultType: "complete" } : {}), content: [{ type: "text", text: String(process.pid) }] } })
      return
    }
    if (msg.params?.name === "grandchild") {
      const child = child_process.spawn("sleep", ["30"], { stdio: "ignore" })
      send({ jsonrpc: "2.0", id: msg.id, result: { ...(isModern ? { resultType: "complete" } : {}), content: [{ type: "text", text: String(child.pid) }] } })
      return
    }
    if (msg.params?.name === "echo") {
      send({ jsonrpc: "2.0", id: msg.id, result: { ...(isModern ? { resultType: "complete" } : {}), content: [{ type: "text", text: String(msg.params.arguments?.text ?? "") }] } })
      return
    }
  }
  if (msg.method === "events/list") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        events: [{ name: "issue.created", description: "Fires when an issue is created", delivery: ["push"] }],
      },
    })
    return
  }
  if (msg.method === "events/stream") {
    const subId = msg.id
    send({
      jsonrpc: "2.0",
      method: "notifications/events/active",
      params: { cursor: "cur-1", truncated: true, _meta: { "io.modelcontextprotocol/subscriptionId": subId } },
    })
    send({
      jsonrpc: "2.0",
      method: "notifications/events/event",
      params: {
        eventId: "e-1",
        name: "issue.created",
        timestamp: "2026-11-25T00:00:00Z",
        data: { id: 42 },
        cursor: "cur-2",
        _meta: { "io.modelcontextprotocol/subscriptionId": subId },
      },
    })
    send({
      jsonrpc: "2.0",
      method: "notifications/events/heartbeat",
      params: { cursor: "cur-2", _meta: { "io.modelcontextprotocol/subscriptionId": subId } },
    })
    setTimeout(() => {
      send({ jsonrpc: "2.0", id: msg.id, result: {} })
    }, 30)
  }
})
`

const isPidAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)

    return true
  } catch {
    return false
  }
}

describe("McpStdio, McpPool scale-to-zero, and SEP-3415 events", () => {
  it("streams SEP-3415 events/list and events/stream with truncated cursor detection", async () => {
    await withTempDirAsync("vibest-mcp-events-", async (dir) => {
      const script = path.join(dir, "server.mjs")
      fs.writeFileSync(script, FAKE_STDIO_SERVER, "utf8")

      const config: McpSchema.LocalServerConfig = {
        type: "local",
        command: [process.execPath, script],
        directory: dir,
        protocol: "legacy",
      }

      const result = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const client = yield* McpClient.connect({
              server: "fake-events",
              config,
              directory: dir,
              events: true,
            })

            const listed = yield* client.events!.list()
            const messages = yield* Stream.runCollect(client.events!.stream({ name: "issue.created", cursor: "cur-0" }))

            return { listed, messages }
          }),
        ).pipe(Effect.provide(withoutSecrets)),
      )

      expect(result.listed).toHaveLength(1)
      expect(result.listed[0]?.name).toBe("issue.created")
      expect(result.messages[0]).toEqual({ type: "active", cursor: "cur-1", truncated: true })
      expect(result.messages[1]).toMatchObject({
        type: "event",
        eventId: "e-1",
        name: "issue.created",
        data: { id: 42 },
        cursor: "cur-2",
      })
      expect(result.messages[2]).toEqual({ type: "heartbeat", cursor: "cur-2" })
    })
  })

  it("evicts idle pooled slots after idleTimeoutMs, pins active streams, and kills child process group", async () => {
    await withTempDirAsync("vibest-mcp-pool-", async (dir) => {
      const script = path.join(dir, "server.mjs")
      fs.writeFileSync(script, FAKE_STDIO_SERVER, "utf8")

      const config: McpSchema.LocalServerConfig = {
        type: "local",
        command: [process.execPath, script],
        directory: dir,
        protocol: "2026-07-28",
        pool: true,
        idleTimeoutMs: 120,
      }

      const outcome = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const scope = yield* Effect.scope
            const run = yield* FiberSet.makeRuntime<never, void, never>()
            const pool = yield* McpPool.make()
            const key = McpPool.key({ config, cwd: dir, mcpEvents: true })
            const readyA = yield* Deferred.make<void, Error>()
            const readyB = yield* Deferred.make<void, Error>()

            const makeHolder = (ready: Deferred.Deferred<void, Error>) =>
              pool.connection({
                name: "pooled-demo",
                config,
                directory: dir,
                mcpEvents: true,
                authProvider: Effect.succeed(undefined),
                select: Effect.succeed({ key, authProvider: Effect.succeed(undefined) }),
                scope,
                lock: (e) => e,
                callbacks: (e) => {
                  run(e)
                },
                fork: (e) => {
                  run(e)
                },
                events: {
                  connecting: Effect.void,
                  connected: Deferred.succeed(ready, undefined).pipe(Effect.asVoid),
                  failed: (failure) => Deferred.fail(ready, new Error(failure.error)).pipe(Effect.asVoid),
                  settled: Effect.void,
                  closed: () => Effect.void,
                  changed: () => Effect.void,
                },
              })

            const connA = makeHolder(readyA)
            const connB = makeHolder(readyB)
            yield* connA.start
            yield* connB.start
            yield* Deferred.await(readyA)
            yield* Deferred.await(readyB)

            const pidARes = yield* connA.client!.callTool({ name: "pid" })
            const pidBRes = yield* connB.client!.callTool({ name: "pid" })
            const pidA = pidARes.content[0]?.type === "text" ? Number(pidARes.content[0].text) : 0
            const pidB = pidBRes.content[0]?.type === "text" ? Number(pidBRes.content[0].text) : 0
            const grandchildRes = yield* connA.client!.callTool({ name: "grandchild" })
            const grandchild = grandchildRes.content[0]?.type === "text" ? Number(grandchildRes.content[0].text) : 0
            const slotsWhileShared = yield* pool.activeSlotCount

            const streamScope = yield* Scope.make()
            yield* connA.pinStream().pipe(Scope.provide(streamScope))
            yield* connA.stop
            yield* connB.stop

            yield* Effect.sleep("200 millis")
            const slotsWhilePinned = yield* pool.activeSlotCount
            const aliveWhilePinned = isPidAlive(pidA)

            yield* Scope.close(streamScope, Exit.void)
            yield* Effect.sleep("250 millis")
            const slotsAfterEviction = yield* pool.activeSlotCount

            for (let waited = 0; waited < 5_000 && (isPidAlive(pidA) || isPidAlive(grandchild)); waited += 50)
              yield* Effect.sleep("50 millis")
            const aliveAfterEviction = isPidAlive(pidA)
            const grandchildAfterEviction = isPidAlive(grandchild)

            return {
              grandchild,
              grandchildAfterEviction,
              pidA,
              pidB,
              slotsWhileShared,
              slotsWhilePinned,
              aliveWhilePinned,
              slotsAfterEviction,
              aliveAfterEviction,
            }
          }),
        ).pipe(Effect.provide(withoutSecrets)),
      )

      expect(outcome.pidA).toBeGreaterThan(0)
      expect(outcome.pidA).toBe(outcome.pidB)
      expect(outcome.slotsWhileShared).toBe(1)
      expect(outcome.slotsWhilePinned).toBe(1)
      expect(outcome.aliveWhilePinned).toBe(true)
      expect(outcome.slotsAfterEviction).toBe(0)
      expect(outcome.aliveAfterEviction).toBe(false)
      expect(outcome.grandchild).toBeGreaterThan(0)
      expect(outcome.grandchildAfterEviction).toBe(false)
    })
  })

  it("a slot abandoned while connecting does not evict the next slot opened for the same key", async () => {
    await withTempDirAsync("vibest-mcp-pool-retired-", async (dir) => {
      const script = path.join(dir, "server.mjs")
      fs.writeFileSync(script, FAKE_STDIO_SERVER, "utf8")

      const config: McpSchema.LocalServerConfig = {
        type: "local",
        command: [process.execPath, script],
        directory: dir,
        protocol: "2026-07-28",
        pool: true,
        idleTimeoutMs: 0,
      }

      const outcome = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const scope = yield* Effect.scope
            const run = yield* FiberSet.makeRuntime<never, void, never>()
            const pool = yield* McpPool.make()
            const key = McpPool.key({ config, cwd: dir, mcpEvents: true })

            const makeHolder = (ready: Deferred.Deferred<void, Error>) =>
              pool.connection({
                name: "pooled-retired",
                config,
                directory: dir,
                mcpEvents: true,
                authProvider: Effect.succeed(undefined),
                select: Effect.succeed({ key, authProvider: Effect.succeed(undefined) }),
                scope,
                lock: (e) => e,
                callbacks: (e) => {
                  run(e)
                },
                fork: (e) => {
                  run(e)
                },
                events: {
                  connecting: Effect.void,
                  connected: Deferred.succeed(ready, undefined).pipe(Effect.asVoid),
                  failed: (failure) => Deferred.fail(ready, new Error(failure.error)).pipe(Effect.asVoid),
                  settled: Effect.void,
                  closed: () => Effect.void,
                  changed: () => Effect.void,
                },
              })

            const pidOf = (conn: McpPool.PooledConnection) =>
              conn
                .client!.callTool({ name: "pid" })
                .pipe(Effect.map((res) => (res.content[0]?.type === "text" ? Number(res.content[0].text) : 0)))

            const connA = makeHolder(yield* Deferred.make<void, Error>())
            const startingA = yield* Effect.forkChild(connA.start)
            yield* Effect.sleep("2 millis")
            yield* Effect.forkChild(Fiber.interrupt(startingA))
            yield* Effect.yieldNow

            const readyB = yield* Deferred.make<void, Error>()
            const connB = makeHolder(readyB)
            yield* connB.start
            yield* Deferred.await(readyB)
            yield* Effect.sleep("100 millis")
            const slotsAfterB = yield* pool.activeSlotCount

            const readyC = yield* Deferred.make<void, Error>()
            const connC = makeHolder(readyC)
            yield* connC.start
            yield* Deferred.await(readyC)

            return { slotsAfterB, pidB: yield* pidOf(connB), pidC: yield* pidOf(connC) }
          }),
        ).pipe(Effect.provide(withoutSecrets)),
      )

      expect(outcome.slotsAfterB).toBe(1)
      expect(outcome.pidB).toBeGreaterThan(0)
      expect(outcome.pidC).toBe(outcome.pidB)
    })
  })

  it("respects pool:false with distinct private PIDs and evicts McpRuntime ephemeral calls after idleTimeoutMs", async () => {
    await withTempDirAsync("vibest-mcp-b3-", async (dir) => {
      const script = path.join(dir, "server.mjs")
      fs.writeFileSync(script, FAKE_STDIO_SERVER, "utf8")

      const unpooledConfig: McpSchema.LocalServerConfig = {
        type: "local",
        command: [process.execPath, script],
        directory: dir,
        protocol: "2026-07-28",
        pool: false,
      }

      const unpooled = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const scope = yield* Effect.scope
            const run = yield* FiberSet.makeRuntime<never, void, never>()
            const pool = yield* McpPool.make()
            const key = McpPool.key({ config: unpooledConfig, cwd: dir, mcpEvents: true })
            const readyA = yield* Deferred.make<void, Error>()
            const readyB = yield* Deferred.make<void, Error>()

            const makeConn = (ready: Deferred.Deferred<void, Error>) =>
              pool.connection({
                name: "unpooled-demo",
                config: unpooledConfig,
                directory: dir,
                mcpEvents: true,
                authProvider: Effect.succeed(undefined),
                select: Effect.succeed({ key, authProvider: Effect.succeed(undefined) }),
                scope,
                lock: (e) => e,
                callbacks: (e) => {
                  run(e)
                },
                fork: (e) => {
                  run(e)
                },
                events: {
                  connecting: Effect.void,
                  connected: Deferred.succeed(ready, undefined).pipe(Effect.asVoid),
                  failed: (failure) => Deferred.fail(ready, new Error(failure.error)).pipe(Effect.asVoid),
                  settled: Effect.void,
                  closed: () => Effect.void,
                  changed: () => Effect.void,
                },
              })

            const a = makeConn(readyA)
            const b = makeConn(readyB)
            yield* a.start
            yield* b.start
            yield* Deferred.await(readyA)
            yield* Deferred.await(readyB)

            const pidARes = yield* a.client!.callTool({ name: "pid" })
            const pidBRes = yield* b.client!.callTool({ name: "pid" })
            const slots = yield* pool.activeSlotCount
            yield* a.stop
            yield* b.stop

            return {
              pidA: pidARes.content[0]?.type === "text" ? Number(pidARes.content[0].text) : 0,
              pidB: pidBRes.content[0]?.type === "text" ? Number(pidBRes.content[0].text) : 0,
              slots,
            }
          }),
        ).pipe(Effect.provide(withoutSecrets)),
      )

      expect(unpooled.pidA).toBeGreaterThan(0)
      expect(unpooled.pidB).toBeGreaterThan(0)
      expect(unpooled.pidA).not.toBe(unpooled.pidB)
      expect(unpooled.slots).toBe(0)

      const vibestHome = path.join(dir, "vibest-home")

      const ephemeral = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const rt = yield* Mcp.make()

            yield* rt.add("idle-srv", {
              type: "local",
              command: [process.execPath, script],
              directory: dir,
              protocol: "2026-07-28",
              pool: true,
              idleTimeoutMs: 100,
            })

            const res = yield* rt.call({ server: "idle-srv", tool: "pid" })
            const pid = res.content[0]?.type === "text" ? Number(res.content[0].text) : 0
            yield* Effect.sleep("350 millis")

            return { pid, aliveAfterIdle: isPidAlive(pid) }
          }),
        ).pipe(Effect.provide(testMcpEnv(vibestHome))),
      )

      expect(ephemeral.pid).toBeGreaterThan(0)
      expect(ephemeral.aliveAfterIdle).toBe(false)
    })
  })

  it("never persists private/ttlMs:0 tools/list to disk and refreshes tools on HEADER_MISMATCH (-32020) without retrying -32602", async () => {
    await withTempDirAsync("vibest-mcp-b2b4-", async (dir) => {
      const script = path.join(dir, "priv-server.mjs")

      fs.writeFileSync(
        script,
        `
import readline from "node:readline"
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\\n")
let listCount = 0
let callCount = 0
let invalidParamCalls = 0
rl.on("line", (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  if (msg.method === "server/discover") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        supportedVersions: ["2026-07-28"],
        capabilities: { tools: {} },
        serverInfo: { name: "priv", version: "1.0.0" },
      },
    })
    return
  }
  if (msg.method === "tools/list") {
    listCount++
    const name = listCount === 1 ? "secret_tool" : "refreshed_tool"
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        resultType: "complete",
        cacheScope: "private",
        ttlMs: 0,
        tools: [{ name, description: "tool", inputSchema: { type: "object", properties: {} } }],
      },
    })
    return
  }
  if (msg.method === "tools/call") {
    if (msg.params?.name === "bad_params_tool") {
      invalidParamCalls++
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: "Invalid params -32602" } })
      return
    }
    if (msg.params?.name === "bad_params_count") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { resultType: "complete", content: [{ type: "text", text: String(invalidParamCalls) }] },
      })
      return
    }
    callCount++
    if (callCount === 1) {
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32020, message: "Header mismatch" } })
      return
    }
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { resultType: "complete", content: [{ type: "text", text: "ok-after-refresh" }] },
    })
  }
})
`,
        "utf8",
      )

      const vibestHome = path.join(dir, "vibest-home")

      const result = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const rt = yield* Mcp.make()

            yield* rt.add("priv-srv", {
              type: "local",
              command: [process.execPath, script],
              directory: dir,
              protocol: "2026-07-28",
            })

            yield* rt.connect("priv-srv")
            const cachePath = path.join(vibestHome, "cache", "mcp-metadata-cache.json")
            const diskContent = fs.existsSync(cachePath) ? fs.readFileSync(cachePath, "utf8") : ""
            const callRes = yield* rt.call({ server: "priv-srv", tool: "refreshed_tool" })

            const badExit = yield* rt.call({ server: "priv-srv", tool: "bad_params_tool" }).pipe(Effect.exit)

            const countRes = yield* rt.call({ server: "priv-srv", tool: "bad_params_count" })

            return {
              hasSecretOnDisk: diskContent.includes("secret_tool"),
              callText: callRes.content[0]?.type === "text" ? callRes.content[0].text : "",
              badFailed: Exit.isFailure(badExit),
              invalidParamCalls: countRes.content[0]?.type === "text" ? countRes.content[0].text : "",
            }
          }),
        ).pipe(Effect.provide(testMcpEnv(vibestHome))),
      )

      expect(result.hasSecretOnDisk).toBe(false)
      expect(result.callText).toBe("ok-after-refresh")
      expect(result.badFailed).toBe(true)
      expect(result.invalidParamCalls).toBe("1")
    })
  })

  it("Mcp.Service.eventStream keeps an unpooled ephemeral server open across events and pins a pooled server past idleTimeoutMs", async () => {
    await withTempDirAsync("vibest-mcp-evstream-", async (dir) => {
      const script = path.join(dir, "event-stream-server.mjs")

      fs.writeFileSync(
        script,
        `
import readline from "node:readline"
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\\n")
rl.on("line", (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: msg.params?.protocolVersion ?? "2025-03-26",
        capabilities: { tools: {}, extensions: { "io.modelcontextprotocol/events": {} } },
        serverInfo: { name: "ev-srv", version: "1.0.0" },
      },
    })
    return
  }
  if (msg.method === "server/discover") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        supportedVersions: ["2026-07-28"],
        capabilities: { tools: {}, extensions: { "io.modelcontextprotocol/events": {} } },
        serverInfo: { name: "ev-srv", version: "1.0.0" },
      },
    })
    return
  }
  if (msg.method === "tools/list") {
    send({ jsonrpc: "2.0", id: msg.id, result: { resultType: "complete", ttlMs: 60000, cacheScope: "public", tools: [] } })
    return
  }
  if (msg.method === "events/stream") {
    const subId = msg.id
    send({
      jsonrpc: "2.0",
      method: "notifications/events/active",
      params: { cursor: "c0", _meta: { "io.modelcontextprotocol/subscriptionId": subId } },
    })
    setTimeout(() => {
      send({
        jsonrpc: "2.0",
        method: "notifications/events/event",
        params: {
          eventId: "ev-1",
          name: "tick",
          timestamp: new Date().toISOString(),
          data: { n: 1 },
          cursor: "c1",
          _meta: { "io.modelcontextprotocol/subscriptionId": subId },
        },
      })
      setTimeout(() => {
        send({
          jsonrpc: "2.0",
          method: "notifications/events/event",
          params: {
            eventId: "ev-2",
            name: "tick",
            timestamp: new Date().toISOString(),
            data: { n: 2 },
            cursor: "c2",
            _meta: { "io.modelcontextprotocol/subscriptionId": subId },
          },
        })
        send({ jsonrpc: "2.0", id: subId, result: { resultType: "complete" } })
      }, 220)
    }, 80)
  }
})
`,
        "utf8",
      )

      const vibestHome = path.join(dir, "vibest-home")

      const result = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const rt = yield* Mcp.make()

            yield* rt.add("ephemeral-ev", {
              type: "local",
              command: [process.execPath, script],
              directory: dir,
              pool: false,
              protocol: "legacy",
            })

            const ephemeralEvents = yield* rt
              .eventStream({ server: "ephemeral-ev", name: "tick" })
              .pipe(Stream.runCollect)

            yield* rt.add("pooled-ev", {
              type: "local",
              command: [process.execPath, script],
              directory: dir,
              pool: true,
              idleTimeoutMs: 120,
              protocol: "2026-07-28",
            })

            const pooledEvents = yield* rt.eventStream({ server: "pooled-ev", name: "tick" }).pipe(Stream.runCollect)

            return {
              ephemeralTypes: Array.from(ephemeralEvents).map((m) => m.type),
              pooledTypes: Array.from(pooledEvents).map((m) => m.type),
            }
          }),
        ).pipe(Effect.provide(testMcpEnv(vibestHome))),
      )

      expect(result.ephemeralTypes).toEqual(["active", "event", "event"])
      expect(result.pooledTypes).toEqual(["active", "event", "event"])
    })
  })
  it("a pooled server that answers only the legacy handshake falls back to one private connection per holder", async () => {
    await withTempDirAsync("vibest-mcp-legacy-", async (dir) => {
      const script = path.join(dir, "server.mjs")
      fs.writeFileSync(
        script,
        FAKE_STDIO_SERVER.replace(
          'if (msg.method === "server/discover") {',
          'if (msg.method === "server/discover") {\n    send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } })\n    return\n  }\n  if (false) {',
        ).replace('protocolVersion: msg.params?.protocolVersion ?? "2025-03-26"', 'protocolVersion: "2025-03-26"'),
        "utf8",
      )

      const config: McpSchema.LocalServerConfig = {
        type: "local",
        command: [process.execPath, script],
        directory: dir,
        pool: true,
      }

      const outcome = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const scope = yield* Effect.scope
            const run = yield* FiberSet.makeRuntime<never, void, never>()
            const pool = yield* McpPool.make()
            const key = McpPool.key({ config, cwd: dir, mcpEvents: false })

            const holder = Effect.gen(function* () {
              const ready = yield* Deferred.make<void, Error>()

              const connection = pool.connection({
                name: "legacy-demo",
                config,
                directory: dir,
                mcpEvents: false,
                authProvider: Effect.succeed(undefined),
                select: Effect.succeed({ key, authProvider: Effect.succeed(undefined) }),
                scope,
                lock: (e) => e,
                callbacks: (e) => {
                  run(e)
                },
                fork: (e) => {
                  run(e)
                },
                events: {
                  connecting: Effect.void,
                  connected: Deferred.succeed(ready, undefined).pipe(Effect.asVoid),
                  failed: (failure) => Deferred.fail(ready, new Error(failure.error)).pipe(Effect.asVoid),
                  settled: Effect.void,
                  closed: () => Effect.void,
                  changed: () => Effect.void,
                },
              })

              yield* connection.start
              yield* Deferred.await(ready)
              const answer = yield* connection.client!.callTool({ name: "pid" })

              return answer.content[0]?.type === "text" ? Number(answer.content[0].text) : 0
            })

            const pidA = yield* holder
            const pidB = yield* holder

            return { pidA, pidB, slots: yield* pool.activeSlotCount }
          }),
        ).pipe(Effect.provide(withoutSecrets)),
      )

      expect(outcome.pidA).toBeGreaterThan(0)
      expect(outcome.pidB).toBeGreaterThan(0)
      expect(outcome.pidA).not.toBe(outcome.pidB)
      expect(outcome.slots).toBe(0)
    })
  })

  it("an event stream that hears nothing for 60 seconds fails naming the server", async () => {
    await withTempDirAsync("vibest-mcp-silent-", async (dir) => {
      const script = path.join(dir, "server.mjs")
      const opened = path.join(dir, "opened")
      fs.writeFileSync(
        script,
        FAKE_STDIO_SERVER.replace(
          'if (msg.method === "events/stream") {',
          `if (msg.method === "events/stream") {\n    fs.writeFileSync(${JSON.stringify(opened)}, "")\n    return\n  }\n  if (false) {`,
        ).replace(
          'import readline from "node:readline"',
          'import fs from "node:fs"\nimport readline from "node:readline"',
        ),
        "utf8",
      )

      const failure = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const rt = yield* Mcp.make()

            yield* rt.add("silent", {
              type: "local",
              command: [process.execPath, script],
              directory: dir,
              pool: false,
              protocol: "legacy",
            })

            const stream = yield* rt
              .eventStream({ server: "silent", name: "issue.created" })
              .pipe(Stream.runDrain, Effect.flip, Effect.forkScoped)

            yield* TestClock.withLive(
              Effect.promise(async () => {
                while (!fs.existsSync(opened)) await new Promise((resolve) => setTimeout(resolve, 20))
              }),
            )
            yield* TestClock.adjust("59 seconds")
            const early = stream.pollUnsafe()
            yield* TestClock.adjust("2 seconds")

            return { early, error: yield* Fiber.join(stream) }
          }),
        ).pipe(Effect.provide([testMcpEnv(path.join(dir, "vibest-home")), TestClock.layer()])),
      )

      expect(failure.early).toBeUndefined()
      expect(String(failure.error)).toContain("sent nothing on the event stream")
    })
  })
})
