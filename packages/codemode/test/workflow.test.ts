import { assert, describe, it } from "@effect/vitest"
import { WorkflowRuntime } from "@vibest/codemode/workflow"
import { Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"

const echo: WorkflowRuntime.Agent = ([prompt]) =>
  prompt === "fail" ? Effect.fail({ message: "Review (ses_1) exited" }) : Effect.succeed({ said: String(prompt) })

const failure = (code: string) =>
  WorkflowRuntime.run(code, echo).pipe(
    Effect.flip,
    Effect.map((e) => e.message),
  )

describe("the script of a workflow", () => {
  it.effect("gets the outputs of its agents and returns a value", () =>
    Effect.gen(function* () {
      const code = `// Ask two agents
const said = await Promise.all(["a", "b"].map(async (text) => (await agent(text, { title: text })).said))
try { await agent("fail") } catch (error) { said.push(error.message) }
return { said, day: new Date("2026-12-25T00:00:00Z").toISOString(), utc: Date.UTC(2026, 0) }`

      assert.deepStrictEqual(yield* WorkflowRuntime.run(code, echo), {
        said: ["a", "b", "Review (ses_1) exited"],
        day: "2026-12-25T00:00:00.000Z",
        utc: Date.UTC(2026, 0),
      })
      assert.isNull(yield* WorkflowRuntime.run("await agent('a') // the last line", echo))
    }),
  )

  it.effect("fails with the reason and the line of the script", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* failure('// one\nawait agent("fail")'), "Review (ses_1) exited (line 2)")
      assert.strictEqual(yield* failure('const a = 1\nthrow new Error("two\\nlines")'), "two\nlines (line 2)")
      assert.match(yield* failure("const a = null\nreturn a.b"), /^TypeError: .* \(line 2\)$/)
    }),
  )

  it.effect("does not get what differs when the script runs again", () =>
    Effect.gen(function* () {
      for (const name of ["Date.now()", "new Date()", "Math.random()"])
        assert.strictEqual(
          yield* failure(`return ${name}`),
          `${name} is not available: after a restart the script runs again and must do the same`,
        )
      assert.strictEqual(yield* WorkflowRuntime.run("return typeof crypto", echo), "undefined")
    }),
  )

  it.effect("waits for an agent as long as it takes, but computes for 30 seconds at most", () =>
    Effect.gen(function* () {
      const slow: WorkflowRuntime.Agent = () => Effect.as(Effect.sleep("2 hours"), "done")
      const waits = yield* Effect.forkChild(WorkflowRuntime.run("return await agent('a')", slow))
      yield* TestClock.adjust("1 hour")
      yield* TestClock.adjust("1 hour")
      assert.strictEqual(yield* Fiber.join(waits), "done")

      const spins = yield* Effect.forkChild(Effect.flip(WorkflowRuntime.run("while (true) {}", slow)))
      yield* TestClock.adjust("30 seconds")
      assert.strictEqual(
        (yield* Fiber.join(spins)).message,
        "the script computed for 30 seconds without waiting for an agent",
      )
    }),
  )

  it("a syntax error is named with its place before anything runs", () => {
    assert.isUndefined(WorkflowRuntime.check("return await agent('a')"))
    assert.strictEqual(
      WorkflowRuntime.check("const a = 1\nconst b = ) 2"),
      "SyntaxError: Unexpected token ')' (line 2, col 11)",
    )
  })
})
