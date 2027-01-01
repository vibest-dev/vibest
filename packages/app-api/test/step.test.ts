import { Transcript } from "@vibest/schema/transcript"
import { describe, expect, it } from "vitest"

import { diffOf } from "../src/diff.ts"
import { tookOf, wordsOf } from "../src/step.ts"
import { turnsOf } from "../src/turns.ts"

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

  it("names a file and where it is", () => {
    const read = Transcript.toolCall({
      ref: "r",
      toolCallId: "t",
      toolName: "read",
      kind: "read",
      title: "src/pane/list.rs",
    })

    const [turn] = turnsOf([{ id: "m", role: "assistant", metadata: { harness: "pi" }, parts: [read] }], false)

    const step = turn!.items[0]!

    expect(step.type === "step" && wordsOf(step)).toEqual({
      verb: "Read",
      object: "list.rs",
      folder: "src/pane",
      code: true,
    })
  })

  it("shows its time only when it is over", () => {
    const call = Transcript.toolCall({
      ref: "r",
      toolCallId: "t",
      toolName: "bash",
      kind: "command",
      title: "pnpm test",
    })

    const [runningTurn] = turnsOf([{ id: "m", role: "assistant", metadata: { harness: "pi" }, parts: [call] }], true)
    const runningStep = runningTurn!.items[0]!

    if (runningStep.type !== "step") throw new Error("expected step")

    expect(tookOf({ ...runningStep, startedAt: 0, endedAt: null })).toBeNull()
    expect(tookOf({ ...runningStep, startedAt: 0, endedAt: 5000 })).toBeNull()
    expect(tookOf({ ...runningStep, state: "done", startedAt: 0, endedAt: 500 })).toBeNull()
    expect(tookOf({ ...runningStep, state: "done", startedAt: 0, endedAt: 5000 })).toBe("5s")
    expect(tookOf({ ...runningStep, state: "failed", startedAt: 0, endedAt: 3000 })).toBe("3s")
    expect(tookOf({ ...runningStep, state: "denied", startedAt: 0, endedAt: 3000 })).toBeNull()
  })
})
