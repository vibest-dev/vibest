import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"

import { agy } from "../src/agy-transcript.node.ts"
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

const transcript = (...lines: ReadonlyArray<string>) => `${lines.join("\n")}\n`

describe("replyAfterLastUserInput", () => {
  it("takes the last done planner response after the last user input, not the text before a tool", () => {
    assert.strictEqual(
      replyAfterLastUserInput(
        transcript(
          user("ask"),
          planner("DONE", "before-tools"),
          tool("tool-output"),
          planner("DONE"),
          tool("tool-output-2"),
          planner("DONE", "final-after-tools"),
        ),
      ),
      "final-after-tools",
    )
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
    assert.strictEqual(
      replyAfterLastUserInput(transcript(user("ask"), planner("DONE", "before-tools"), planner("DONE"))),
      "",
    )
    assert.strictEqual(replyAfterLastUserInput(transcript(planner("DONE", "no-user"))), "")
    assert.strictEqual(replyAfterLastUserInput(transcript(user("ask"), "{", planner("DONE", "after-bad-line"))), "")
    assert.strictEqual(replyAfterLastUserInput(transcript(user("ask"), planner("DONE", "good"), "not-json")), "")
    assert.strictEqual(replyAfterLastUserInput(transcript(user("ask"), "[]", planner("DONE", "after-array"))), "")
  })

  it("a path other than the transcript this Stop names leaves the reply empty and the execution still ends", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-agy-reply-"))
    const named = path.join(dir, "transcript.jsonl")
    const other = path.join(dir, "other.jsonl")
    fs.writeFileSync(other, transcript(user("ask"), planner("DONE", "not-this-stop")))
    fs.writeFileSync(named, transcript(user("ask"), planner("DONE", "this-stop")))

    const stop = {
      hookEventName: "Stop",
      conversationId: "c1",
      rootConversationId: "c1",
      continuationActive: false,
      artifactDirectoryPath: other,
      cwd: dir,
    }

    try {
      assert.deepStrictEqual(agy.executionEnd!(stop), { reply: "", conversation: "c1" })
      assert.deepStrictEqual(agy.executionEnd!({ ...stop, transcriptPath: "transcript.jsonl" }), {
        reply: "",
        conversation: "c1",
      })
      assert.deepStrictEqual(agy.executionEnd!({ ...stop, transcriptPath: other }), {
        reply: "not-this-stop",
        conversation: "c1",
      })
      assert.deepStrictEqual(agy.executionEnd!({ ...stop, transcriptPath: named }), {
        reply: "this-stop",
        conversation: "c1",
      })
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
