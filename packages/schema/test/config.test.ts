import { assert, describe, it } from "@effect/vitest"
import { Schema } from "effect"

import { Config } from "../src/config.ts"

const commented = `// mine
{
  "url": "https://a//b/*c*/",
  "defaultVibestRuntime": "rex",
  /* agent */ "defaultVibestHarness": "pi",
  "defaultVibestAgent": "general",
}
`

describe("Config", () => {
  it("reads comments and trailing commas, and keeps a key vibest no longer knows while naming it", () => {
    const raw = Config.parse(commented)
    const found = Config.diagnose(raw)

    assert.deepStrictEqual(Schema.decodeUnknownSync(Config.Info)(raw), {
      defaultVibestRuntime: "rex",
      defaultVibestHarness: "pi",
      defaultVibestAgent: "general",
    })
    assert.strictEqual(found.defaultVibestRuntime, "rex")
    assert.strictEqual(found.defaultVibestAgent, "general")
    assert.strictEqual(found.defaultVibestHarness, "pi")
    assert.deepStrictEqual(found.problems, ['vibest.json key "url" is unknown and ignored'])
  })

  it("keeps a valid section when another section is bad, and does not apply a broken codemode allowlist", () => {
    const found = Config.diagnose({
      plugins: ["./plugin.ts", { package: "vibest.idle-stop", options: { idleMinutes: 1 } }, 4],
      concurrency: [{ max: 2 }, { harness: "pi", max: 1 }],
      codemode: { vibest: "all" },
      providers: { local: { name: "Local" } },
      runtime: "herdr",
      logLevel: "debug",
    })

    assert.deepStrictEqual(found.plugins, ["./plugin.ts"])
    assert.strictEqual(found.pluginsInvalid, false)
    assert.deepStrictEqual(found.concurrency, [{ max: 2 }, { harness: "pi", max: 1 }])
    assert.strictEqual(found.concurrencyInvalid, false)
    assert.strictEqual(found.codemode, undefined)
    assert.ok(found.codemodeProblem?.includes("allowlist is not applied"))
    assert.strictEqual(found.providers?.local?.name, "Local")
    assert.ok(found.problems.some((problem) => problem.includes('rename that key to "plugin"')))
    assert.ok(found.problems.some((problem) => problem.includes("plugins[2]")))
    assert.ok(found.problems.some((problem) => problem.includes('key "runtime"')))
    assert.ok(found.problems.some((problem) => problem.includes('key "logLevel"')))
    assert.ok(found.problems.some((problem) => problem.startsWith("vibest.json codemode:")))
  })

  it("does not turn one bad section into an empty plugins list or a cleared concurrency limit", () => {
    const found = Config.diagnose({ plugins: { package: "./x" }, concurrency: { max: 4 }, defaultVibestHarness: "" })

    assert.strictEqual(found.pluginsInvalid, true)
    assert.deepStrictEqual(found.plugins, [])
    assert.strictEqual(found.concurrencyInvalid, true)
    assert.strictEqual(found.defaultVibestHarness, undefined)
    assert.ok(found.problems.some((problem) => problem.includes("last valid list is kept")))
    assert.ok(found.problems.some((problem) => problem.includes("last valid rules are kept")))
  })

  it("keeps the path to the bad field in a decode problem", () => {
    const found = Config.diagnose({ providers: { local: { name: 3 } } })

    assert.include(found.problems, 'vibest.json providers: Expected string at ["local"]["name"]')
  })

  it("rejects an unclosed comment", () => {
    assert.throws(() => Config.parse("{ /* never"), /unclosed comment/)
  })

  it("accepts a path, a builtin id and a removal, and rejects an npm package", () => {
    const found = Config.diagnose({
      plugins: [
        "./plugins/x.ts",
        "vibest.idle-stop",
        "-vibest.guard",
        "left-pad",
        { plugin: "../y", options: { n: 1 } },
      ],
    })

    assert.deepStrictEqual(found.plugins, [
      "./plugins/x.ts",
      "vibest.idle-stop",
      "-vibest.guard",
      { plugin: "../y", options: { n: 1 } },
    ])
    assert.ok(
      found.problems.some((problem) => problem.includes("left-pad") && problem.includes("npm plugins are not loaded")),
    )
  })

  it("keeps applied provider options and names unread OpenCode fields without their values", () => {
    const secret = "sekret-value"

    const raw = {
      plugins: ["./plugin.ts"],
      providers: {
        local: {
          name: "Local",
          header: "x",
          compatibility: { mediaInput: "assets" },
          settings: {
            timeout: 5,
            headerTimeout: false,
            chunkTimeout: 1,
            compaction: { type: "native" },
            cache: { ttl: "5m" },
            transport: "http",
            encoding: "gzip",
            tls: { cert: secret, key: secret },
            baseURL: "https://example.test",
            apiKey: secret,
          },
          models: {
            m: {
              type: "decision",
              modelID: "judge-1",
              family: "chat",
              name: "M",
              releaseDate: "2026-01",
              capabilities: { tools: true },
              variants: [{ id: "high" }],
              cost: { input: 1, output: 2 },
              limit: { context: 8 },
              package: "@opencode/ai/providers/openai-compatible/decisions",
              disabled: false,
              compatibility: { mediaInput: "state", reasoningField: "reasoning", madeUp: true },
              settings: { cache: { ttl: "5m" }, temperature: 0 },
            },
          },
        },
      },
    }

    const found = Config.diagnose(raw)
    const decoded = Schema.decodeUnknownSync(Config.Info)(raw)

    assert.deepStrictEqual(decoded.providers, found.providers)
    assert.strictEqual(found.providersProblem, undefined)
    assert.deepStrictEqual(found.plugins, ["./plugin.ts"])
    assert.deepStrictEqual(JSON.parse(JSON.stringify(found.providers?.local)), {
      name: "Local",
      settings: { baseURL: "https://example.test", apiKey: secret },
      models: {
        m: {
          type: "decision",
          modelID: "judge-1",
          package: "@opencode/ai/providers/openai-compatible/decisions",
          disabled: false,
          compatibility: { mediaInput: "state" },
          settings: { temperature: 0 },
        },
      },
    })

    const problems = found.problems.join("\n")

    assert.equal(problems.includes(secret), false)
    assert.equal(problems.includes("https://example.test"), false)
    assert.equal(problems.includes("assets"), false)

    for (const key of [
      "timeout",
      "headerTimeout",
      "chunkTimeout",
      "compaction",
      "cache",
      "transport",
      "encoding",
      "tls",
    ])
      assert.ok(problems.includes(`providers.local.settings key "${key}" is ignored`), key)

    for (const key of ["family", "name", "releaseDate", "capabilities", "variants", "cost", "limit"]) {
      assert.ok(problems.includes(`providers.local.models.m key "${key}" is ignored`), key)
      assert.equal(problems.includes(`providers.local.models.m key "${key}" is unknown`), false, key)
    }

    assert.ok(problems.includes('providers.local key "compatibility" is ignored'))
    assert.ok(problems.includes('providers.local key "header" is unknown and ignored'))
    assert.ok(problems.includes('providers.local.models.m.compatibility key "reasoningField" is ignored'))
    assert.ok(problems.includes('providers.local.models.m.compatibility key "madeUp" is unknown and ignored'))
    assert.ok(problems.includes('providers.local.models.m.settings key "cache" is ignored'))
  })

  it("reports an unknown field inside a provider and keeps the fields it knows", () => {
    const found = Config.diagnose({ providers: { test: { name: "Local", header: "x" } } })

    assert.strictEqual(found.providers?.test?.name, "Local")
    assert.strictEqual(found.providersProblem, undefined)
    assert.ok(found.problems.some((problem) => problem.includes('providers.test key "header"')))
  })

  it("reads worktree.setup by project id and names a key that is not one", () => {
    const project = "prj_0123456789abABCDEFGHIJKLMN"
    const found = Config.diagnose({ worktree: { setup: { [project]: " pnpm install ", shop: "make" } } })

    assert.strictEqual(found.worktree?.setup?.[project], "pnpm install")
    assert.deepStrictEqual(found.problems, [
      'vibest.json worktree.setup key "shop" is not a project id, as vibest project ls shows it',
    ])
    assert.isTrue(Config.diagnose({ worktree: { setup: { [project]: 4 } } }).worktreeInvalid)
  })

  it("reads worktree.directory and does not apply an empty or wrongly typed one", () => {
    assert.deepStrictEqual(Config.diagnose({ worktree: { directory: " /Volumes/SSD/wt " } }).worktree, {
      directory: "/Volumes/SSD/wt",
    })

    for (const worktree of [{ directory: "" }, { directory: 4 }, "/Volumes/SSD/wt"]) {
      const found = Config.diagnose({ worktree })

      assert.isTrue(found.worktreeInvalid)
      assert.strictEqual(found.worktree, undefined)
      assert.isTrue(found.problems.some((problem) => problem.startsWith("vibest.json worktree")))
    }
  })

  it("reads keepAwake and does not apply a value that is not true or false", () => {
    assert.strictEqual(Config.diagnose({}).keepAwake, undefined)
    assert.strictEqual(Config.diagnose({ keepAwake: false }).keepAwake, false)

    const found = Config.diagnose({ keepAwake: "yes" })

    assert.isTrue(found.keepAwakeInvalid)
    assert.deepStrictEqual(found.problems, ["vibest.json keepAwake: expected true or false; it is not applied"])
  })
})
