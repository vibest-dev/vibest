import fs from "node:fs"
import path from "node:path"

import { BunFileSystem, BunPath } from "@effect/platform-bun"
import { Spill } from "@vibest/core/spill"
import { ToolOutput } from "@vibest/core/tool-output"
import { Layout } from "@vibest/schema/layout"
import { Mcp } from "@vibest/schema/mcp"
import { SchemaType } from "@vibest/util/schema-type"
import { Effect, Layer, Schema } from "effect"
import { Digest } from "effect/crypto"
import { describe, expect, it } from "vitest"

import { McpMetadataCache } from "../src/metadata-cache.ts"
import { NpxResolver } from "../src/npx-resolver.ts"
import { noSecrets, withTempDirAsync } from "./support.ts"

const files = Layer.mergeAll(BunFileSystem.layer, BunPath.layer)

const decodeServerName = Schema.decodeUnknownSync(Mcp.ServerName)

describe("NpxResolver", () => {
  it("starts npm's cached copy only for an exact version; a tag, a range or no version stays with npx", async () => {
    await withTempDirAsync("vibest-mcp-unit-", async (root) => {
      const vibestHome = path.join(root, "vibest-home")
      const npmCache = path.join(root, "npm-cache")
      const pkgDir = path.join(npmCache, "_npx", "hash123", "node_modules", "@acme", "mcp-demo")
      fs.mkdirSync(path.join(pkgDir, "bin"), { recursive: true })
      const binFile = path.join(pkgDir, "bin", "cli.js")
      fs.writeFileSync(binFile, "#!/usr/bin/env node\nconsole.log('ok')\n", "utf8")
      fs.writeFileSync(
        path.join(pkgDir, "package.json"),
        JSON.stringify({ name: "@acme/mcp-demo", version: "1.2.3", bin: { "mcp-demo": "./bin/cli.js" } }),
        "utf8",
      )

      const first = await Effect.runPromise(
        NpxResolver.rewriteCommand({
          command: "npx",
          args: ["-y", "@acme/mcp-demo@1.2.3", "--port", "8080"],
          vibestHome,
          npmCacheDir: npmCache,
          populateOnMiss: false,
        }).pipe(Effect.provide(files)),
      )

      expect(first.resolved).toBe(true)
      expect(first.command).toBe("node")
      expect(first.args).toEqual([binFile, "--port", "8080"])
      expect(fs.existsSync(path.join(vibestHome, "cache", "npx-bin-cache.json"))).toBe(true)

      const npmExec = await Effect.runPromise(
        NpxResolver.resolve({
          command: "npm",
          args: ["exec", "--yes", "--package", "@acme/mcp-demo@1.2.3", "--", "mcp-demo", "--flag"],
          vibestHome,
          npmCacheDir: npmCache,
          populateOnMiss: false,
        }).pipe(Effect.provide(files)),
      )

      expect(npmExec).toEqual({ binPath: binFile, extraArgs: ["--flag"], isJs: true })

      const wrongVersion = await Effect.runPromise(
        NpxResolver.resolve({
          command: "npx",
          args: ["-y", "@acme/mcp-demo@2.0.0"],
          vibestHome,
          npmCacheDir: npmCache,
          populateOnMiss: false,
        }).pipe(Effect.provide(files)),
      )

      expect(wrongVersion).toBeUndefined()

      for (const spec of ["@acme/mcp-demo", "@acme/mcp-demo@latest", "@acme/mcp-demo@^1.2.0"]) {
        const args = ["-y", spec, "--port", "8080"]

        expect(
          await Effect.runPromise(
            NpxResolver.rewriteCommand({ command: "npx", args, vibestHome, npmCacheDir: npmCache }).pipe(
              Effect.provide(files),
            ),
          ),
        ).toEqual({ command: "npx", args, resolved: false })
      }
    })
  })
})

describe("McpMetadataCache", () => {
  it("never persists private, ttlMs:0, or unfixed-cwd local servers to disk, while persisting shared entries", async () => {
    await withTempDirAsync("vibest-mcp-unit-", async (vibestHome) => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* McpMetadataCache.make(vibestHome)
          const serverName = decodeServerName("demo")

          const sampleTool: Mcp.ToolInfo = {
            server: serverName,
            name: "ping",
            description: "Ping tool",
            signature: "{ msg: string; }",
            inputSchema: { type: "object", properties: { msg: { type: "string" } }, required: ["msg"] },
          }

          const unfixedLocal: Mcp.ServerConfig = { type: "local", command: ["node", "server.js"] }
          const unfixedFp = McpMetadataCache.computeFingerprint({ config: unfixedLocal, resolvedCwd: "/workspace/a" })

          yield* store.set("unfixed", unfixedLocal, {
            fingerprint: unfixedFp,
            cachedAt: Date.now(),
            tools: [sampleTool],
          })

          expect(yield* store.get("unfixed", unfixedFp)).toBeDefined()

          const remoteConfig: Mcp.ServerConfig = { type: "remote", url: "https://mcp.example.com" }
          const remoteFp = McpMetadataCache.computeFingerprint({ config: remoteConfig, credentialId: "cred-1" })

          yield* store.set("private-remote", remoteConfig, {
            fingerprint: remoteFp,
            cachedAt: Date.now(),
            cacheScope: "private",
            tools: [sampleTool],
          })

          yield* store.set("zero-ttl", remoteConfig, {
            fingerprint: remoteFp,
            cachedAt: Date.now(),
            ttlMs: 0,
            tools: [sampleTool],
          })

          yield* store.set("shared-remote", remoteConfig, {
            fingerprint: remoteFp,
            cachedAt: Date.now(),
            cacheScope: "shared",
            ttlMs: 60_000,
            tools: [sampleTool],
          })

          const freshStore = yield* McpMetadataCache.make(vibestHome)
          expect(yield* freshStore.get("unfixed", unfixedFp)).toBeUndefined()
          expect(yield* freshStore.get("private-remote", remoteFp)).toBeUndefined()
          expect(yield* freshStore.get("zero-ttl", remoteFp)).toBeUndefined()
          expect((yield* freshStore.get("shared-remote", remoteFp))?.tools).toHaveLength(1)

          const changedFp = McpMetadataCache.computeFingerprint({ config: remoteConfig, credentialId: "cred-2" })
          expect(changedFp).not.toBe(remoteFp)
          expect(yield* freshStore.get("shared-remote", changedFp)).toBeUndefined()

          yield* store.set("shared-remote", remoteConfig, {
            fingerprint: remoteFp,
            cachedAt: Date.now(),
            ttlMs: 0,
            tools: [{ ...sampleTool, name: "ephemeral_tool" }],
          })

          expect(yield* store.get("shared-remote", remoteFp)).toBeUndefined()
          const reloaded = yield* McpMetadataCache.make(vibestHome)
          expect(yield* reloaded.get("shared-remote", remoteFp)).toBeUndefined()
        }).pipe(Effect.provide(files)),
      )
    })
  })
})

describe("SchemaType unified schemaToType", () => {
  it("renders compact TypeScript signatures including $defs, enums, arrays, and optional properties", () => {
    const rendered = SchemaType.renderToolSignature({
      type: "object",
      $defs: {
        Filter: { type: "object", properties: { tag: { type: "string" } }, required: ["tag"] },
      },
      properties: {
        query: { type: "string" },
        limit: { type: "integer" },
        mode: { enum: ["fast", "deep"] },
        filters: { type: "array", items: { $ref: "#/$defs/Filter" } },
      },
      required: ["query"],
      additionalProperties: false,
    })

    expect(rendered).toBe(`{ query: string; limit?: number; mode?: "fast" | "deep"; filters?: { tag: string; }[]; }`)

    expect(SchemaType.schemaToType({ allOf: [{ type: "string" }, { type: "number" }] })).toBe("string & number")
    expect(SchemaType.toIdentifier("my-server.v2")).toBe("my_server_v2")
    expect(SchemaType.toIdentifier("default")).toBe("default_")
  })
})

describe("ToolOutput unified exit guard", () => {
  it("truncates oversized call results and resource reads into the project scratchpad with grapheme-safe UTF-8 boundaries", async () => {
    await withTempDirAsync("vibest-mcp-unit-", async (root) => {
      const hugeText = "A".repeat(4096)
      const scratchpadDir = path.join(root, "scratch", "prj_test", "scratchpad")

      const layoutLayer = Layer.effect(Layout, Layout.make(root, path.join(root, "scratch"))).pipe(Layer.provide(files))

      const toolOutputLayer = ToolOutput.layer.pipe(
        Layer.provideMerge(Spill.layer),
        Layer.provide(Layer.mergeAll(files, layoutLayer, noSecrets, Digest.layerWebCrypto)),
      )

      await Effect.runPromise(
        Effect.gen(function* () {
          const toolOutput = yield* ToolOutput.Service

          const guardedCall = yield* toolOutput.truncateCallResult({
            server: "linear",
            tool: "list_issues",
            result: { isError: false, content: [{ type: "text", text: hugeText }] },
            maxBytes: 1024,
            projectId: "prj_test",
          })

          expect(guardedCall.truncated).toBe(true)
          expect(path.dirname(guardedCall.outputFile!)).toBe(scratchpadDir)
          expect(fs.readFileSync(guardedCall.outputFile!, "utf8")).toBe(hugeText)
          const markerBlock = guardedCall.content.find((block) => block.type === "text" && block.text.includes("saved"))
          expect(markerBlock?.type).toBe("text")

          if (markerBlock?.type === "text") {
            expect(markerBlock.text).toContain(guardedCall.outputFile!)
          }

          const guardedResource = yield* toolOutput.truncateResourceResult({
            server: "linear",
            uri: "skill://pdf-processing/SKILL.md",
            result: {
              uri: "skill://pdf-processing/SKILL.md",
              contents: [{ uri: "skill://pdf-processing/SKILL.md", mimeType: "text/markdown", text: hugeText }],
            },
            maxBytes: 1024,
            projectId: "prj_test",
          })

          expect(guardedResource.truncated).toBe(true)
          expect(guardedResource.outputFile).toBeDefined()
          expect(fs.readFileSync(guardedResource.outputFile!, "utf8")).toBe(hugeText)
          const resMarker = guardedResource.contents.find((item) => item.text?.includes("saved"))
          expect(resMarker?.text).toContain(guardedResource.outputFile!)

          const automationOutput = `${"👋🏽".repeat(20_000)}\nend`

          const bounded = yield* toolOutput.boundText({
            text: automationOutput,
            label: "automation_x",
            projectId: "prj_test",
          })

          const savedTo = /full output saved to (\S+)\]$/.exec(bounded)?.[1]

          expect(savedTo).toBeDefined()
          expect(path.dirname(savedTo!)).toBe(scratchpadDir)
          expect(fs.readFileSync(savedTo!, "utf8")).toBe(automationOutput)
          expect(automationOutput.startsWith(bounded.slice(0, bounded.indexOf("\n\n[showing")))).toBe(true)
          expect(Buffer.byteLength(bounded.slice(0, bounded.indexOf("\n\n[showing")), "utf8")).toBeLessThanOrEqual(
            ToolOutput.MAX_BYTES,
          )
          expect(yield* toolOutput.boundText({ text: "short", label: "automation_x", projectId: "prj_test" })).toBe(
            "short",
          )
        }).pipe(Effect.provide(toolOutputLayer)),
      )
    })
  })

  it("saves binary media blocks to 0o600 files and cleans up spill_* files older than 7 days, in project scratchpads too", async () => {
    await withTempDirAsync("vibest-mcp-unit-", async (root) => {
      const toolOutputDir = path.join(root, "tool-output")
      const projectDir = path.join(root, "scratch", "prj_000000000000IdleProject000", "scratchpad")
      fs.mkdirSync(toolOutputDir, { recursive: true, mode: 0o700 })
      fs.mkdirSync(projectDir, { recursive: true, mode: 0o700 })
      const projectOld = path.join(projectDir, "spill_18000000000_old00000_expired.txt")
      fs.writeFileSync(projectOld, "old", "utf8")

      const oldFile = path.join(toolOutputDir, "spill_18000000000_old00000_expired.txt")
      const recentFile = path.join(toolOutputDir, "spill_18000000000_recent00_keep.txt")
      const otherFile = path.join(toolOutputDir, "spill_notes.md")
      fs.writeFileSync(oldFile, "old", "utf8")
      fs.writeFileSync(recentFile, "recent", "utf8")
      fs.writeFileSync(otherFile, "other", "utf8")

      const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
      const oneDayAgo = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000)
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
      fs.utimesSync(oldFile, eightDaysAgo, eightDaysAgo)
      fs.utimesSync(recentFile, oneDayAgo, oneDayAgo)
      fs.utimesSync(otherFile, thirtyDaysAgo, thirtyDaysAgo)
      fs.utimesSync(projectOld, eightDaysAgo, eightDaysAgo)

      const layoutLayer = Layer.effect(Layout, Layout.make(root, path.join(root, "scratch"))).pipe(Layer.provide(files))

      const toolOutputLayer = ToolOutput.layer.pipe(
        Layer.provideMerge(Spill.layer),
        Layer.provide(Layer.mergeAll(files, layoutLayer, noSecrets, Digest.layerWebCrypto)),
      )

      await Effect.runPromise(
        Effect.gen(function* () {
          const toolOutput = yield* ToolOutput.Service

          const rawBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

          const mediaResult = yield* toolOutput.truncateCallResult({
            server: "vision",
            tool: "screenshot",
            result: {
              isError: false,
              content: [{ type: "media", mimeType: "image/png", data: rawBytes.toString("base64") }],
            },
          })

          expect(mediaResult.outputFile).toBeDefined()
          yield* (yield* Spill.Service).cleanup(toolOutputDir)
          expect(fs.existsSync(oldFile)).toBe(false)
          expect(fs.existsSync(recentFile)).toBe(true)
          expect(fs.existsSync(otherFile)).toBe(true)

          for (let tries = 0; tries < 100 && fs.existsSync(projectOld); tries++) yield* Effect.sleep(20)
          expect(fs.existsSync(projectOld)).toBe(false)
          expect(mediaResult.outputFile!.endsWith(".png")).toBe(true)

          const longNamed = yield* toolOutput.truncateCallResult({
            server: "s".repeat(200),
            tool: "t".repeat(200),
            result: {
              isError: false,
              content: [{ type: "media", mimeType: "image/png", data: rawBytes.toString("base64") }],
            },
          })

          expect(longNamed.outputFile).toBeDefined()
          expect(Buffer.compare(fs.readFileSync(mediaResult.outputFile!), rawBytes)).toBe(0)

          if (process.platform !== "win32") {
            expect(fs.statSync(mediaResult.outputFile!).mode & 0o077).toBe(0)
          }

          expect(mediaResult.content[0]?.type).toBe("text")

          if (mediaResult.content[0]?.type === "text") {
            expect(mediaResult.content[0].text).toContain("Binary resource (image/png, 8 bytes) saved to")
          }

          const structuredResult = yield* toolOutput.truncateCallResult({
            server: "analytics",
            tool: "dump",
            result: {
              isError: false,
              content: [{ type: "text", text: "ok" }],
              structured: { huge: "x".repeat(100_000) },
            },
            maxBytes: 1024,
          })

          expect(structuredResult.truncated).toBe(true)
          expect(structuredResult.structured).toBeUndefined()
          expect(structuredResult.outputFile).toBeDefined()
          expect(fs.readFileSync(structuredResult.outputFile!, "utf8")).toContain("x".repeat(10_000))

          const blobResource = yield* toolOutput.truncateResourceResult({
            server: "vision",
            uri: "file:///image.png",
            result: {
              uri: "file:///image.png",
              contents: [{ uri: "file:///image.png", mimeType: "image/png", blob: rawBytes.toString("base64") }],
            },
          })

          expect(blobResource.truncated).toBe(false)
          expect(blobResource.outputFile).toBeDefined()
          expect(blobResource.outputFile!.endsWith(".png")).toBe(true)
          expect(Buffer.compare(fs.readFileSync(blobResource.outputFile!), rawBytes)).toBe(0)
          expect(blobResource.contents[0]?.blob).toBeUndefined()
          expect(blobResource.contents[0]?.text).toContain("Binary resource (image/png, 8 bytes) saved to")
        }).pipe(Effect.provide(toolOutputLayer)),
      )
    })
  })
})
