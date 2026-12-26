import type { Transcript } from "@vibest/schema/transcript"
import { describe, expect, it } from "vitest"

import { answersOf, bodyOf, lastLines, wordsOf } from "../src/step.ts"
import { turnsOf } from "../src/turns.ts"

const vibest = (kind: Transcript.ToolKind, exitCode?: number) => ({
  ref: "r",
  size: 1,
  title: "src/pane/list.rs",
  kind,
  ...(exitCode !== undefined && { exitCode }),
})

const tool = (
  kind: Transcript.ToolKind,
  output: string,
  input: Transcript.ToolPart["input"] = { command: "cargo test" },
): Transcript.Part => ({
  type: "dynamic-tool",
  toolName: "tool",
  toolCallId: "t",
  input,
  state: "output-available",
  output,
  callProviderMetadata: { vibest: vibest(kind) },
})

describe("an opened step", () => {
  it("shows a command with the end of its output, and says a failure without its code", () => {
    expect(bodyOf(tool("command", "ok\n"))).toEqual({ type: "output", command: "cargo test", text: "ok", earlier: 0 })
    expect(lastLines("a\nb\nc\nd\n", 2)).toEqual({ text: "c\nd", earlier: 2 })

    const failed = bodyOf({
      type: "dynamic-tool",
      toolName: "tool",
      toolCallId: "t",
      input: null,
      state: "output-error",
      errorText: "Exit code 2\n1 failed",
      callProviderMetadata: { vibest: vibest("command", 2) },
    })

    expect(failed).toMatchObject({ text: "1 failed" })
  })

  it("shows the changed lines of an edit with their numbers", () => {
    const patch =
      "--- a/x.rs\n+++ b/x.rs\n@@ -7,3 +7,3 @@ fn main\n a\n-b\n+c\n d\n--- /dev/null\n+++ b/new.rs\n@@ -0,0 +1,1 @@\n+-- e"

    expect(bodyOf(tool("edit", patch))).toEqual({
      type: "diff",
      files: [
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
      ],
    })
    expect(bodyOf(tool("edit", "The file was written."))).toMatchObject({ type: "output" })
  })

  it("tells what the person chose, as each harness writes it down", () => {
    const questions = [{ question: "Where?" }, { question: "Which day?" }]
    const answers = (output: string) => answersOf(tool("other", output, { questions }))

    const said = (given: string) => `User has answered your questions: ${given}. You can now continue.`
    const both = ["At the checkout", "Friday, Monday"]

    expect(answers(said('"Where?"="At the checkout", "Which day?"="Friday, Monday"'))).toEqual(both)
    expect(answers("Q1: Where?\nA1: At the checkout\nQ2: Which day?\nA2: Friday, Monday")).toEqual(both)
    expect(answers(said('"Where?"="At the checkout", "Which day?"="Unanswered"'))).toEqual(["At the checkout"])
    expect(answers("")).toEqual([])
    expect(answersOf(tool("command", "A1: no"))).toEqual([])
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
