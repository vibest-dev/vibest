import { assert, describe, it } from "@effect/vitest"
import { agentsLayer } from "@vibest/testkit/agents"
import { memoryPluginHost } from "@vibest/testkit/bun"
import { makePlugins } from "@vibest/testkit/session"
import { testIdentity } from "@vibest/testkit/unit-helpers"
import { Effect } from "effect"

import { harnessesLayer, runtimesLayer, subscriptionsLayer } from "../../core/fakes/harnesses.ts"
import { harnessDefaultPlugin } from "../../plugin-builtins/src/harness-default.ts"

const event = (harness: string | undefined, claude: boolean) => ({
  directory: "/r",
  agent: "general",
  parentSessionId: undefined,
  prompt: "",
  harness,
  provider: undefined,
  model: undefined,
  environmentId: testIdentity.id,
  runtime: undefined,
  parentRuntime: undefined,
  subscriptions: [],
  harnesses: [
    { harnessId: "pi", binary: "pi", status: { type: "available" as const }, listing: { type: "pending" as const } },
    {
      harnessId: "claude",
      binary: "claude",
      status: claude ? { type: "available" as const } : { type: "missing" as const, message: "not installed" },
      listing: { type: "pending" as const },
    },
  ],
})

const chosen = (harness: string | undefined, claude: boolean, saved?: string) =>
  makePlugins([
    {
      source: "builtin:vibest.harness-default",
      revision: "1",
      options: {},
      plugin: harnessDefaultPlugin(Effect.succeed(saved)),
    },
  ]).pipe(
    Effect.flatMap((plugins) => plugins.start(event(harness, claude))),
    Effect.map((decision) => decision.harness),
    Effect.provide(subscriptionsLayer),
    Effect.provide(harnessesLayer()),
    Effect.provide(runtimesLayer),
    Effect.provide(agentsLayer),
    Effect.provide(memoryPluginHost),
    Effect.provide(agentsLayer),
    Effect.scoped,
  )

describe("vibest.harness-default", () => {
  it.effect("chooses claude only when the harness is unset and claude is available", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* chosen(undefined, true), "claude")
      assert.strictEqual(yield* chosen("pi", true), "pi")
      assert.strictEqual(yield* chosen(undefined, false), undefined)
    }),
  )

  it.effect("a saved defaultHarness comes before claude, and only when it is available", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* chosen(undefined, true, "pi"), "pi")
      assert.strictEqual(yield* chosen(undefined, true, "missing"), "claude")
      assert.strictEqual(yield* chosen("claude", true, "pi"), "claude")
    }),
  )
})
