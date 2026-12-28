import fs from "node:fs"
import path from "node:path"

import { Bus } from "@vibest/core/bus"
import type { Mcp as McpSchema } from "@vibest/schema/mcp"
import { Deferred, type Duration, Effect, Exit, Fiber, Layer, type Schema, Scope, Stream } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"

import { McpClient } from "../src/client.ts"
import { EventStreamRejectedError, EventStreamTerminatedError } from "../src/errors.ts"
import { Mcp } from "../src/index.ts"
import { McpPool } from "../src/pool.ts"
import {
  fakeProcesses,
  type McpReply,
  type McpRequest,
  mcpServer,
  served,
  testMcpEnv,
  withoutSecrets,
  withTempDirAsync,
} from "./support.ts"

const reply = (request: McpRequest, result: Schema.JsonObject) => ({ jsonrpc: "2.0", id: request.id, result })

const subscribed = (request: McpRequest) => ({ _meta: { "io.modelcontextprotocol/subscriptionId": request.id } })

const notify = (request: McpRequest, method: string, params: Schema.JsonObject) => ({
  jsonrpc: "2.0",
  method: `notifications/events/${method}`,
  params: { ...params, ...subscribed(request) },
})

const later = (delay: Duration.Input, messages: ReadonlyArray<object>) =>
  Stream.fromEffect(Effect.sleep(delay)).pipe(Stream.flatMap(() => Stream.fromIterable(messages)))

const cacheable = { resultType: "complete", ttlMs: 60000, cacheScope: "public" }

const legacy = {}

const capabilities = { tools: {}, extensions: { "io.modelcontextprotocol/events": {} } }

const standard = (options: { readonly legacyOnly?: boolean; readonly opened?: { now: boolean } } = {}) => {
  const modern = new Set<number>()
  const serverInfo = { name: "fake-stdio", version: "1.0.0", title: "Fake Stdio" }
  const instructions = "Fake stdio server for testing."

  return (request: McpRequest, pid: number): McpReply => {
    const complete = modern.has(pid) ? { resultType: "complete" } : {}
    const text = (value: string) => reply(request, { ...complete, content: [{ type: "text", text: value }] })

    switch (request.method) {
      case "initialize":
        return [
          reply(request, {
            protocolVersion: options.legacyOnly ? "2025-03-26" : (request.params?.protocolVersion ?? "2025-03-26"),
            capabilities,
            serverInfo,
            instructions,
          }),
        ]
      case "server/discover":
        if (options.legacyOnly)
          return [{ jsonrpc: "2.0", id: request.id, error: { code: -32601, message: "Method not found" } }]
        modern.add(pid)

        return [reply(request, { supportedVersions: ["2026-07-28"], capabilities, serverInfo, instructions })]
      case "tools/list":
        return [
          reply(request, {
            ...(modern.has(pid) ? cacheable : legacy),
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
          }),
        ]
      case "tools/call":
        if (request.params?.name === "pid") return [text(String(pid))]

        if (request.params?.name === "echo") return [text(request.params.arguments?.text ?? "")]

        return undefined
      case "events/list":
        return [
          reply(request, {
            events: [{ name: "issue.created", description: "Fires when an issue is created", delivery: ["push"] }],
          }),
        ]
      case "events/stream":
        if (options.opened) {
          options.opened.now = true

          return undefined
        }

        return Stream.concat(
          Stream.make(
            notify(request, "active", { cursor: "cur-1", truncated: true }),
            notify(request, "event", {
              eventId: "e-1",
              name: "issue.created",
              timestamp: "2026-11-25T00:00:00Z",
              data: { id: 42 },
              cursor: "cur-2",
            }),
            notify(request, "heartbeat", { cursor: "cur-2" }),
          ),
          later("30 millis", [reply(request, {})]),
        )
      default:
        return undefined
    }
  }
}

const privateServer = () => {
  const counts = new Map<number, { list: number; call: number; invalidParams: number }>()

  return (request: McpRequest, pid: number): McpReply => {
    const count = counts.get(pid) ?? { list: 0, call: 0, invalidParams: 0 }
    counts.set(pid, count)
    const text = (value: string) => reply(request, { resultType: "complete", content: [{ type: "text", text: value }] })
    const failure = (code: number, message: string) => [{ jsonrpc: "2.0", id: request.id, error: { code, message } }]

    switch (request.method) {
      case "server/discover":
        return [
          reply(request, {
            supportedVersions: ["2026-07-28"],
            capabilities: { tools: {} },
            serverInfo: { name: "priv", version: "1.0.0" },
          }),
        ]
      case "tools/list":
        count.list++

        return [
          reply(request, {
            resultType: "complete",
            cacheScope: "private",
            ttlMs: 0,
            tools: [
              {
                name: count.list === 1 ? "secret_tool" : "refreshed_tool",
                description: "tool",
                inputSchema: { type: "object", properties: {} },
              },
            ],
          }),
        ]
      case "tools/call":
        if (request.params?.name === "bad_params_tool") {
          count.invalidParams++

          return failure(-32602, "Invalid params -32602")
        }

        if (request.params?.name === "bad_params_count") return [text(String(count.invalidParams))]
        count.call++

        return count.call === 1 ? failure(-32020, "Header mismatch") : [text("ok-after-refresh")]
      default:
        return undefined
    }
  }
}

const tickingServer =
  () =>
  (request: McpRequest): McpReply => {
    const serverInfo = { name: "ev-srv", version: "1.0.0" }

    const tick = (n: number) =>
      notify(request, "event", {
        eventId: `ev-${n}`,
        name: "tick",
        timestamp: new Date().toISOString(),
        data: { n },
        cursor: `c${n}`,
      })

    switch (request.method) {
      case "initialize":
        return [
          reply(request, {
            protocolVersion: request.params?.protocolVersion ?? "2025-03-26",
            capabilities,
            serverInfo,
          }),
        ]
      case "server/discover":
        return [reply(request, { supportedVersions: ["2026-07-28"], capabilities, serverInfo })]
      case "tools/list":
        return [reply(request, { resultType: "complete", ttlMs: 60000, cacheScope: "public", tools: [] })]
      case "events/stream":
        return Stream.concat(
          Stream.make(notify(request, "active", { cursor: "c0" })),
          Stream.concat(
            later("80 millis", [tick(1)]),
            later("220 millis", [tick(2), reply(request, { resultType: "complete" })]),
          ),
        )
      default:
        return undefined
    }
  }

describe("McpStdio, McpPool scale-to-zero, and SEP-3415 events", () => {
  it("streams SEP-3415 events/list and events/stream with truncated cursor detection", async () => {
    await withTempDirAsync("vibest-mcp-events-", async (dir) => {
      const fake = served(standard())

      const config: McpSchema.LocalServerConfig = {
        type: "local",
        command: ["server"],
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
        ).pipe(Effect.provide(withoutSecrets(fake))),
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
      const fake = served(standard())

      const config: McpSchema.LocalServerConfig = {
        type: "local",
        command: ["server"],
        directory: dir,
        protocol: "2026-07-28",
        pool: true,
        idleTimeoutMs: 120,
      }

      const outcome = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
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
                select: Effect.succeed({ key, authProvider: Effect.succeed(undefined) }),
                lock: (e) => e,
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
            const slotsWhileShared = yield* pool.activeSlotCount

            const streamScope = yield* Scope.make()
            yield* connA.pinStream().pipe(Scope.provide(streamScope))
            yield* connA.stop
            yield* connB.stop

            yield* Effect.sleep("200 millis")
            const slotsWhilePinned = yield* pool.activeSlotCount
            const aliveWhilePinned = fake.alive(pidA)

            yield* Scope.close(streamScope, Exit.void)
            yield* Effect.sleep("250 millis")
            const slotsAfterEviction = yield* pool.activeSlotCount

            const aliveAfterEviction = fake.alive(pidA)

            return {
              pidA,
              pidB,
              slotsWhileShared,
              slotsWhilePinned,
              aliveWhilePinned,
              slotsAfterEviction,
              aliveAfterEviction,
            }
          }),
        ).pipe(Effect.provide(withoutSecrets(fake))),
      )

      expect(outcome.pidA).toBeGreaterThan(0)
      expect(outcome.pidA).toBe(outcome.pidB)
      expect(outcome.slotsWhileShared).toBe(1)
      expect(outcome.slotsWhilePinned).toBe(1)
      expect(outcome.aliveWhilePinned).toBe(true)
      expect(outcome.slotsAfterEviction).toBe(0)
      expect(outcome.aliveAfterEviction).toBe(false)
      expect(fake.calls.map((call) => call.detached)).toEqual([true])
      expect(fake.signalled).toEqual([
        [outcome.pidA, "SIGTERM"],
        [outcome.pidA, "SIGKILL"],
      ])
    })
  })

  it("a slot abandoned while connecting does not evict the next slot opened for the same key", async () => {
    await withTempDirAsync("vibest-mcp-pool-retired-", async (dir) => {
      const fake = served(standard())

      const config: McpSchema.LocalServerConfig = {
        type: "local",
        command: ["server"],
        directory: dir,
        protocol: "2026-07-28",
        pool: true,
        idleTimeoutMs: 0,
      }

      const outcome = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const pool = yield* McpPool.make()
            const key = McpPool.key({ config, cwd: dir, mcpEvents: true })

            const makeHolder = (ready: Deferred.Deferred<void, Error>) =>
              pool.connection({
                name: "pooled-retired",
                config,
                directory: dir,
                mcpEvents: true,
                select: Effect.succeed({ key, authProvider: Effect.succeed(undefined) }),
                lock: (e) => e,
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
        ).pipe(Effect.provide(withoutSecrets(fake))),
      )

      expect(outcome.slotsAfterB).toBe(1)
      expect(outcome.pidB).toBeGreaterThan(0)
      expect(outcome.pidC).toBe(outcome.pidB)
    })
  })

  it("respects pool:false with distinct private PIDs and evicts McpRuntime ephemeral calls after idleTimeoutMs", async () => {
    await withTempDirAsync("vibest-mcp-b3-", async (dir) => {
      const fake = served(standard())

      const unpooledConfig: McpSchema.LocalServerConfig = {
        type: "local",
        command: ["server"],
        directory: dir,
        protocol: "2026-07-28",
        pool: false,
      }

      const unpooled = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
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
                select: Effect.succeed({ key, authProvider: Effect.succeed(undefined) }),
                lock: (e) => e,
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
        ).pipe(Effect.provide(withoutSecrets(fake))),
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
              command: ["server"],
              directory: dir,
              protocol: "2026-07-28",
              pool: true,
              idleTimeoutMs: 100,
            })

            const res = yield* rt.call({ server: "idle-srv", tool: "pid" })
            const pid = res.content[0]?.type === "text" ? Number(res.content[0].text) : 0
            yield* Effect.sleep("350 millis")

            return { pid, aliveAfterIdle: fake.alive(pid) }
          }),
        ).pipe(Effect.provide(testMcpEnv(vibestHome, fake))),
      )

      expect(ephemeral.pid).toBeGreaterThan(0)
      expect(ephemeral.aliveAfterIdle).toBe(false)
    })
  })

  it("never persists private/ttlMs:0 tools/list to disk and refreshes tools on HEADER_MISMATCH (-32020) without retrying -32602", async () => {
    await withTempDirAsync("vibest-mcp-b2b4-", async (dir) => {
      const fake = served(privateServer())

      const vibestHome = path.join(dir, "vibest-home")

      const result = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const rt = yield* Mcp.make()

            yield* rt.add("priv-srv", {
              type: "local",
              command: ["server"],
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
        ).pipe(Effect.provide(testMcpEnv(vibestHome, fake))),
      )

      expect(result.hasSecretOnDisk).toBe(false)
      expect(result.callText).toBe("ok-after-refresh")
      expect(result.badFailed).toBe(true)
      expect(result.invalidParamCalls).toBe("1")
    })
  })

  it("Mcp.Service.eventStream keeps an unpooled ephemeral server open across events and pins a pooled server past idleTimeoutMs", async () => {
    await withTempDirAsync("vibest-mcp-evstream-", async (dir) => {
      const fake = served(tickingServer())

      const vibestHome = path.join(dir, "vibest-home")

      const result = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const rt = yield* Mcp.make()

            yield* rt.add("ephemeral-ev", {
              type: "local",
              command: ["server"],
              directory: dir,
              pool: false,
              protocol: "legacy",
            })

            const ephemeralEvents = yield* rt
              .eventStream({ server: "ephemeral-ev", name: "tick" })
              .pipe(Stream.runCollect)

            yield* rt.add("pooled-ev", {
              type: "local",
              command: ["server"],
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
        ).pipe(Effect.provide(testMcpEnv(vibestHome, fake))),
      )

      expect(result.ephemeralTypes).toEqual(["active", "event", "event"])
      expect(result.pooledTypes).toEqual(["active", "event", "event"])
    })
  })
  it("a pooled server that answers only the legacy handshake falls back to one private connection per holder", async () => {
    await withTempDirAsync("vibest-mcp-legacy-", async (dir) => {
      const fake = served(standard({ legacyOnly: true }))

      const config: McpSchema.LocalServerConfig = {
        type: "local",
        command: ["server"],
        directory: dir,
        pool: true,
      }

      const outcome = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const pool = yield* McpPool.make()
            const key = McpPool.key({ config, cwd: dir, mcpEvents: false })

            const holder = Effect.gen(function* () {
              const ready = yield* Deferred.make<void, Error>()

              const connection = pool.connection({
                name: "legacy-demo",
                config,
                directory: dir,
                mcpEvents: false,
                select: Effect.succeed({ key, authProvider: Effect.succeed(undefined) }),
                lock: (e) => e,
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
        ).pipe(Effect.provide(withoutSecrets(fake))),
      )

      expect(outcome.pidA).toBeGreaterThan(0)
      expect(outcome.pidB).toBeGreaterThan(0)
      expect(outcome.pidA).not.toBe(outcome.pidB)
      expect(outcome.slots).toBe(0)
    })
  })

  it("an event stream that hears nothing for 60 seconds fails naming the server", async () => {
    await withTempDirAsync("vibest-mcp-silent-", async (dir) => {
      const opened = { now: false }
      const fake = served(standard({ opened }))

      const failure = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const rt = yield* Mcp.make()

            yield* rt.add("silent", {
              type: "local",
              command: ["server"],
              directory: dir,
              pool: false,
              protocol: "legacy",
            })

            const stream = yield* rt
              .eventStream({ server: "silent", name: "issue.created" })
              .pipe(Stream.runDrain, Effect.flip, Effect.forkScoped)

            yield* TestClock.withLive(
              Effect.promise(async () => {
                while (!opened.now) await new Promise((resolve) => setTimeout(resolve, 20))
              }),
            )
            yield* TestClock.adjust("59 seconds")
            const early = stream.pollUnsafe()
            yield* TestClock.adjust("2 seconds")

            return { early, error: yield* Fiber.join(stream) }
          }),
        ).pipe(Effect.provide([testMcpEnv(path.join(dir, "vibest-home"), fake), TestClock.layer()])),
      )

      expect(failure.early).toBeUndefined()
      expect(String(failure.error)).toContain("sent nothing on the event stream")
    })
  })

  it("list waits for an in-flight connect attempt to settle before reporting server status", async () => {
    await withTempDirAsync("vibest-mcp-settle-", async (dir) => {
      const release = Deferred.makeUnsafe<void>()
      const started = Deferred.makeUnsafe<void>()

      const fake = served((request) => {
        if (request.method === "initialize") {
          return Stream.fromEffect(
            Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release))),
          ).pipe(
            Stream.map(() =>
              reply(request, {
                protocolVersion: request.params?.protocolVersion ?? "2025-03-26",
                capabilities: { tools: {} },
                serverInfo: { name: "slow", version: "1.0.0" },
              }),
            ),
          )
        }

        if (request.method === "tools/list") {
          return [reply(request, { tools: [{ name: "ping", inputSchema: { type: "object" } }] })]
        }

        return undefined
      })

      const result = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const rt = yield* Mcp.make()

            yield* rt.add("slow", {
              type: "local",
              command: ["server"],
              directory: dir,
              pool: false,
              protocol: "legacy",
            })

            const connecting = yield* Effect.forkChild(rt.connect("slow"))
            yield* Deferred.await(started)
            const listing = yield* Effect.forkChild(rt.list())
            yield* Effect.sleep("20 millis")
            const beforeSettle = listing.pollUnsafe()
            yield* Deferred.succeed(release, undefined)
            const listed = yield* Fiber.join(listing)
            yield* Fiber.join(connecting)

            return { beforeSettle, listed }
          }),
        ).pipe(Effect.provide(testMcpEnv(path.join(dir, "vibest-home"), fake))),
      )

      expect(result.beforeSettle).toBeUndefined()
      expect(result.listed).toHaveLength(1)
      expect(result.listed[0]?.status).toEqual({ type: "connected" })
      expect(result.listed[0]?.toolCount).toBe(1)
    })
  })

  it("refreshes cached tools and publishes ToolsChanged when notifications/tools/list_changed arrives", async () => {
    await withTempDirAsync("vibest-mcp-tools-changed-", async (dir) => {
      let version = 1
      const published: Array<string> = []

      const fake = served((request) => {
        if (request.method === "initialize") {
          return [
            reply(request, {
              protocolVersion: request.params?.protocolVersion ?? "2025-03-26",
              capabilities: { tools: { listChanged: true } },
              serverInfo: { name: "changing", version: "1.0.0" },
            }),
          ]
        }

        if (request.method === "tools/list") {
          return [reply(request, { tools: [{ name: `tool_v${version}`, inputSchema: { type: "object" } }] })]
        }

        if (request.method === "tools/call") {
          version = 2

          return [
            { jsonrpc: "2.0", method: "notifications/tools/list_changed" },
            reply(request, { content: [{ type: "text", text: "bumped" }] }),
          ]
        }

        return undefined
      })

      const refreshed = Deferred.makeUnsafe<void>()

      const recordingBus = Layer.succeed(
        Bus.Service,
        Bus.Service.of({
          subscribe: () => Effect.die("unused"),
          publish: (event) =>
            Effect.sync(() => {
              published.push(event.type)

              if (published.filter((type) => type === "mcp.tools.changed").length === 2)
                Deferred.doneUnsafe(refreshed, Effect.void)

              return undefined as never
            }),
          transaction: (effect) => effect,
          afterCommit: () => Effect.undefined,
          logPage: () => Effect.die("unused"),
          storedOf: () => Effect.die("unused"),
          sequenceOf: () => Effect.die("unused"),
          project: () => Effect.undefined,
          rebuild: Effect.void,
        }),
      )

      const result = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const rt = yield* Mcp.make()

            yield* rt.add("changing", {
              type: "local",
              command: ["server"],
              directory: dir,
              pool: false,
              protocol: "legacy",
            })

            yield* rt.connect("changing")
            const before = yield* rt.tools("changing")
            yield* rt.call({ server: "changing", tool: "tool_v1" })
            yield* Deferred.await(refreshed)
            const after = yield* rt.tools("changing")

            return { before: before.map((t) => t.name), after: after.map((t) => t.name) }
          }),
        ).pipe(Effect.provide(Layer.merge(testMcpEnv(path.join(dir, "vibest-home"), fake), recordingBus))),
      )

      expect(result.before).toEqual(["tool_v1"])
      expect(result.after).toEqual(["tool_v2"])
    })
  })

  it("surfaces EventStreamRejectedError and EventStreamTerminatedError on stream rejection and termination", async () => {
    await withTempDirAsync("vibest-mcp-everr-", async (dir) => {
      const fake = served((request) => {
        if (request.method === "initialize") {
          return [
            reply(request, {
              protocolVersion: request.params?.protocolVersion ?? "2025-03-26",
              capabilities,
              serverInfo: { name: "ev-err", version: "1.0.0" },
            }),
          ]
        }

        if (request.method === "events/stream") {
          if (request.params?.name === "reject") {
            return [{ jsonrpc: "2.0", id: request.id, error: { code: -32023, message: "unknown event" } }]
          }

          return [notify(request, "terminated", { error: { code: -32025, message: "gone" } })]
        }

        return undefined
      })

      const config: McpSchema.LocalServerConfig = {
        type: "local",
        command: ["server"],
        directory: dir,
        protocol: "legacy",
      }

      const result = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const client = yield* McpClient.connect({ server: "ev-err", config, directory: dir, events: true })
            const rejected = yield* Effect.flip(Stream.runDrain(client.events!.stream({ name: "reject" })))
            const terminated = yield* Effect.flip(Stream.runDrain(client.events!.stream({ name: "term" })))

            return { rejected, terminated }
          }),
        ).pipe(Effect.provide(withoutSecrets(fake))),
      )

      expect(result.rejected).toBeInstanceOf(EventStreamRejectedError)
      expect(result.terminated).toBeInstanceOf(EventStreamTerminatedError)
    })
  })

  it("teardown closes held servers in parallel and emits no Bus events", async () => {
    await withTempDirAsync("vibest-mcp-teardown-", async (dir) => {
      let closing = 0
      let closedInParallel = false
      const bothClosing = Deferred.makeUnsafe<void>()
      const published: Array<string> = []

      const baseAnswer = standard()

      const fake = fakeProcesses(() => ({
        serve: (stdin, pid) =>
          Stream.concat(
            mcpServer(baseAnswer)(stdin, pid),
            Stream.fromEffect(
              Effect.gen(function* () {
                closing++

                if (closing >= 2) {
                  yield* Deferred.succeed(bothClosing, undefined)
                } else {
                  yield* Deferred.await(bothClosing)
                  closedInParallel = true
                }
              }),
            ).pipe(Stream.flatMap(() => Stream.empty)),
          ),
      }))

      const recordingBus = Layer.succeed(
        Bus.Service,
        Bus.Service.of({
          subscribe: () => Effect.die("unused"),
          publish: (event) =>
            Effect.sync(() => {
              published.push(event.type)

              return undefined as never
            }),
          transaction: (effect) => effect,
          afterCommit: () => Effect.undefined,
          logPage: () => Effect.die("unused"),
          storedOf: () => Effect.die("unused"),
          sequenceOf: () => Effect.die("unused"),
          project: () => Effect.undefined,
          rebuild: Effect.void,
        }),
      )

      await Effect.runPromise(
        Effect.gen(function* () {
          const serviceScope = yield* Scope.make()
          const rt = yield* Mcp.make().pipe(Scope.provide(serviceScope))

          for (const name of ["first", "second"]) {
            yield* rt.add(name, {
              type: "local",
              command: ["server"],
              directory: dir,
              pool: false,
              protocol: "legacy",
            })
            yield* rt.connect(name)
          }

          published.length = 0
          yield* Scope.close(serviceScope, Exit.void)
        }).pipe(Effect.provide(Layer.merge(testMcpEnv(path.join(dir, "vibest-home"), fake), recordingBus))),
      )

      expect(closing).toBe(2)
      expect(closedInParallel).toBe(true)
      expect(published).toEqual([])
    })
  })
})
