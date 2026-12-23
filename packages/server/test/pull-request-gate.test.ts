import fs from "node:fs"

import { assert, describe, it } from "@effect/vitest"
import { CodeModeRuntime } from "@vibest/codemode/service"
import { Automation } from "@vibest/schema/automation"
import { Effect, Result, Schema } from "effect"

const code = fs.readFileSync(require.resolve("@vibest/skills/pull-request/pr-gate.js"), "utf8")

const PullRequestRead = Schema.Struct({
  method: Schema.Literals([
    "get",
    "get_check_runs",
    "get_status",
    "get_reviews",
    "get_review_comments",
    "get_comments",
  ]),
})

const check = (name: string, conclusion: string | null = null) => ({
  name,
  status: conclusion === null ? "in_progress" : "completed",
  conclusion,
  details_url: `https://github.com/o/r/actions/runs/1/job/${name}`,
})

const quiet = {
  get: { state: "open", mergeable_state: "clean", head: { sha: "a1" }, base: { ref: "main" } },
  get_check_runs: { check_runs: [check("test", "success")] },
  get_status: { statuses: [] },
  get_reviews: [],
  get_review_comments: { review_threads: [] },
  get_comments: [],
}

type Answers = { readonly [method in keyof typeof quiet]?: Schema.Json }

const at = (sha: string, ...checks: ReadonlyArray<Schema.Json>): Answers => ({
  get: { ...quiet.get, head: { sha } },
  get_check_runs: { check_runs: checks },
})

const gate = () => {
  let state: Schema.Json = null

  return Effect.fn("gate")(function* (answers: Answers) {
    const github = { ...quiet, ...answers }
    const runtime = yield* CodeModeRuntime.make()

    const result = yield* runtime.execute({
      code,
      bindings: { input: { args: { owner: "o", repo: "r", n: 7 }, state } },
      callTool: (_server, _tool, args) =>
        Schema.decodeUnknownEffect(PullRequestRead)(args).pipe(
          Effect.map(({ method }) => github[method]),
          Effect.mapError((error) => ({ message: error.message })),
        ),
    })

    if (result.outcome === "failed") return yield* Effect.die(result.error.message)
    const answer = Result.getOrThrow(Automation.decodeCodeResult(result.value ?? null))
    state = answer?.state ?? state

    return { said: answer?.send?.prompt.split("\n").slice(1), done: answer?.done === true }
  })
}

describe("the pull-request skill's gate", () => {
  it.effect(
    "names the failed checks once all have finished, then says green once the next commit stays green, and ends at the merge",
    () =>
      Effect.gen(function* () {
        const read = gate()
        const failed = at("a1", check("lint", "failure"), check("test", "failure"))

        assert.isUndefined((yield* read(at("a1", check("lint", "failure"), check("test")))).said)
        assert.deepStrictEqual((yield* read(failed)).said, [
          "lint: failure https://github.com/o/r/actions/runs/1/job/lint",
          "test: failure https://github.com/o/r/actions/runs/1/job/test",
          "Repair 1 of 3.",
        ])
        assert.isUndefined((yield* read(failed)).said)

        const green = at("b2", check("lint", "success"), check("test", "success"))
        assert.isUndefined((yield* read(green)).said)
        assert.deepStrictEqual((yield* read(green)).said, ["Every check is green; merge state clean."])
        assert.isUndefined((yield* read(green)).said)

        assert.deepStrictEqual(yield* read({ get: { ...quiet.get, state: "closed" } }), { said: undefined, done: true })
      }),
  )

  it.effect("names who wrote a new comment, once", () =>
    Effect.gen(function* () {
      const read = gate()

      const commented = {
        ...at("a1", check("test")),
        get_review_comments: {
          review_threads: [
            { is_resolved: false, comments: [{ author: "ada", created_at: "2026-01-02T00:00:00Z" }] },
            { is_resolved: true, comments: [{ author: "bob", created_at: "2026-01-03T00:00:00Z" }] },
          ],
        },
      }

      assert.deepStrictEqual((yield* read(commented)).said, ["New comments from ada."])
      assert.isUndefined((yield* read(commented)).said)
    }),
  )

  it.effect("ends as stuck when the commit after the third repair still conflicts", () =>
    Effect.gen(function* () {
      const read = gate()
      const conflict = (sha: string) => read({ get: { ...quiet.get, mergeable_state: "dirty", head: { sha } } })

      for (const [index, sha] of ["a1", "b2", "c3"].entries())
        assert.deepStrictEqual(yield* conflict(sha), {
          said: ["It conflicts with main.", `Repair ${index + 1} of 3.`],
          done: false,
        })

      assert.deepStrictEqual(yield* conflict("d4"), {
        said: ["It conflicts with main.", "Stuck after 3 repairs; this gate has ended."],
        done: true,
      })
    }),
  )
})
