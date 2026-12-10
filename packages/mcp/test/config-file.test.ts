import fs from "node:fs"
import path from "node:path"

import { BunServices } from "@effect/platform-bun"
import { Effect, FileSystem, Path } from "effect"
import { describe, expect, it } from "vitest"

import { readConfigFile, writeGlobalConfig } from "../src/helpers.ts"
import { withTempDirAsync } from "./support.ts"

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

      const written = await Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem
        const existing = yield* readConfigFile(fileSystem, configPath)

        expect(existing.old).toEqual({
          type: "local",
          command: ["srv"],
          directory: "/work",
          timeout: { startupMs: 1000, catalogMs: 2000, executionMs: 3000 },
        })

        yield* writeGlobalConfig(fileSystem, yield* Path.Path, configPath, {
          ...existing,
          added: { type: "remote", url: "https://example.com/mcp" },
        })

        return yield* fileSystem.readFileString(configPath)
      }).pipe(Effect.provide(BunServices.layer), Effect.runPromise)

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
})
