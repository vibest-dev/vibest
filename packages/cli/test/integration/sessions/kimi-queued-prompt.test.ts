import { assert, describe } from "@effect/vitest"
import { test } from "@vibest/cli/fakes/sessions-helpers"
import { projectOf } from "@vibest/core/fakes/directory"
import { replyOf } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Integration } from "@vibest/core/harness/integration"
import { SessionStore } from "@vibest/core/session/store"
import { kimi } from "@vibest/plugin-harnesses"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import { Effect, type Schema } from "effect"

const recorded = (hook_event_name: string, fields: Schema.JsonObject) =>
  JSON.stringify({ hook_event_name, session_id: "session_1", agent_id: "main", ...fields })

const submitted = (text: string) => recorded("UserPromptSubmit", { prompt: [{ type: "text", text }], is_steer: false })

const turnStarted = (prompt: string) => recorded("TurnStarted", { origin_kind: "user", prompt })

const stop = (response_text: string) => recorded("Stop", { response_text })

describe("kimi", () => {
  test(
    "a prompt typed while it works keeps both replies (hooks recorded from 2.12.0)",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const store = yield* SessionStore.Service
      const integration = yield* Integration.Service
      const terminal = "test/kimi"
      yield* herdr.seedAgent(terminal)

      const { sessionId: id } = yield* store.startRoot(
        yield* projectOf(yield* makeRepository),
        "kimi",
        { runtime: RUNTIME, target: { id: terminal } },
        { agent: "coordinator" },
      )

      const who = { id, harness: kimi.id }

      yield* integration.prompt(who, submitted("SLOW-WIRE"))
      yield* integration.prompt(who, turnStarted("SLOW-WIRE"))
      yield* integration.prompt(who, submitted("WHILE-IT-WORKS"))
      yield* integration.executionEnd(who, stop("slow-done"))
      assert.strictEqual(yield* replyOf(id), "slow-done")

      yield* integration.prompt(who, turnStarted("WHILE-IT-WORKS"))
      yield* integration.executionEnd(who, stop("took-while"))
      assert.strictEqual(yield* replyOf(id), "took-while")
    }),
    { harnesses: [kimi] },
  )
})
