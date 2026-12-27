import path from "node:path"

import type { Processes } from "@vibest/core/runtime/processes"
import { Deferred, Effect, Exit, Stream } from "effect"
import { describe, expect, it } from "vitest"

import { Mcp } from "../src/index.ts"
import { McpStdio } from "../src/stdio.ts"
import {
  fakeProcesses,
  type McpReply,
  type McpRequest,
  mcpServer,
  testMcpEnv,
  withoutSecrets,
  withTempDirAsync,
} from "./support.ts"

const HOST_PGID = 1

interface FakeGroupProcess {
  readonly pid: number
  readonly pgid: number
  readonly ignoresTerm: boolean
  alive: boolean
  readonly signals: Array<Processes.GroupSignal>
  readonly onExit?: () => void
}

const mcpReplies = (request: McpRequest): McpReply => {
  const serverInfo = { name: "fake-npx", version: "1.0.0" }

  switch (request.method) {
    case "initialize":
      return [
        {
          jsonrpc: "2.0",
          id: request.id,
          result: {
            protocolVersion: request.params?.protocolVersion ?? "2025-03-26",
            capabilities: { tools: {} },
            serverInfo,
          },
        },
      ]
    case "server/discover":
      return [
        {
          jsonrpc: "2.0",
          id: request.id,
          result: {
            supportedVersions: ["2026-07-28"],
            capabilities: { tools: {} },
            serverInfo,
          },
        },
      ]
    case "tools/list":
      return [
        {
          jsonrpc: "2.0",
          id: request.id,
          result: { resultType: "complete", ttlMs: 60000, cacheScope: "public", tools: [] },
        },
      ]
    default:
      return undefined
  }
}

const processGroupHost = (options?: { readonly parentIgnoresEof?: boolean; readonly childIgnoresTerm?: boolean }) => {
  let nextPid = 2000
  const groups: Array<{ readonly parent: FakeGroupProcess; readonly child: FakeGroupProcess }> = []
  const table = new Map<number, FakeGroupProcess>()
  const bystander: FakeGroupProcess = { pid: 9999, pgid: 9999, ignoresTerm: false, alive: true, signals: [] }
  table.set(bystander.pid, bystander)

  const onSignalGroup = (pgid: number, signal: Processes.GroupSignal) => {
    for (const proc of table.values()) {
      if (!proc.alive || proc.pgid !== pgid) continue
      proc.signals.push(signal)

      if (signal === "SIGKILL" || !proc.ignoresTerm) {
        proc.alive = false
        proc.onExit?.()
      }
    }
  }

  const fake = fakeProcesses(
    (call) => {
      const parentPid = nextPid++
      const childPid = nextPid++
      const pgid = call.detached ? parentPid : HOST_PGID
      const killed = Deferred.makeUnsafe<void>()

      const parent: FakeGroupProcess = {
        pid: parentPid,
        pgid,
        ignoresTerm: false,
        alive: true,
        signals: [],
        onExit: () => {
          Deferred.doneUnsafe(killed, Exit.void)
        },
      }

      const child: FakeGroupProcess = {
        pid: childPid,
        pgid,
        ignoresTerm: options?.childIgnoresTerm ?? false,
        alive: true,
        signals: [],
      }

      table.set(parentPid, parent)
      table.set(childPid, child)
      groups.push({ parent, child })

      return {
        pid: parentPid,
        serve: (stdin, pid) => {
          const replies = mcpServer(mcpReplies)(stdin, pid)

          const lifecycle = options?.parentIgnoresEof
            ? Stream.concat(replies, Stream.fromEffect(Deferred.await(killed)).pipe(Stream.flatMap(() => Stream.empty)))
            : replies

          return lifecycle.pipe(
            Stream.ensuring(
              Effect.sync(() => {
                parent.alive = false
              }),
            ),
          )
        },
      }
    },
    { onSignalGroup },
  )

  return { fake, groups, bystander }
}

describe("McpStdio verbatim launch and process-group cleanup", () => {
  it("starts npx with an exact version verbatim in its own process group and kills both parent and child on close", async () => {
    const host = processGroupHost({ childIgnoresTerm: true })
    const args = ["-y", "@acme/mcp-demo@1.2.3", "--port", "8080"]

    const snapshot = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const transport = yield* McpStdio.make({
            server: "npx-demo",
            command: "npx",
            args,
            cwd: "/",
            environment: {},
          })

          yield* Effect.promise(() => transport.start())
          const [group] = host.groups
          const aliveWhileOpen = { parent: group?.parent.alive, child: group?.child.alive }
          yield* Effect.promise(() => transport.close())

          return { group, aliveWhileOpen }
        }),
      ).pipe(Effect.provide(withoutSecrets(host.fake))),
    )

    expect(host.fake.calls).toHaveLength(1)
    expect(host.fake.calls[0]).toMatchObject({ command: "npx", args, detached: true })
    expect(snapshot.group).toBeDefined()
    expect(snapshot.group?.parent.pgid).toBe(snapshot.group?.parent.pid)
    expect(snapshot.group?.child.pgid).toBe(snapshot.group?.parent.pid)
    expect(snapshot.aliveWhileOpen).toEqual({ parent: true, child: true })
    expect(snapshot.group?.parent.alive).toBe(false)
    expect(snapshot.group?.child.alive).toBe(false)
    expect(snapshot.group?.child.signals).toEqual(["SIGTERM", "SIGKILL"])
    expect(host.bystander.alive).toBe(true)
    expect(host.bystander.signals).toEqual([])
    expect(host.fake.signalled).toEqual([
      [snapshot.group!.parent.pid, "SIGTERM"],
      [snapshot.group!.parent.pid, "SIGKILL"],
    ])
  })

  it("starts npm exec verbatim and terminates both parent and child when the MCP service shuts down", async () => {
    await withTempDirAsync("vibest-mcp-pgroup-", async (dir) => {
      const host = processGroupHost({ parentIgnoresEof: true, childIgnoresTerm: true })
      const args = ["exec", "--yes", "--package", "@acme/mcp-demo@1.2.3", "--", "mcp-demo"]
      const vibestHome = path.join(dir, "vibest-home")

      const snapshot = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const rt = yield* Mcp.make()

            yield* rt.add("npm-demo", {
              type: "local",
              command: ["npm", ...args],
              directory: dir,
              protocol: "2026-07-28",
            })

            yield* rt.connect("npm-demo")
            const [group] = host.groups

            return { group, aliveWhileConnected: { parent: group?.parent.alive, child: group?.child.alive } }
          }),
        ).pipe(Effect.provide(testMcpEnv(vibestHome, host.fake))),
      )

      expect(host.fake.calls).toHaveLength(1)
      expect(host.fake.calls[0]).toMatchObject({ command: "npm", args, detached: true })
      expect(snapshot.group).toBeDefined()
      expect(snapshot.group?.parent.pgid).toBe(snapshot.group?.parent.pid)
      expect(snapshot.group?.child.pgid).toBe(snapshot.group?.parent.pid)
      expect(snapshot.aliveWhileConnected).toEqual({ parent: true, child: true })
      expect(snapshot.group?.parent.alive).toBe(false)
      expect(snapshot.group?.child.alive).toBe(false)
      expect(snapshot.group?.parent.signals).toEqual(["SIGTERM"])
      expect(snapshot.group?.child.signals).toEqual(["SIGTERM", "SIGKILL"])
      expect(host.bystander.alive).toBe(true)
      expect(host.bystander.signals).toEqual([])
      expect(host.fake.signalled).toEqual([
        [snapshot.group!.parent.pid, "SIGTERM"],
        [snapshot.group!.parent.pid, "SIGKILL"],
      ])
    })
  })
})
