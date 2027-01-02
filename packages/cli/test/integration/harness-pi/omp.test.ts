import { assert, describe } from "@effect/vitest"
import { test } from "@vibest/cli/fakes/rpc-helpers"
import { projectOf } from "@vibest/core/fakes/directory"
import { EXECUTIONS, until } from "@vibest/core/fakes/observe"
import { InboxStore } from "@vibest/core/inbox/store"
import { SessionStore } from "@vibest/core/session/store"
import { OMP } from "@vibest/harness-pi/src/omp.ts"
import { Plugin as PromisePlugin, ToolRefused } from "@vibest/plugin"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { toBuiltin } from "@vibest/plugin/public/adapter"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

import { idsOf, pulled, PULLED_PI, session, tuiStart } from "./pi-session.ts"

const refusesB = toBuiltin(
  PromisePlugin.define({
    id: "refuses-b",
    setup: async (ctx) => {
      await ctx.tool.hook("experimental.execute.before", async (event) => {
        if (event.tool === "edit" && event.input.path === "b") throw new ToolRefused({ reason: "b is kept" })
      })
    },
  }),
)

describe("oh-my-pi", () => {
  test(
    "a turn begins with the admitted message, ends after the last pause, and every file of an edit is guarded",
    Effect.scoped(
      Effect.gen(function* () {
        const sessionStore = yield* SessionStore.Service
        const inbox = yield* InboxStore.Service
        const sql = yield* SqlClient.SqlClient
        const runtime = yield* FakeRuntime
        yield* runtime.addPane("w1:p7", "ws", "/")

        const { sessionId: id } = yield* sessionStore.startRoot(
          yield* projectOf("r"),
          "omp",
          { runtime: "herdr", target: { id: "w1:p7" } },
          { agent: "coordinator" },
        )

        const executions = sql<{
          input: string
          status: string
        }>`SELECT input, status FROM ${sql.literal(EXECUTIONS)} m WHERE session_id = ${id} ORDER BY id`.pipe(
          Effect.orDie,
        )

        yield* inbox.sendOnce(id, "a sent one", { type: "vibest" })
        const s = yield* session({ VIBEST_SESSION_ID: id, VIBEST_CLI_PATH: "vibest" }, OMP)
        yield* s.emit("session_start", { reason: "startup" }, tuiStart)
        yield* until(
          Effect.sync(() => s.messages.length),
          (n) => n === 1,
        )
        yield* s.emit(
          "message_start",
          { message: { role: "custom", customType: "vibest", details: { ids: idsOf(s.messages[0]!.message) } } },
          tuiStart,
        )
        assert.deepStrictEqual(yield* inbox.pendingInbox(id), [])

        const stop = [{ role: "assistant", content: [{ type: "text", text: "done" }], stopReason: "stop" }]
        yield* s.emit("agent_end", { messages: stop }, tuiStart)

        yield* s.emit("input", { type: "input", text: "!git status", source: "interactive" }, tuiStart)
        assert.strictEqual((yield* executions).length, 1)

        yield* s.emit("message_start", { message: { role: "user", content: "typed by hand" } }, tuiStart)
        yield* s.emit("agent_end", { messages: stop, willContinue: true }, tuiStart)
        assert.deepStrictEqual((yield* executions)[1], { input: "typed by hand", status: "working" })
        yield* s.emit("agent_end", { messages: stop }, tuiStart)
        assert.deepStrictEqual((yield* executions)[1], { input: "typed by hand", status: "completed" })

        const call = { toolName: "edit", input: { input: "patch", paths: ["a", "b"] } }

        assert.deepStrictEqual(yield* s.emit("tool_call", call, { cwd: "/" }), [{ block: true, reason: "b is kept" }])

        yield* s.emit("plan_review_requested", { planContent: "# Plan" }, tuiStart)
        assert.deepStrictEqual(s.entries, [{ customType: "vibest-plan", data: { plan: "# Plan" } }])
      }),
    ),
    { ...pulled, harnesses: [{ ...PULLED_PI, id: "omp", binary: "omp" }, ...pulled.harnesses], plugins: [refusesB] },
  )
})
