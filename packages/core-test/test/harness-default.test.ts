import { assert, describe, it } from "@effect/vitest"
import { harnessesLayer, runtimesLayer, subscriptionsLayer } from "@vibest/core/fakes/harnesses"
import { harnessDefaultPlugin } from "@vibest/plugin-builtins/harness-default"
import { Plugin } from "@vibest/plugin/builtin"
import { agentsLayer } from "@vibest/testkit/agents"
import { memoryPluginHost } from "@vibest/testkit/bun"
import { makePlugins } from "@vibest/testkit/session"
import { testIdentity } from "@vibest/testkit/unit-helpers"
import { Effect } from "effect"

import { candidate, host } from "./plugin-host.ts"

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
  it.effect("routers see selections before parent and global defaults, in hook order", () =>
    host((h) =>
      Effect.gen(function* () {
        const parent = { harness: "pi", provider: "first", model: "m1" }
        const root = event(undefined, true)
        const child = { ...root, parentSessionId: "ses_parent" }

        const router = Plugin.define({
          id: "router",
          effect: (ctx) =>
            ctx.session.hook("start.before", (e) =>
              Effect.sync(() => {
                if (e.prompt === "clear") e.model = undefined

                if (e.harness !== undefined || e.provider !== undefined || e.model !== undefined) return

                if (e.prompt === "switch") e.harness = "claude"

                if (e.prompt === "same") e.harness = "pi"

                if (e.prompt === "edit") e.provider = "second"
              }),
            ),
        })

        const later = Plugin.define({
          id: "later",
          effect: (ctx) =>
            ctx.session.hook("start.before", (e) =>
              Effect.sync(() => {
                if (e.provider === "second") e.model = "m2"
              }),
            ),
        })

        yield* h.activate([
          candidate("default", "1", harnessDefaultPlugin()),
          candidate("router", "1", router),
          candidate("later", "1", later),
        ])

        assert.deepInclude(yield* h.service.start(root), {
          harness: "claude",
          decisions: { harness: "vibest.harness-default" },
        })
        assert.deepInclude(yield* h.service.start({ ...root, prompt: "same" }), {
          harness: "pi",
          decisions: { harness: "router" },
        })
        assert.deepInclude(yield* h.service.start(child, parent), parent)
        assert.deepInclude(yield* h.service.start({ ...child, provider: "other" }, parent), {
          harness: "pi",
          provider: "other",
          model: undefined,
        })
        assert.deepInclude(yield* h.service.start({ ...child, model: "m3" }, parent), { ...parent, model: "m3" })
        assert.deepInclude(yield* h.service.start({ ...child, prompt: "clear", model: "m3" }, parent), {
          ...parent,
          model: undefined,
        })
        assert.deepInclude(yield* h.service.start({ ...child, prompt: "edit" }, parent), {
          harness: "pi",
          provider: "second",
          model: "m2",
          decisions: { provider: "router", model: "later" },
        })

        for (const [prompt, harness] of Object.entries({ switch: "claude", same: "pi" })) {
          assert.deepInclude(yield* h.service.start({ ...child, prompt }, parent), {
            harness,
            provider: undefined,
            model: undefined,
            decisions: { harness: "router" },
          })
        }
      }),
    ),
  )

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
