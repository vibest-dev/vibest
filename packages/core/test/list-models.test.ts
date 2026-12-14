import { assert, describe, it } from "@effect/vitest"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import type { Harness as HarnessPlugin } from "@vibest/plugin/builtin"
import { Effect, Stream } from "effect"

import { listModels, MODELS_OUTPUT_LIMIT } from "../src/harness/models.ts"

const lister: HarnessPlugin.HarnessDefinition = {
  id: "fake",
  binary: "lister",
  ownHarnessSessionId: false,
  systemPromptInPrompt: false,
  interrupt: { keys: ["esc"] },
  delivery: "typed",
  promptArgs: [],
  launchArgs: () => [],
  models: {
    args: () => ["models"],
    answer: (lines) =>
      lines.length === 0 ? undefined : lines.map((model) => ({ model: model.slice(0, 40), name: "", default: false })),
  },
}

const list = (stdout: FakeSpawner.Process["stdout"]) =>
  listModels(lister, null).pipe(Effect.provide(FakeSpawner.make(() => ({ stdout })).layer))

const endless = (text: string) => Stream.forever(Stream.make(new TextEncoder().encode(text.repeat(64 * 1024))))

describe("listModels", () => {
  it.effect("returns the lines the lister printed", () =>
    Effect.gen(function* () {
      const models = yield* list("m1\nm2\n")

      assert.deepStrictEqual(
        models.map((m) => m.model),
        ["m1", "m2"],
      )
    }),
  )

  for (const [name, text] of [
    ["a flood of lines", "model\n"],
    ["one huge line", "a"],
  ] as const)
    it.effect(`refuses ${name} past the output bound`, () =>
      Effect.gen(function* () {
        const refused = yield* Effect.flip(list(endless(text)))

        assert.strictEqual(
          refused.message,
          `lister printed more than ${MODELS_OUTPUT_LIMIT} bytes while listing its models`,
        )
      }),
    )
})
