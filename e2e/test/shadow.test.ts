import { describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import type { Schema } from "effect"

import { claudeShadow, userPaths, userPrivateValues } from "../src/world/shadow.ts"

const fakeHome = async (files: Record<string, Schema.Json>) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "vbe-shadow-test-"))

  for (const [rel, value] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(home, rel)), { recursive: true })
    await fs.writeFile(path.join(home, rel), JSON.stringify(value))
  }

  return userPaths(home)
}

const read = async (file: string) => JSON.parse(await fs.readFile(file, "utf8")) as Schema.JsonObject

describe("shadows", () => {
  test("Claude settings env keeps no model, provider, base URL or key, so the fake base URL wins", async () => {
    const from = await fakeHome({
      ".claude/settings.json": {
        model: "user-model",
        env: {
          ANTHROPIC_BASE_URL: "https://real.example",
          ANTHROPIC_API_KEY: "k",
          ANTHROPIC_AUTH_TOKEN: "t",
          ANTHROPIC_MODEL: "m",
          CLAUDE_CODE_USE_BEDROCK: "1",
          AWS_REGION: "r",
          SOME_SERVICE_TOKEN: "t",
          OTHER_BASE_URL: "https://other.example",
          HTTPS_PROXY: "http://proxy.example",
          FOO: "bar",
        },
      },
    })

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vbe-shadow-out-"))
    await claudeShadow(dir, "user", from)
    const settings = await read(path.join(dir, "settings.json"))
    expect(settings.model).toBeUndefined()
    expect(Object.keys(settings.env as object).sort()).toEqual(["FOO", "HTTPS_PROXY", "NO_PROXY", "no_proxy"])
    const env = { ANTHROPIC_BASE_URL: "http://127.0.0.1:1", ...(settings.env as Record<string, string>) }
    expect(env.ANTHROPIC_BASE_URL).toBe("http://127.0.0.1:1")
  })

  test("the user's model, provider and account values are known for redaction", async () => {
    const from = await fakeHome({
      ".claude/settings.json": { model: "claude-pick" },
      ".pi/agent/settings.json": { defaultProvider: "pi-provider", defaultModel: "pi-model" },
    })

    expect((await userPrivateValues(from)).sort()).toEqual(["claude-pick", "pi-model", "pi-provider"].sort())
  })
})
