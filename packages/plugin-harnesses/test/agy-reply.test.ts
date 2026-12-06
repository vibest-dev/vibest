import { assert, describe, it } from "@effect/vitest"

import { replyAfterLastUserInput } from "../src/agy.ts"

const step = (type: string, source: string, status: string, content?: string) =>
  JSON.stringify({
    step_index: 0,
    created_at: "2026-12-06T00:00:00Z",
    source,
    type,
    status,
    ...(content !== undefined && { content }),
  })

const user = (content: string) => step("USER_INPUT", "USER_EXPLICIT", "DONE", content)
const planner = (status: string, content?: string) => step("PLANNER_RESPONSE", "MODEL", status, content)
const tool = (content: string) => step("GENERIC", "MODEL", "DONE", content)

const narration = JSON.stringify({
  step_index: 1,
  created_at: "2026-12-06T00:00:00Z",
  source: "MODEL",
  type: "PLANNER_RESPONSE",
  status: "DONE",
  content: "I will run the tests now.",
  model: "m",
  input_tokens: 1,
  output_tokens: 1,
  cache_read_tokens: 0,
  tool_calls: [
    { name: "run_command", args: { CommandLine: "printf MARKER", WaitMsBeforeAsync: 0, toolSummary: "print" } },
  ],
})

const transcript = (...lines: ReadonlyArray<string>) => `${lines.join("\n")}\n`

describe("replyAfterLastUserInput", () => {
  it("takes the last done planner response after the last user input, not the text before a tool", () => {
    assert.strictEqual(
      replyAfterLastUserInput(
        transcript(user("ask"), narration, tool("tool output"), planner("DONE", "REPLY-MARKER-55E0")),
      ),
      "REPLY-MARKER-55E0",
    )
  })

  it("a planner response that called a tool is not the reply when the turn never finishes one", () => {
    assert.strictEqual(
      replyAfterLastUserInput(transcript(user("ask"), narration, tool("out"), planner("ERROR", "failed"))),
      "",
    )
    assert.strictEqual(
      replyAfterLastUserInput(transcript(user("ask"), narration, tool("out"), planner("CANCELED", "stopped"))),
      "",
    )
    assert.strictEqual(replyAfterLastUserInput(transcript(user("ask"), narration, tool("out"))), "")
  })

  it("a later turn's reply replaces the earlier one, including a multi-byte reply", () => {
    const marker = "第三轮-π-🙂"

    assert.strictEqual(
      replyAfterLastUserInput(
        transcript(
          user("one"),
          planner("DONE", "turn-1"),
          user("two"),
          planner("DONE", "turn-2"),
          user("three"),
          planner("DONE", marker),
        ),
      ),
      marker,
    )
  })

  it("an interactive turn is the planner response after its user input", () => {
    assert.strictEqual(replyAfterLastUserInput(transcript(user("typed"), planner("DONE", "tui-marker"))), "tui-marker")
  })

  it("a canceled turn, a turn with no matching step, and an unparsable line are no reply", () => {
    assert.strictEqual(
      replyAfterLastUserInput(
        transcript(user("one"), planner("DONE", "turn-1"), user("two"), planner("CANCELED", "partial")),
      ),
      "",
    )
    assert.strictEqual(replyAfterLastUserInput(transcript(user("ask"), planner("DONE"))), "")
    assert.strictEqual(replyAfterLastUserInput(transcript(planner("DONE", "no-user"))), "")
    assert.strictEqual(replyAfterLastUserInput(transcript(user("ask"), "{", planner("DONE", "after-bad-line"))), "")
    assert.strictEqual(replyAfterLastUserInput(transcript(user("ask"), planner("DONE", "good"), "not-json")), "")
    assert.strictEqual(replyAfterLastUserInput(transcript(user("ask"), "[]", planner("DONE", "after-array"))), "")
  })
})
