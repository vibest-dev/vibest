import { assert, describe, it } from "@effect/vitest"
import { memoryPluginHost } from "@vibest/cli/fakes/plugin-host"
import { makePlugins } from "@vibest/cli/fakes/session"
import { Agents } from "@vibest/core/agent/registry"
import { harnessesLayer, runtimesLayer, subscriptionsLayer } from "@vibest/core/fakes/harnesses"
import { Defaults, type StartInput } from "@vibest/core/plugin"
import { Plugin } from "@vibest/plugin/builtin"
import { Effect } from "effect"

import { candidate, event, host } from "../plugins/plugin-host.ts"

const stored = { harness: "claude", provider: "P", model: "M" }
const child = { ...event, parentSessionId: "ses_parent" }

const router = Plugin.define({
  id: "router",
  effect: (ctx) => ctx.session.hook("start.before", (e) => Effect.sync(() => void (e.harness = "pi"))),
})

const launch = (d: { harness: unknown; provider: unknown; model: unknown }) => ({
  harness: d.harness,
  provider: d.provider,
  model: d.model,
})

describe("session start: harness, provider and model are one group", () => {
  it.effect("1. explicit flags are fixed: a hook's write to them is ignored", () =>
    host((h) =>
      Effect.gen(function* () {
        yield* h.activate([candidate("router", "1", router)])
        const decision = yield* h.service.start({ ...event, harness: "claude", provider: "P" })

        assert.deepStrictEqual(launch(decision), { harness: "claude", provider: "P", model: undefined })
        assert.deepStrictEqual(decision.decisions, { harness: "flag", provider: "flag" })

        const named = yield* h.service.start({ ...child, harness: "claude" }, { type: "new", parent: stored })

        assert.deepStrictEqual(launch(named), { harness: "claude", provider: undefined, model: undefined })
      }),
    ),
  )

  it.effect("2. the agent definition, else the parent's group, is the candidate hooks see; flags win over it", () =>
    host((h) =>
      Effect.gen(function* () {
        const seen: Array<unknown> = []

        const spy = Plugin.define({
          id: "spy",
          effect: (ctx) => ctx.session.hook("start.before", (e) => Effect.sync(() => void seen.push(launch(e)))),
        })

        yield* h.activate([candidate("spy", "1", spy)])

        const inherited = yield* h.service.start(child, { type: "new", parent: stored })
        assert.deepStrictEqual(seen, [stored])
        assert.deepStrictEqual(launch(inherited), stored)
        assert.deepStrictEqual(inherited.decisions, { harness: "parent", provider: "parent", model: "parent" })

        assert.deepStrictEqual(
          launch(yield* h.service.start({ ...child, provider: "Q" }, { type: "new", parent: stored })),
          {
            harness: "claude",
            provider: "Q",
            model: undefined,
          },
        )
      }),
    ),
  )

  it.effect("2. the agent definition comes before the parent's group, and is credited to the agent", () =>
    makePlugins([]).pipe(
      Effect.tap(() =>
        Effect.flatMap(Agents.Service, (agents) =>
          agents.transformFor("files")((editor) =>
            editor.add({ id: "astra", description: "d", system: "s", harness: "pi", provider: "first" }),
          ),
        ),
      ),
      Effect.flatMap((plugins) => plugins.start({ ...child, agent: "astra" }, { type: "new", parent: stored })),
      Effect.map((defined) => {
        assert.deepStrictEqual(launch(defined), { harness: "pi", provider: "first", model: undefined })
        assert.deepStrictEqual(defined.decisions, { harness: "agent:astra", provider: "agent:astra" })
      }),
      Effect.provide(subscriptionsLayer),
      Effect.provide(harnessesLayer()),
      Effect.provide(runtimesLayer),
      Effect.provide(Agents.layer),
      Effect.provide(memoryPluginHost),
      Effect.scoped,
    ),
  )

  it.effect("3. a hook that changes the harness clears provider and model unless it sets them itself", () =>
    host((h) =>
      Effect.gen(function* () {
        const pinned = Plugin.define({
          id: "pinned",
          effect: (ctx) =>
            ctx.session.hook("start.before", (e) =>
              Effect.sync(() => {
                if (e.prompt !== "pinned") return
                e.harness = "agy"
                e.model = "m9"
              }),
            ),
        })

        yield* h.activate([candidate("router", "1", router), candidate("pinned", "1", pinned)])

        const routed = yield* h.service.start(child, { type: "new", parent: stored })
        assert.deepStrictEqual(launch(routed), { harness: "pi", provider: undefined, model: undefined })
        assert.strictEqual(routed.decisions.harness, "plugin:router")

        assert.deepStrictEqual(
          launch(yield* h.service.start({ ...child, prompt: "pinned" }, { type: "new", parent: stored })),
          {
            harness: "agy",
            provider: undefined,
            model: "m9",
          },
        )

        assert.deepStrictEqual(
          launch(yield* h.service.start({ ...child, model: "m3" }, { type: "new", parent: stored })),
          {
            harness: "pi",
            provider: undefined,
            model: "m3",
          },
        )
      }),
    ),
  )

  it.effect("3. a hook that changes only the provider keeps the harness and clears the model", () =>
    host((h) =>
      Effect.gen(function* () {
        const second = Plugin.define({
          id: "second",
          effect: (ctx) => ctx.session.hook("start.before", (e) => Effect.sync(() => void (e.provider = "Q"))),
        })

        yield* h.activate([candidate("second", "1", second)])
        const decision = yield* h.service.start(child, { type: "new", parent: stored })

        assert.deepStrictEqual(launch(decision), { harness: "claude", provider: "Q", model: undefined })
        assert.deepStrictEqual(decision.decisions, {
          harness: "parent",
          provider: "plugin:second",
          model: "plugin:second",
        })
      }),
    ),
  )

  it.effect(
    "4. with no harness yet, only an entry root takes defaultVibestHarness; a child or a dispatched session never does",
    () =>
      Effect.gen(function* () {
        const started = (saved: string | undefined, input: StartInput = event) =>
          host((h) => h.service.start(input, { type: "new", entry: true })).pipe(
            Effect.provideService(
              Defaults,
              Effect.succeed({ defaultVibestHarness: saved, defaultVibestAgent: undefined }),
            ),
          )

        const plain = yield* started(undefined)
        assert.strictEqual(plain.harness, undefined)
        assert.deepStrictEqual(plain.decisions, {})
        const saved = yield* started("pi")
        assert.strictEqual(saved.harness, "pi")
        assert.deepStrictEqual(saved.decisions, { harness: "default" })
        assert.strictEqual((yield* started("pi", { ...event, harness: "agy" })).harness, "agy")

        const dispatched = yield* host((h) => h.service.start(event)).pipe(
          Effect.provideService(
            Defaults,
            Effect.succeed({ defaultVibestHarness: "pi", defaultVibestAgent: undefined }),
          ),
        )

        assert.strictEqual(dispatched.harness, undefined)
      }),
  )

  it.effect("a resume keeps the stored group and runs no hook", () =>
    host((h) =>
      Effect.gen(function* () {
        yield* h.activate([candidate("router", "1", router)])
        const resumed = yield* h.service.start(event, { type: "stored", stored })

        assert.deepStrictEqual(launch(resumed), stored)
        assert.deepStrictEqual(resumed.trace, [])
        assert.deepStrictEqual(resumed.decisions, { harness: "stored", provider: "stored", model: "stored" })
      }),
    ),
  )

  it.effect("a resume or handoff needs no agent definition; a new start of a missing agent is AgentNotFound", () =>
    host((h) =>
      Effect.gen(function* () {
        const gone = { ...event, agent: "deleted" }

        assert.deepStrictEqual(launch(yield* h.service.start(gone, { type: "stored", stored })), stored)
        assert.deepStrictEqual(launch(yield* h.service.start({ ...gone, harness: "pi" }, { type: "stored", stored })), {
          harness: "pi",
          provider: undefined,
          model: undefined,
        })
        assert.strictEqual((yield* Effect.flip(h.service.start(gone)))._tag, "AgentNotFound")
      }),
    ),
  )

  it.effect("a handoff's flags form the group: a new harness drops the stored provider and model", () =>
    host((h) =>
      Effect.gen(function* () {
        yield* h.activate([candidate("router", "1", router)])
        const moved = yield* h.service.start({ ...event, harness: "pi" }, { type: "stored", stored })

        assert.deepStrictEqual(launch(moved), { harness: "pi", provider: undefined, model: undefined })
        assert.deepStrictEqual(moved.decisions, { harness: "flag" })
        assert.deepStrictEqual(launch(yield* h.service.start({ ...event, model: "M2" }, { type: "stored", stored })), {
          ...stored,
          model: "M2",
        })
        assert.deepStrictEqual(
          launch(yield* h.service.start({ ...event, harness: "claude", provider: "Q" }, { type: "stored", stored })),
          { harness: "claude", provider: "Q", model: undefined },
        )
      }),
    ),
  )
})
