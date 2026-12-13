import { assert, describe, it } from "@effect/vitest"
import { memoryPluginHost } from "@vibest/testkit/bun"
import { makePlugins } from "@vibest/testkit/session"
import { testIdentity } from "@vibest/testkit/unit-helpers"
import { Effect } from "effect"

import { harnessesLayer, runtimesLayer, subscriptionsLayer } from "../../core/fakes/harnesses.ts"
import { Agents } from "../../core/src/agent/registry.ts"
import { agentPlugin } from "../../plugin-builtins/src/agent.ts"
import { harnessDefaultPlugin } from "../../plugin-builtins/src/harness-default.ts"

const facts = (patch: { readonly agent?: string; readonly parentSessionId?: string } = {}) => ({
  directory: "/r",
  parentSessionId: patch.parentSessionId,
  prompt: "",
  files: [],
  agent: patch.agent,
})

const agentCandidate = { source: "builtin:vibest.agent", revision: "1", options: {}, plugin: agentPlugin }

const harnessCandidate = {
  source: "builtin:vibest.harness-default",
  revision: "1",
  options: {},
  plugin: harnessDefaultPlugin(),
}

const started = (
  input: ReturnType<typeof facts>,
  options: {
    readonly replaceCoordinator?: boolean
    readonly agentLast?: boolean
    readonly withoutAgent?: boolean
  } = {},
) =>
  makePlugins(
    options.withoutAgent === true
      ? [harnessCandidate]
      : options.agentLast === true
        ? [harnessCandidate, agentCandidate]
        : [agentCandidate, harnessCandidate],
  ).pipe(
    Effect.tap(() =>
      options.replaceCoordinator === true
        ? Effect.flatMap(Agents.Service, (agents) =>
            agents.transformFor("files")((editor) =>
              editor.add({ id: "coordinator", description: "replaced", system: "replaced", harness: "pi" }),
            ),
          )
        : Effect.void,
    ),
    Effect.flatMap((plugins) =>
      Effect.gen(function* () {
        const agent = input.agent ?? (yield* plugins.agent(input))

        const decision = yield* plugins.start({
          ...input,
          agent,
          harness: undefined,
          provider: undefined,
          model: undefined,
          environmentId: testIdentity.id,
          runtime: undefined,
          parentRuntime: undefined,
          harnesses: [
            {
              harnessId: "pi",
              binary: "pi",
              status: { type: "available" as const },
              listing: { type: "pending" as const },
            },
            {
              harnessId: "claude",
              binary: "claude",
              status: { type: "available" as const },
              listing: { type: "pending" as const },
            },
          ],
        })

        return { agent, ...decision }
      }),
    ),
    Effect.provide(subscriptionsLayer),
    Effect.provide(harnessesLayer()),
    Effect.provide(runtimesLayer),
    Effect.provide(Agents.layer),
    Effect.provide(memoryPluginHost),
    Effect.scoped,
  )

describe("session.agent.choose", () => {
  it.effect("an entry with no agent named is coordinator, and a spawned session is general", () =>
    Effect.gen(function* () {
      const entry = yield* started(facts())
      const spawned = yield* started(facts({ parentSessionId: "ses_parent" }))
      const named = yield* started(facts({ agent: "general" }))

      assert.strictEqual(entry.agent, "coordinator")
      assert.strictEqual(entry.harness, "claude")
      assert.strictEqual(entry.decisions.harness, "vibest.harness-default")
      assert.strictEqual(spawned.agent, "general")
      assert.strictEqual(named.agent, "general")
    }),
  )

  it.effect(
    "the chosen agent's definition sets the harness before session.start.before, whichever plugin loads first",
    () =>
      Effect.gen(function* () {
        for (const agentLast of [false, true]) {
          const decision = yield* started(facts(), { replaceCoordinator: true, agentLast })

          assert.strictEqual(decision.agent, "coordinator")
          assert.strictEqual(decision.harness, "pi")
          assert.strictEqual(decision.decisions.harness, "agent:coordinator")
        }
      }),
  )

  it.effect("no plugin choosing an agent refuses the start with one plain reason", () =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(started(facts(), { withoutAgent: true }))

      assert.strictEqual(refused._tag, "SessionRefused")
      assert.strictEqual("reason" in refused && refused.reason, "no plugin chose an agent; name one with --agent")
    }),
  )
})
