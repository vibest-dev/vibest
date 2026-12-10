import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { BunServices } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import type { Harness as HarnessPlugin } from "@vibest/plugin/effect"
import { Effect } from "effect"

import { listModels, MODELS_OUTPUT_LIMIT } from "../src/harness/models.ts"

const shell = (script: string): HarnessPlugin.HarnessDefinition => ({
  id: "fake",
  binary: "sh",
  ownHarnessSessionId: false,
  systemPromptInPrompt: false,
  interrupt: { keys: ["esc"] },
  delivery: "typed",
  ready: "runtime",
  promptArgs: [],
  launchArgs: () => [],
  models: {
    args: () => ["-c", script],
    answer: (lines) =>
      lines.length === 0 ? undefined : lines.map((model) => ({ model: model.slice(0, 40), name: "", default: false })),
  },
})

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)

    return true
  } catch {
    return false
  }
}

const list = (script: string) => listModels(shell(script), null).pipe(Effect.provide(BunServices.layer))

describe("listModels", () => {
  it.live(
    "returns the list when the command exits while a descendant still holds its output, and ends the descendant",
    () =>
      Effect.gen(function* () {
        const pidFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vibest-list-models-")), "pid")
        const started = Date.now()
        const models = yield* list(`sleep 300 & echo $! > "${pidFile}"; echo m1; echo m2`)

        assert.deepStrictEqual(
          models.map((m) => m.model),
          ["m1", "m2"],
        )
        assert.isBelow(Date.now() - started, 5000)
        const pid = Number(fs.readFileSync(pidFile, "utf8"))

        yield* Effect.promise(async () => {
          for (let i = 0; i < 100 && alive(pid); i++) await new Promise((resolve) => setTimeout(resolve, 20))
        })
        assert.isFalse(alive(pid))
      }),
  )

  for (const [name, script] of [
    ["a flood of lines", "yes model | head -c 200000000"],
    ["one huge line", "head -c 200000000 /dev/zero | tr '\\0' a"],
  ] as const)
    it.live(`refuses ${name} past the output bound, fast and in bounded memory`, () =>
      Effect.gen(function* () {
        const before = process.memoryUsage().rss
        const started = Date.now()
        const refused = yield* Effect.flip(list(script))

        assert.strictEqual(
          refused.message,
          `sh printed more than ${MODELS_OUTPUT_LIMIT} bytes while listing its models`,
        )
        assert.isBelow(Date.now() - started, 5000)
        assert.isBelow(process.memoryUsage().rss - before, 100 * 1024 * 1024)
      }),
    )
})
