import { assert } from "@effect/vitest"
import { asCli, client } from "@vibest/cli/fakes/rpc-helpers"
import { projectOf } from "@vibest/core/fakes/directory"
import { until } from "@vibest/core/fakes/observe"
import { SessionStore } from "@vibest/core/session/store"
import { Session } from "@vibest/schema/session"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

import { idleRow, session, test, tuiStart } from "./pi-session.ts"

const ON_GLM = {
  model: { provider: "zai", id: "glm-5.4", api: "openai-completions", reasoning: true },
  modelRegistry: { find: (provider: string, id: string) => ({ provider, id, reasoning: true }) },
}

const WITHOUT_MODEL = {
  model: { provider: "unknown", id: "unknown", api: "unknown", reasoning: false },
  modelRegistry: {
    find: (provider: string, id: string) => (provider === "unknown" ? undefined : { provider, id, reasoning: true }),
  },
}

const chatting = (id: Session.Id, runsWith: typeof ON_GLM | typeof WITHOUT_MODEL = ON_GLM) =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const sql = yield* SqlClient.SqlClient
    const row = { id, ...idleRow("pi"), provider: runsWith === WITHOUT_MODEL ? null : "zai", exitedAt: null }
    yield* sessionStore.insertSession(row, yield* projectOf("r"))
    const caller = yield* asCli(yield* client, "r")
    const user = caller["server.session"]
    const params = { sessionId: id }

    const s = yield* session({
      VIBEST_SESSION_ID: id,
      VIBEST_CLI_PATH: "vibest",
      VIBEST_PROCESS_ID: String((yield* sessionStore.currentProcessId(id))!),
    })

    const usage = { read: () => ({ tokens: 4200, contextWindow: 200_000 }) }

    const ctx = {
      ...tuiStart,
      ...runsWith,
      thinkingLevel: "high",
      getContextUsage: () => usage.read(),
      compact: ({ onError }: { readonly onError: (error: Error) => void }) =>
        onError(new Error("Nothing to compact (session too small)")),
    }

    const contextUsage = Effect.map(user["experimental.session.contextUsage"]({ params }), ({ data }) => data)
    yield* s.emit("session_start", { reason: "startup" }, ctx)
    yield* until(contextUsage, (data) => data !== null)

    const current = Effect.map(user["session.get"]({ params }), ({ session }) => session)

    const models = Effect.map(
      caller["server.harness"]["harness.models"]({ params: { harness: "pi" }, query: {} }),
      ({ data }) => data.map(({ modelId }) => modelId),
    )

    return {
      s,
      ctx,
      usage,
      contextUsage,
      current,
      models,
      session: yield* current,
      commands: (yield* caller["server.command"]["experimental.command.list"]({ query: params })).data,
      switchModel: (model: string, variant: string | null = null) =>
        user["experimental.session.switchModel"]({
          params,
          payload: { model: { providerId: "zai", id: model, variant } },
        }),
      command: (name: string, text: string) =>
        user["experimental.session.command"]({ params, payload: { name, text } }),
      executions: Effect.map(
        sql<{ outcome: string | null }>`SELECT outcome FROM execution
        WHERE session_id = ${id} ORDER BY id`.pipe(Effect.orDie),
        (rows) => rows.map(({ outcome }) => outcome),
      ),
    }
  })

test(
  "what Pi runs with is listed, and what the person changes in the chat reaches Pi",
  Effect.gen(function* () {
    const { s, ctx, session, commands, contextUsage, switchModel, command, executions } = yield* chatting(
      Session.Id.make("ses_eeeeeeeeeeee0000000000000E"),
    )

    assert.deepInclude(session, { provider: "zai", model: "glm-5.4", variant: "high" })
    assert.deepStrictEqual(yield* contextUsage, { window: { measured: 4200, limit: 200_000 } })
    assert.deepStrictEqual(
      commands.filter(({ terminal }) => !terminal),
      [
        { name: "compact", description: "Compact the conversation", terminal: false },
        { name: "fix", description: "Fix it", terminal: false },
      ],
    )
    assert.includeMembers(
      commands.filter(({ terminal }) => terminal).map(({ name }) => name),
      ["model", "quit", "llama"],
    )

    yield* switchModel("glm-5.4-air", "low")
    yield* switchModel("glm-5.4", "medium")
    assert.deepStrictEqual(s.controls, ["model zai/glm-5.4-air", "effort low", "effort medium"])

    yield* command("fix", "the test")
    yield* until(
      Effect.sync(() => s.controls.at(-1)),
      (last) => last === "say /fix the test",
    )
    assert.isEmpty(yield* executions, "a command is not done before Pi's turn")
    assert.isEmpty(s.messages, "a command is not handed over as a message")
    yield* s.emit("message_start", { message: { role: "user", content: "Fix it: the test" } }, ctx)
    const usage = { input: 1200, output: 80, cacheRead: 0, cacheWrite: 0, totalTokens: 1280, cost: { total: 0 } }
    const answer = { role: "assistant", content: [{ type: "text", text: "Fixed" }], usage }
    yield* s.emit("agent_end", { messages: [answer] }, ctx)
    yield* s.emit("agent_settled", { aborted: false }, ctx)
    yield* until(executions, ([first]) => first === "completed")
    yield* until(contextUsage, (data) => data?.turn !== undefined)
    assert.deepStrictEqual((yield* contextUsage)?.turn, { written: 80, cached: 0 }, "a cost of nothing has no line")

    yield* s.emit("session_compact", {}, { ...ctx, getContextUsage: () => ({ tokens: null, contextWindow: 200_000 }) })
    yield* until(contextUsage, (data) => data === null)
  }),
)

test(
  "a Pi that has no model reports none and can still switch to one",
  Effect.gen(function* () {
    const { s, session, switchModel } = yield* chatting(
      Session.Id.make("ses_eeeeeeeeeeee0000000000000H"),
      WITHOUT_MODEL,
    )

    assert.deepInclude(session, { provider: null, model: null, variant: null })
    yield* switchModel("glm-5.4")
    assert.deepStrictEqual(s.controls, ["model zai/glm-5.4"])
  }),
)

test(
  "a real model outside Pi's registry is shown in use, stays out of the model list, and switching back reaches Pi",
  Effect.gen(function* () {
    const { s, ctx, current, models, switchModel } = yield* chatting(Session.Id.make("ses_eeeeeeeeeeee0000000000000I"))

    const listed = yield* models
    const custom = { provider: "zai", id: "glm-5.4-custom", api: "openai-completions", reasoning: true }

    const onCustom = {
      ...ctx,
      model: custom,
      thinkingLevel: "medium",
      modelRegistry: { find: () => undefined },
    }

    yield* s.emit("model_select", {}, onCustom)
    const now = yield* until(current, (session) => session.model === "glm-5.4-custom")
    assert.deepInclude(now, { provider: "zai", model: "glm-5.4-custom", variant: "medium" })
    assert.deepStrictEqual(yield* models, listed)
    assert.notInclude(listed, "glm-5.4-custom")

    yield* switchModel("glm-5.4")
    assert.deepStrictEqual(s.controls, ["model zai/glm-5.4"])
  }),
)

test(
  "a change that Pi refuses or fails at is told with its reason, and the next one still reaches Pi",
  Effect.gen(function* () {
    const { s, usage, switchModel, command, executions } = yield* chatting(
      Session.Id.make("ses_eeeeeeeeeeee0000000000000F"),
    )

    usage.read = () => {
      throw new Error("no context now")
    }

    const refusal = (model: string, variant?: string) => Effect.map(Effect.flip(switchModel(model, variant)), String)
    assert.match(yield* refusal("locked"), /Pi is not signed in to zai/)
    assert.match(yield* refusal("broken"), /the model list is broken/)
    assert.match(yield* refusal("glm-5.4", "max"), /glm-5.4 has no effort max/)
    yield* switchModel("glm-5.4", "low")
    assert.include(s.controls, "effort low")

    yield* command("compact", "")
    yield* until(executions, ([first]) => first === "failed")
  }),
)

test(
  "a command that starts no turn in Pi is not started",
  Effect.gen(function* () {
    const { s, command, executions } = yield* chatting(Session.Id.make("ses_eeeeeeeeeeee0000000000000G"))
    yield* command("fix", "")
    yield* until(
      Effect.sync(() => s.controls.at(-1)),
      (last) => last === "say /fix",
    )
    yield* TestClock.adjust("9 seconds")
    yield* until(executions, ([first]) => first === "not_started")
  }),
)
