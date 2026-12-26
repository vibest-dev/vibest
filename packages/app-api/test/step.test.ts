import type { Transcript } from "@vibest/schema/transcript"
import { describe, expect, it } from "vitest"

import { diffOf } from "../src/diff.ts"
import { answersOf, contentOf, opens, wordsOf } from "../src/step.ts"
import { turnsOf } from "../src/turns.ts"

const tool = (
  kind: Transcript.ToolKind,
  output: string,
  input: Transcript.ToolPart["input"] = null,
  title = "src/pane/list.rs",
): Transcript.Part => ({
  type: "dynamic-tool",
  toolName: "tool",
  toolCallId: "t",
  input,
  state: "output-available",
  output,
  callProviderMetadata: { vibest: { ref: "r", size: 1, title, kind } },
})

describe("a step", () => {
  it("counts the changed lines of a patch, with their numbers", () => {
    const patch =
      "--- a/x.rs\n+++ b/x.rs\n@@ -7,3 +7,3 @@ fn main\n a\n-b\n+c\n d\n--- /dev/null\n+++ b/new.rs\n@@ -0,0 +1,1 @@\n+-- e"

    expect(diffOf(patch)).toEqual([
      {
        path: "x.rs",
        added: 1,
        removed: 1,
        lines: [
          { kind: "gap", number: null, text: "fn main" },
          { kind: "same", number: 7, text: "a" },
          { kind: "removed", number: 8, text: "b" },
          { kind: "added", number: 8, text: "c" },
          { kind: "same", number: 9, text: "d" },
        ],
      },
      { path: "new.rs", added: 1, removed: 0, lines: [{ kind: "added", number: 1, text: "-- e" }] },
    ])
  })

  it("tells what the person chose, as each harness writes it down", () => {
    const questions = [{ question: "Where?" }, { question: "Which day?" }]
    const answers = (output: string) => answersOf(tool("other", output, { questions }, "Question"))

    const said = (given: string) => `User has answered your questions: ${given}. You can now continue.`
    const both = ["At the checkout", "Friday, Monday"]

    expect(answers(said('"Where?"="At the checkout", "Which day?"="Friday, Monday"'))).toEqual(both)
    expect(answers("Q1: Where?\nA1: At the checkout\nQ2: Which day?\nA2: Friday, Monday")).toEqual(both)
    expect(answers(said('"Where?"="At the checkout", "Which day?"="Unanswered"'))).toEqual(["At the checkout"])
    expect(answers("")).toEqual([])
    expect(answersOf(tool("other", '"Where?"="At the checkout"\n"Which day?"=""', null, "Question"))).toEqual(
      both.slice(0, 1),
    )
    expect(answersOf(tool("command", "A1: no"))).toEqual([])
  })

  it("opens to a to-do list, a plan or the answers of the person, and to nothing else", () => {
    const parts = [
      tool("other", "✓ Read\n→ Change", null, "To-dos · Change · 2 of 2"),
      tool("other", "Approved", { plan: "## Steps" }, "Plan"),
      tool("other", '"Where?"="At the checkout"', null, "Question"),
      tool("command", "ok", { command: "cargo test" }, "Plan"),
      tool("other", "done", null, "notes: read page"),
    ]

    const [turn] = turnsOf([{ id: "m", role: "assistant", metadata: { harness: "pi" }, parts }], [], false)

    expect(parts.slice(0, 3).map(contentOf)).toEqual([
      {
        type: "todos",
        todos: [
          { state: "done", text: "Read" },
          { state: "current", text: "Change" },
        ],
      },
      { type: "plan", text: "## Steps" },
      { type: "answers", answers: [{ question: "Where?", answer: "At the checkout" }] },
    ])
    expect(turn!.items.map((item) => item.type === "step" && opens(item))).toEqual([true, true, true, false, false])
    expect(turn!.items.map((item) => item.type === "step" && opens({ ...item, size: 0 }))).not.toContain(true)
  })

  it("names a file and where it is", () => {
    const [turn] = turnsOf(
      [{ id: "m", role: "assistant", metadata: { harness: "pi" }, parts: [tool("read", "")] }],
      [],
      false,
    )

    const step = turn!.items[0]!

    expect(step.type === "step" && wordsOf(step)).toEqual({
      verb: "Read",
      object: "list.rs",
      folder: "src/pane",
      code: true,
    })
  })
})
