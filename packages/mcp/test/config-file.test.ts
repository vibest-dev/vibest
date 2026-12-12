import fs from "node:fs"
import path from "node:path"

import { BunServices } from "@effect/platform-bun"
import { Mcp as McpSchema } from "@vibest/schema/mcp"
import { Effect, FileSystem, Path } from "effect"
import { describe, expect, it } from "vitest"

import { deleteServer, insertServer, readConfigFile } from "../src/helpers.ts"
import { withTempDirAsync } from "./support.ts"

const added: McpSchema.ServerConfig = { type: "remote", url: "https://example.com/mcp" }

const run = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>) =>
  effect.pipe(Effect.provide(BunServices.layer), Effect.runPromise)

describe("mcp.json", () => {
  it("a file in the previous shape loads with its directory and timeouts, and the next write keeps them in the new shape", async () => {
    await withTempDirAsync("vibest-mcp-config-", async (dir) => {
      const configPath = path.join(dir, "mcp.json")
      fs.writeFileSync(
        configPath,
        JSON.stringify({
          mcpServers: {
            old: {
              type: "local",
              command: ["srv"],
              cwd: "/work",
              timeout: { startup: 1000, catalog: 2000, execution: 3000 },
            },
          },
        }),
      )

      const written = await run(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem
          const existing = yield* readConfigFile(fileSystem, configPath)

          expect(existing.old).toEqual({
            type: "local",
            command: ["srv"],
            directory: "/work",
            timeout: { startupMs: 1000, catalogMs: 2000, executionMs: 3000 },
          })

          yield* insertServer(fileSystem, yield* Path.Path, configPath, "added", added)

          return yield* fileSystem.readFileString(configPath)
        }),
      )

      expect(JSON.parse(written).mcpServers).toEqual({
        old: {
          type: "local",
          command: ["srv"],
          directory: "/work",
          timeout: { startupMs: 1000, catalogMs: 2000, executionMs: 3000 },
        },
        added: { type: "remote", url: "https://example.com/mcp" },
      })
    })
  })

  it("adding a server leaves a file that does not parse untouched and names the file", async () => {
    await withTempDirAsync("vibest-mcp-config-", async (dir) => {
      const configPath = path.join(dir, "mcp.json")

      const original = `{
  "mcpServers": {
    "kept": { "type": "local", "command": ["stay"] } // note
  }
}
`

      fs.writeFileSync(configPath, original)

      const error = await run(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem

          return yield* insertServer(fileSystem, yield* Path.Path, configPath, "added", added).pipe(Effect.flip)
        }),
      )

      expect(error).toBeInstanceOf(McpSchema.ConfigError)
      expect(error.message.startsWith(`${configPath}: `)).toBe(true)
      expect(fs.readFileSync(configPath, "utf8")).toBe(original)
    })
  })

  it("adding a server keeps a valid server and an entry that does not decode, byte for byte", async () => {
    await withTempDirAsync("vibest-mcp-config-", async (dir) => {
      const configPath = path.join(dir, "mcp.json")
      const future = `{"type" : "later", "when":"soon"}`

      const original = `{
  "mcpServers": {
    "kept": { "type": "local", "command": ["stay"] },
    "future": ${future}
  }
}
`

      fs.writeFileSync(configPath, original)

      const written = await run(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem
          const existing = yield* readConfigFile(fileSystem, configPath)

          expect(existing.kept).toEqual({ type: "local", command: ["stay"] })
          expect(existing.future).toBeUndefined()

          yield* insertServer(fileSystem, yield* Path.Path, configPath, "added", added)

          return yield* fileSystem.readFileString(configPath)
        }),
      )

      expect(written).toContain(future)
      expect(JSON.parse(written).mcpServers).toMatchObject({
        kept: { type: "local", command: ["stay"] },
        future: { type: "later", when: "soon" },
        added: { type: "remote", url: "https://example.com/mcp" },
      })
    })
  })

  it("adding the first server creates mcp.json", async () => {
    await withTempDirAsync("vibest-mcp-config-", async (dir) => {
      const configPath = path.join(dir, "mcp.json")

      const written = await run(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem

          yield* insertServer(fileSystem, yield* Path.Path, configPath, "added", added)

          return yield* fileSystem.readFileString(configPath)
        }),
      )

      expect(JSON.parse(written).mcpServers).toEqual({
        added: { type: "remote", url: "https://example.com/mcp" },
      })
    })
  })

  it("removing a server keeps an entry that does not decode, and does not rewrite a file that does not parse", async () => {
    await withTempDirAsync("vibest-mcp-config-", async (dir) => {
      const configPath = path.join(dir, "mcp.json")
      const future = `{"type" : "later", "when":"soon"}`

      const original = `{
  "mcpServers": {
    "kept": { "type": "local", "command": ["stay"] },
    "future": ${future}
  }
}
`

      fs.writeFileSync(configPath, original)

      const written = await run(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem
          const pathService = yield* Path.Path
          const removed = yield* deleteServer(fileSystem, pathService, configPath, "kept")

          expect(removed).toBe(true)

          return yield* fileSystem.readFileString(configPath)
        }),
      )

      expect(written).toContain(future)
      expect(JSON.parse(written).mcpServers.kept).toBeUndefined()
      expect(JSON.parse(written).mcpServers.future).toEqual({ type: "later", when: "soon" })

      const broken = `{ "mcpServers": { "kept": true, } }`
      fs.writeFileSync(configPath, broken)

      const error = await run(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem

          return yield* deleteServer(fileSystem, yield* Path.Path, configPath, "kept").pipe(Effect.flip)
        }),
      )

      expect(error.message.startsWith(`${configPath}: `)).toBe(true)
      expect(fs.readFileSync(configPath, "utf8")).toBe(broken)
    })
  })
})
