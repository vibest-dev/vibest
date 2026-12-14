import { assert, describe, it } from "@effect/vitest"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { Effect } from "effect"

import { services } from "../src/vibestd/platform.bun.ts"
import { fakeVibestd, readBody, replyJson } from "./fake-vibestd.ts"
import { runVibest as vibest } from "./run.ts"

const TIMEOUT = 30_000

describe("vibest mcp add positional command arguments", () => {
  it.effect(
    "accepts variadic command args after -- (including -y flags) and rejects conflicting or empty server specs",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const home = yield* tempDirectory("vibest-mcp-add-")
          const added: Array<{ server: string; payload: unknown }> = []

          yield* fakeVibestd(home, {}, async (req, res, url) => {
            const match = /^\/api\/mcp\/server\/([^/]+)$/.exec(url.pathname)

            if (req.method === "PUT" && match !== null) {
              const name = decodeURIComponent(match[1]!)
              const payload = JSON.parse((await readBody(req)) || "{}") as { command?: ReadonlyArray<string> }
              added.push({ server: name, payload })

              return replyJson(res, {
                name,
                type: "local",
                exposure: "skill",
                status: { type: "idle" },
                toolCount: 0,
                command: [...(payload.command ?? [])],
              })
            }

            return replyJson(res, { error: "NotFound" }, 404)
          })

          const env = { HOME: home, VIBEST_HOME: home }

          const ok = yield* vibest(home, env, [
            "mcp",
            "add",
            "filesystem",
            "--",
            "npx",
            "-y",
            "@modelcontextprotocol/server-filesystem",
            "/tmp/sample",
          ])

          assert.strictEqual(ok.code, 0, ok.stderr)
          assert.deepStrictEqual(added, [
            {
              server: "filesystem",
              payload: {
                type: "local",
                command: ["npx", "-y", "@modelcontextprotocol/server-filesystem", "/tmp/sample"],
              },
            },
          ])

          const both = yield* vibest(home, env, [
            "mcp",
            "add",
            "bad",
            "--url",
            "https://mcp.context7.com/mcp",
            "--",
            "npx",
            "-y",
            "@modelcontextprotocol/server-memory",
          ])

          assert.strictEqual(both.code, 2)
          assert.include(both.stderr, "--url cannot be used with [command...]")

          const neither = yield* vibest(home, env, ["mcp", "add", "empty"])
          assert.notStrictEqual(neither.code, 0)
          assert.include(neither.stderr, "Provide either --url or a local command")
        }),
      ).pipe(Effect.provide(services)),
    TIMEOUT,
  )

  it.effect(
    "exposes vibest automation subcommands and rejects the old vibest auto command name",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const home = yield* tempDirectory("vibest-automation-cli-")

          yield* fakeVibestd(home, { automation: true }, (req, res, url) => {
            if (req.method === "GET" && url.pathname === "/api/project/location")
              return replyJson(res, {
                projectId: "prj_11111111111111111111111111",
                directory: home,
                archivedAt: null,
                repositories: [],
              })

            if (req.method === "GET" && url.pathname === "/api/automation")
              return replyJson(res, { data: [], cursor: {} })

            return replyJson(res, { error: "NotFound" }, 404)
          })

          const env = { HOME: home, VIBEST_HOME: home }
          const listed = yield* vibest(home, env, ["automation", "ls"])
          assert.strictEqual(listed.code, 0, listed.stderr)
          assert.strictEqual(listed.stdout.trim(), '{"data":[],"cursor":{}}')

          const oldAuto = yield* vibest(home, env, ["auto", "ls"])
          assert.notStrictEqual(oldAuto.code, 0)
        }),
      ).pipe(Effect.provide(services)),
    TIMEOUT,
  )
})
