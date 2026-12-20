import { assert, describe, it } from "@effect/vitest"
import { memoryPluginHost } from "@vibest/cli/fakes/plugin-host"
import { makePlugins } from "@vibest/cli/fakes/session"
import { Agents } from "@vibest/core/agent/registry"
import { testIdentity } from "@vibest/core/fakes/db"
import { harnessesLayer, runtimesLayer, subscriptionsLayer } from "@vibest/core/fakes/harnesses"
import { Defaults } from "@vibest/core/plugin"
import { agentPlugin } from "@vibest/plugin-builtins/agent"
import { Effect } from "effect"

const facts = (parentSessionId?: string) => ({
  directory: "/r",
  parentSessionId,
  prompt: "",
  files: [],
})

const agentCandidate = { source: "builtin:vibest.agent", revision: "1", options: {}, plugin: agentPlugin }

const started = (
  input: ReturnType<typeof facts>,
  options: {
    readonly replaceCoordinator?: boolean
    readonly withoutAgent?: boolean
    readonly defaultAgent?: string
  } = {},
) =>
  makePlugins(options.withoutAgent === true ? [] : [agentCandidate]).pipe(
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
        const agent = yield* plugins.agent(input)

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
    Effect.provideService(Defaults, Effect.succeed({ defaultHarness: undefined, defaultAgent: options.defaultAgent })),
    Effect.scoped,
  )

describe("session.agent.choose", () => {
  it.effect("an entry with no agent named runs as defaultAgent, and a spawned session is general", () =>
    Effect.gen(function* () {
      const entry = yield* started(facts(), { defaultAgent: "general" })
      const spawned = yield* started(facts("ses_parent"), { defaultAgent: "coordinator" })

      assert.strictEqual(entry.agent, "general")
      assert.strictEqual(entry.harness, "claude")
      assert.strictEqual(entry.decisions.harness, "default")
      assert.strictEqual(spawned.agent, "general")
    }),
  )

  it.effect("an entry with no agent named and no defaultAgent is refused, naming vibest onboard", () =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(started(facts()))

      assert.strictEqual(refused._tag, "SessionRefused")
      assert.strictEqual(
        "reason" in refused && refused.reason,
        "no default agent is set; run vibest onboard to choose one, or pass --agent",
      )
    }),
  )

  it.effect("the chosen agent's definition sets the harness before session.start.before", () =>
    Effect.gen(function* () {
      const decision = yield* started(facts(), { replaceCoordinator: true, defaultAgent: "coordinator" })

      assert.strictEqual(decision.agent, "coordinator")
      assert.strictEqual(decision.harness, "pi")
      assert.strictEqual(decision.decisions.harness, "agent:coordinator")
    }),
  )

  it.effect("no plugin choosing an agent refuses the start with one plain reason", () =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(started(facts("ses_parent"), { withoutAgent: true }))

      assert.strictEqual(refused._tag, "SessionRefused")
      assert.strictEqual("reason" in refused && refused.reason, "no plugin chose an agent; name one with --agent")
    }),
  )
})
