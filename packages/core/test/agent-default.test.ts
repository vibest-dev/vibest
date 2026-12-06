import { assert, describe, it } from "@effect/vitest"
import { memoryPluginHost } from "@vibest/testkit/bun"
import { harnessesLayer, runtimesLayer, subscriptionsLayer } from "@vibest/testkit/harnesses"
import { Effect } from "effect"

import { agentPlugin } from "../../plugin-builtins/src/agent.ts"
import { harnessDefaultPlugin } from "../../plugin-builtins/src/harness-default.ts"
import { Agents } from "../src/agent/registry.ts"
import { makePlugins } from "../src/plugin.ts"
import type { StartInput } from "../src/plugin/service.ts"

const event = (patch: Partial<StartInput> = {}): StartInput => ({
  project: "/r",
  agent: undefined,
  parentSessionId: undefined,
  prompt: "",
  harness: undefined,
  provider: undefined,
  model: undefined,
  machine: { id: "local" },
  runtime: undefined,
  parentRuntime: undefined,
  machines: [],
  harnesses: [
    { harness: "pi", available: true },
    { harness: "claude", available: true },
  ],
  ...patch,
})

const agentCandidate = { source: "builtin:vibest.agent", revision: "1", options: {}, plugin: agentPlugin }

const harnessCandidate = {
  source: "builtin:vibest.harness-default",
  revision: "1",
  options: {},
  plugin: harnessDefaultPlugin(),
}

const started = (input: StartInput, replaceCoordinator = false, agentLast = false) =>
  makePlugins(agentLast ? [harnessCandidate, agentCandidate] : [agentCandidate, harnessCandidate]).pipe(
    Effect.tap(() =>
      replaceCoordinator
        ? Effect.flatMap(Agents.Service, (agents) =>
            agents.transformFor("files")((editor) =>
              editor.add({
                id: "coordinator",
                description: "replaced",
                system: "replaced",
                harness: "pi",
              }),
            ),
          )
        : Effect.void,
    ),
    Effect.flatMap((plugins) => plugins.start(input)),
    Effect.provide(subscriptionsLayer),
    Effect.provide(harnessesLayer()),
    Effect.provide(runtimesLayer),
    Effect.provide(Agents.layer),
    Effect.provide(memoryPluginHost),
    Effect.scoped,
  )

describe("vibest.agent default", () => {
  it.effect("an entry with no agent named is coordinator, and a spawned session is general", () =>
    Effect.gen(function* () {
      const entry = yield* started(event())
      const spawned = yield* started(event({ parentSessionId: "ses_parent", prompt: "do the work" }))
      const named = yield* started(event({ agent: "general" }))

      assert.strictEqual(entry.agent, "coordinator")
      assert.strictEqual(entry.harness, "claude")
      assert.strictEqual(entry.decidedBy.agent, undefined)
      assert.strictEqual(entry.decidedBy.harness, "vibest.harness-default")
      assert.strictEqual(spawned.agent, "general")
      assert.strictEqual(named.agent, "general")
    }),
  )

  it.effect("a file that replaces the default agent chooses its harness whichever plugin runs first", () =>
    Effect.gen(function* () {
      for (const agentLast of [false, true]) {
        const decision = yield* started(event(), true, agentLast)

        assert.strictEqual(decision.agent, "coordinator")
        assert.strictEqual(decision.harness, "pi")
        assert.strictEqual(decision.decidedBy.harness, "agent:coordinator")
        assert.strictEqual(decision.decidedBy.agent, undefined)
      }
    }),
  )
})
