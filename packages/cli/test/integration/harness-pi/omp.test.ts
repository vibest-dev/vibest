import { assert, describe } from "@effect/vitest"
import { test } from "@vibest/cli/fakes/rpc-helpers"
import { projectOf } from "@vibest/core/fakes/directory"
import { EXECUTIONS, until } from "@vibest/core/fakes/observe"
import { InboxStore } from "@vibest/core/inbox/store"
import { SessionStore } from "@vibest/core/session/store"
import { OMP } from "@vibest/harness-pi/src/omp.ts"
import { Plugin as PromisePlugin, ToolRefused } from "@vibest/plugin"
import { toBuiltin } from "@vibest/plugin/public/adapter"
import { Session } from "@vibest/schema/session"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

import { idleRow, idsOf, pulled, session, tuiStart } from "./pi-session.ts"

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

const [pi, ...others] = pulled.harnesses

describe("oh-my-pi", () => {
  test(
    "a turn begins with the admitted message, ends after the last pause, and every file of an edit is guarded",
    Effect.scoped(
      Effect.gen(function* () {
        const sessionStore = yield* SessionStore.Service
        const inbox = yield* InboxStore.Service
        const sql = yield* SqlClient.SqlClient
        const id = Session.Id.make("ses_abcd1234abcd0000000000000C")
        yield* sessionStore.insertSession({ id, ...idleRow("omp") }, yield* projectOf("r"))

        const executions = sql<{
          input: string
          outcome: string | null
        }>`SELECT input, outcome FROM ${sql.literal(EXECUTIONS)} m WHERE session_id = ${id} ORDER BY id`.pipe(
          Effect.orDie,
        )

        const s = yield* session({ VIBEST_SESSION_ID: id, VIBEST_CLI_PATH: "vibest" }, OMP)
        yield* s.emit("session_start", { reason: "startup" }, tuiStart)

        yield* s.emit("input", { type: "input", text: "!git status", source: "interactive" }, tuiStart)
        assert.deepStrictEqual(yield* executions, [])

        yield* s.emit("message_start", { message: { role: "user", content: "typed by hand" } }, tuiStart)

        const stop = [{ role: "assistant", content: [{ type: "text", text: "done" }], stopReason: "stop" }]

        yield* s.emit("agent_end", { messages: stop, willContinue: true }, tuiStart)
        assert.deepStrictEqual(yield* executions, [{ input: "typed by hand", outcome: null }])
        yield* s.emit("agent_end", { messages: stop }, tuiStart)
        assert.deepStrictEqual(yield* executions, [{ input: "typed by hand", outcome: "completed" }])

        yield* inbox.sendOnce(id, "the next one", { type: "vibest" })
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

        const call = { toolName: "edit", input: { input: "patch", paths: ["a", "b"] } }

        assert.deepStrictEqual(yield* s.emit("tool_call", call, { cwd: "/" }), [{ block: true, reason: "b is kept" }])

        yield* s.emit("plan_review_requested", { planContent: "# Plan" }, tuiStart)
        assert.deepStrictEqual(s.entries, [{ customType: "vibest-plan", data: { plan: "# Plan" } }])
      }),
    ),
    { ...pulled, harnesses: [{ ...pi, id: "omp", binary: "omp" }, pi, ...others], plugins: [refusesB] },
  )
})
