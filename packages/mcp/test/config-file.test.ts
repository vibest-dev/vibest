import fs from "node:fs"
import path from "node:path"

import { BunFileSystem, BunPath } from "@effect/platform-bun"
import { Mcp as McpSchema } from "@vibest/schema/mcp"
import { Effect, FileSystem, Layer, Path } from "effect"
import { describe, expect, it } from "vitest"

import { deleteServer, insertServer, readConfigFile } from "../src/helpers.ts"
import { withTempDirAsync } from "./support.ts"

const files = Layer.mergeAll(BunFileSystem.layer, BunPath.layer)

const added: McpSchema.ServerConfig = { type: "remote", url: "https://example.com/mcp" }

const migrated: McpSchema.ServerConfig = {
  type: "local",
  command: ["srv"],
  directory: "/work",
  timeout: { startupMs: 1000, catalogMs: 2000, executionMs: 3000 },
}

const run = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>) =>
  effect.pipe(Effect.provide(files), Effect.runPromise)

const read = (fileSystem: FileSystem.FileSystem, configPath: string) =>
  Effect.map(readConfigFile(fileSystem, configPath), (config) => config.servers)

describe("mcp.json", () => {
  it("loads a previous-shape entry in the new shape, and rewrites only that entry when it is the one written", async () => {
    await withTempDirAsync("vibest-mcp-config-", async (dir) => {
      const configPath = path.join(dir, "mcp.json")

      const old = {
        type: "local",
        command: ["srv"],
        cwd: "/work",
        timeout: { startup: 1000, catalog: 2000, execution: 3000 },
      }

      fs.writeFileSync(configPath, JSON.stringify({ mcpServers: { old } }))

      const afterAdd = await run(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem
          const existing = yield* read(fileSystem, configPath)

          expect(existing.old).toEqual(migrated)

          yield* insertServer(fileSystem, yield* Path.Path, configPath, "added", added)

          return JSON.parse(yield* fileSystem.readFileString(configPath))
        }),
      )

      expect(afterAdd).toEqual({ mcpServers: { old, added } })

      const afterReplace = await run(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem

          yield* insertServer(fileSystem, yield* Path.Path, configPath, "old", migrated)

          return JSON.parse(yield* fileSystem.readFileString(configPath))
        }),
      )

      expect(afterReplace).toEqual({ mcpServers: { old: migrated, added } })
    })
  })

  it("leaves a file that is not JSON, or whose mcpServers is not an object, unchanged", async () => {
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

      const listed = `{ "$schema": "https://example.com/mcp.schema.json", "mcpServers": [] }`
      fs.writeFileSync(configPath, listed)

      const refused = await run(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem

          return yield* insertServer(fileSystem, yield* Path.Path, configPath, "added", added).pipe(Effect.flip)
        }),
      )

      expect(refused.message).toContain("mcpServers must be a JSON object")
      expect(fs.readFileSync(configPath, "utf8")).toBe(listed)
    })
  })

  it("reads servers beside $schema, and an add keeps the schema and a note on another server", async () => {
    await withTempDirAsync("vibest-mcp-config-", async (dir) => {
      const configPath = path.join(dir, "mcp.json")
      const kept = { type: "local", command: ["stay"], note: "mine" }
      fs.writeFileSync(
        configPath,
        JSON.stringify({ $schema: "https://example.com/mcp.schema.json", mcpServers: { kept } }),
      )

      const written = await run(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem
          const existing = yield* read(fileSystem, configPath)

          expect(existing.kept).toEqual({ type: "local", command: ["stay"] })

          yield* insertServer(fileSystem, yield* Path.Path, configPath, "added", added)

          return JSON.parse(yield* fileSystem.readFileString(configPath))
        }),
      )

      expect(written).toEqual({
        $schema: "https://example.com/mcp.schema.json",
        mcpServers: { kept, added },
      })
    })
  })

  it("adds a server named 1 beside an entry that does not decode, and still reads both decodable servers", async () => {
    await withTempDirAsync("vibest-mcp-config-", async (dir) => {
      const configPath = path.join(dir, "mcp.json")
      const kept = { type: "local", command: ["stay"] }
      const future = { type: "later", when: "soon" }
      fs.writeFileSync(configPath, JSON.stringify({ mcpServers: { kept, future } }))

      const written = await run(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem

          yield* insertServer(fileSystem, yield* Path.Path, configPath, "1", added)

          const existing = yield* read(fileSystem, configPath)

          expect(existing.kept).toEqual(kept)
          expect(existing["1"]).toEqual(added)
          expect(existing.future).toBeUndefined()

          return JSON.parse(yield* fileSystem.readFileString(configPath))
        }),
      )

      expect(written.mcpServers.kept).toEqual(kept)
      expect(written.mcpServers.future).toEqual(future)
      expect(written.mcpServers["1"]).toEqual(added)
    })
  })

  it("names each entry it does not load and why, and tells a Claude-style entry what to change", async () => {
    await withTempDirAsync("vibest-mcp-config-", async (dir) => {
      const configPath = path.join(dir, "mcp.json")
      const claude = { command: "npx", args: ["-y", "server"], env: { KEY: "v" } }
      fs.writeFileSync(
        configPath,
        JSON.stringify({ mcpServers: { claude, kept: { type: "local", command: ["stay"] } } }),
      )

      const config = await run(
        Effect.gen(function* () {
          return yield* readConfigFile(yield* FileSystem.FileSystem, configPath)
        }),
      )

      expect(Object.keys(config.servers)).toEqual(["kept"])
      expect(config.problems).toEqual([
        `${configPath} mcpServers.claude is written for another tool: vibest takes { "type": "local", "command": ["<program>", ...<args>], "environment": { ... } }, so move args into command and rename env to environment; it is not loaded`,
      ])
    })
  })

  it("names a typed entry whose fields are wrong, and never echoes the text of a file that is not JSON", async () => {
    await withTempDirAsync("vibest-mcp-config-", async (dir) => {
      const configPath = path.join(dir, "mcp.json")

      const read = () =>
        run(
          Effect.gen(function* () {
            return yield* readConfigFile(yield* FileSystem.FileSystem, configPath)
          }),
        )

      const remote = { type: "remote", url: "https://example.com/mcp", headers: { Authorization: 3 } }
      fs.writeFileSync(
        configPath,
        JSON.stringify({ mcpServers: { remote, kept: { type: "local", command: ["stay"] } } }),
      )

      const typed = await read()

      expect(Object.keys(typed.servers)).toEqual(["kept"])
      expect(typed.problems).toEqual([
        `${configPath} mcpServers.remote is a remote server whose fields do not match { "type": "remote", "url": "<url>", "headers": { "<name>": "<text>" } }; it is not loaded`,
      ])

      fs.writeFileSync(
        configPath,
        '{ "mcpServers": { "x": { "type": "remote", "headers": { "A": sampleTokenOnly } } } }',
      )

      expect((await read()).problems).toEqual([`${configPath}: is not valid JSON`])
    })
  })

  it("treats {} and a file without mcpServers as an empty list", async () => {
    await withTempDirAsync("vibest-mcp-config-", async (dir) => {
      const configPath = path.join(dir, "mcp.json")
      fs.writeFileSync(configPath, "{}\n")

      const written = await run(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem
          const existing = yield* read(fileSystem, configPath)

          expect(existing).toEqual({})

          yield* insertServer(fileSystem, yield* Path.Path, configPath, "added", added)

          return JSON.parse(yield* fileSystem.readFileString(configPath))
        }),
      )

      expect(written).toEqual({ mcpServers: { added } })
    })
  })

  it("removing a server leaves every other entry as it was parsed", async () => {
    await withTempDirAsync("vibest-mcp-config-", async (dir) => {
      const configPath = path.join(dir, "mcp.json")
      const kept = { type: "local", command: ["stay"], note: "mine" }
      const future = { type: "later", when: "soon" }
      fs.writeFileSync(
        configPath,
        JSON.stringify({ $schema: "https://example.com/mcp.schema.json", mcpServers: { kept, future } }),
      )

      const written = await run(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem
          const removed = yield* deleteServer(fileSystem, yield* Path.Path, configPath, "kept")

          expect(removed).toBe(true)

          return JSON.parse(yield* fileSystem.readFileString(configPath))
        }),
      )

      expect(written).toEqual({
        $schema: "https://example.com/mcp.schema.json",
        mcpServers: { future },
      })
    })
  })
})
