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
    readonly defaultVibestAgent?: string
    readonly dispatched?: boolean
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
        const entry = input.parentSessionId === undefined && options.dispatched !== true
        const agent = yield* plugins.agent(input, entry)

        const decision = yield* plugins.start(
          {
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
          },
          { type: "new", entry },
        )

        return { agent, ...decision }
      }),
    ),
    Effect.provide(subscriptionsLayer),
    Effect.provide(harnessesLayer()),
    Effect.provide(runtimesLayer),
    Effect.provide(Agents.layer),
    Effect.provide(memoryPluginHost),
    Effect.provideService(
      Defaults,
      Effect.succeed({ defaultVibestHarness: "claude", defaultVibestAgent: options.defaultVibestAgent }),
    ),
    Effect.scoped,
  )

describe("session.agent.choose", () => {
  it.effect("with no agent named and no setting, an entry is the coordinator and a spawned session is general", () =>
    Effect.gen(function* () {
      const entry = yield* started(facts())
      const spawned = yield* started(facts("ses_parent"))

      assert.strictEqual(entry.agent, "coordinator")
      assert.strictEqual(entry.harness, "claude")
      assert.strictEqual(entry.decisions.harness, "default")
      assert.strictEqual(spawned.agent, "general")
    }),
  )

  it.effect("defaultVibestAgent replaces the coordinator for an entry, and a spawned session stays general", () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* started(facts(), { defaultVibestAgent: "reviewer" })).agent, "reviewer")
      assert.strictEqual((yield* started(facts("ses_parent"), { defaultVibestAgent: "reviewer" })).agent, "general")
    }),
  )

  it.effect("a defaultVibestAgent that names no registered agent fails the start and names it", () =>
    Effect.gen(function* () {
      const failed = yield* Effect.flip(started(facts(), { defaultVibestAgent: "gone" }))

      assert.strictEqual(failed._tag, "AgentNotFound")
      assert.strictEqual("agent" in failed && failed.agent, "gone")
    }),
  )

  it.effect("a session dispatched from another environment has no local parent and still takes no defaults", () =>
    Effect.gen(function* () {
      const remote = yield* started(facts(), { dispatched: true, defaultVibestAgent: "reviewer" })

      assert.strictEqual(remote.agent, "general")
      assert.strictEqual(remote.harness, undefined)
    }),
  )

  it.effect("the chosen agent's definition sets the harness before session.start.before", () =>
    Effect.gen(function* () {
      const decision = yield* started(facts(), { replaceCoordinator: true, defaultVibestAgent: "coordinator" })

      assert.strictEqual(decision.agent, "coordinator")
      assert.strictEqual(decision.harness, "pi")
      assert.strictEqual(decision.decisions.harness, "agent:coordinator")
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
