import { assert } from "@effect/vitest"
import { readyCandidates, runInput, test } from "@vibest/cli/fakes/sessions-helpers"
import { settled, until, writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Effect } from "effect"
import { TestClock } from "effect/testing"

const modelText = (
  opens: ReadonlyArray<{ readonly argv: ReadonlyArray<string> }>,
  sent: ReadonlyArray<{ readonly text?: string }>,
) => [
  ...opens.map((call) => call.argv.at(-1) ?? ""),
  ...sent.flatMap((call) => (call.text === undefined ? [] : [call.text])),
]

test(
  "a fresh handoff to an inline harness gives it the session instructions, the task's sender and attachment path once; handing back does not repeat them",
  Effect.gen(function* () {
    const runtime = yield* FakeRuntime
    const sessions = yield* Session.Service
    const sessionStore = yield* SessionStore.Service
    const repo = yield* makeRepository
    yield* runtime.seedAgent("test/coord")
    const base = yield* runInput(repo, "pi")
    const parent = base.parentSessionId

    const { sessionId: id } = yield* sessions.run({
      ...base,
      prompt: "Implement the attached plan.",
      files: [{ name: "plan.md", content: new TextEncoder().encode("# plan\n") }],
    })

    yield* until(sessionStore.getSession(id), (row) => row !== undefined && (row.process?.placedAt ?? null) !== null)
    yield* sessions.check(id)
    yield* settled
    yield* runtime.endExecution(id)
    const open = yield* sessionStore.openExecution(id)
    yield* writeEnd(id, "pi", { reply: "done", ...(open !== undefined && { executionId: open }) })
    yield* sessions.check(id)
    yield* settled
    yield* readyCandidates

    const beforeFresh = {
      opens: (yield* runtime.callsTo("open")).length,
      sends: (yield* runtime.callsTo("send")).length,
    }

    const inputsSince = (from: { readonly opens: number; readonly sends: number }) =>
      Effect.gen(function* () {
        return modelText(
          (yield* runtime.callsTo("open")).slice(from.opens),
          (yield* runtime.callsTo("send")).slice(from.sends),
        )
      })

    yield* sessions.handoff(id, { harness: "grok" }, { type: "user" })

    const freshInputs = yield* until(inputsSince(beforeFresh), (inputs) =>
      inputs.some((text) => text.includes("handed over to you")),
    )

    const fresh = freshInputs.filter((text) => text.includes("handed over to you"))
    assert.strictEqual(fresh.length, 1)
    const input = fresh[0]!
    assert.include(input, "### Where you work")
    assert.include(input, `- Session: ${id}\n`)
    assert.include(input, "<vibest-message>\n<message>\n")
    assert.include(input, `recorded from session ${parent}`)
    assert.include(input, "files/plan.md")
    assert.include(input, "not the user speaking now")
    assert.notInclude(input, "attachment: ")
    assert.strictEqual(input.split("Implement the attached plan.").length - 1, 1)
    assert.strictEqual(input.split("### Where you work").length - 1, 1)

    yield* TestClock.adjust("1 second")
    yield* sessions.handoff(id, { harness: "pi" }, { type: "user" })
    yield* until(inputsSince(beforeFresh), (inputs) => inputs.some((text) => text.includes("handed back to you")))

    const beforeBack = {
      opens: (yield* runtime.callsTo("open")).length,
      sends: (yield* runtime.callsTo("send")).length,
    }

    yield* TestClock.adjust("1 second")
    yield* sessions.handoff(id, { harness: "grok" }, { type: "user" })

    const backInputs = yield* until(inputsSince(beforeBack), (inputs) =>
      inputs.some((text) => text.includes("handed back to you")),
    )

    const back = backInputs.filter((text) => text.includes("handed back to you"))
    assert.strictEqual(back.length, 1)
    assert.notInclude(back[0]!, "### Where you work")
    assert.notInclude(back[0]!, "First task:")
    assert.include(back[0]!, "not the user speaking now")
  }),
  { hooked: ["pi", "grok"] },
)
