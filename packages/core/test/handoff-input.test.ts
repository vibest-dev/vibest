import { assert, describe, it } from "@effect/vitest"

import { handoffInput } from "../src/dispatch/handoff-input.ts"
import { sessionEnvelope } from "../src/session/replies.ts"

const record = {
  id: "ses_1",
  agent: "general",
  from: "claude",
  actor: "the user",
  interrupted: false,
  resumed: false,
  task: "build it",
  issues: [{ ref: "I-1", title: "the issue" }],
  entries: [1, 2, 3].map((at) => ({
    kind: "sent" as const,
    at,
    to: "ses_0",
    text: `reply ${at} ${"x".repeat(100)}`,
  })),
}

describe("handoffInput", () => {
  it("keeps the task, issues and newest entries, and notes how many oldest entries were cut", () => {
    const full = handoffInput(record)
    assert.include(full, "First task:\nbuild it")
    assert.include(full, "- I-1: the issue")
    assert.include(full, "run git status and git diff")
    assert.notInclude(full, "were cut")

    const short = handoffInput(record, full.length - 50)
    assert.include(short, "(The 1 oldest record entries were cut")
    assert.notInclude(short, "reply 1 ")
    assert.include(short, "reply 3 ")
  })

  it("a hand-back leaves out the task and issues", () => {
    const back = handoffInput({ ...record, resumed: true })
    assert.include(back, "handed back to you")
    assert.notInclude(back, "First task")
    assert.include(back, "not the user speaking now")
  })

  it("keeps the task's sender and attachment paths as history, not as a live message", () => {
    const task = sessionEnvelope("ses_parent", "Implement the attached plan.", {
      machine: "other",
      attachments: ["/tmp/files/plan.md", "/tmp/x&y.md"],
    })

    const text = handoffInput({
      ...record,
      task,
      entries: [
        { kind: "received", at: 1, from: "the user", text: "yes, approved" },
        {
          kind: "received",
          at: 2,
          from: "session ses_a",
          text: sessionEnvelope("ses_a", "see the note", { attachments: ["/tmp/note.md"] }),
        },
      ],
    })

    assert.include(text, "from session ses_parent on other")
    assert.include(text, "attachment: /tmp/files/plan.md")
    assert.include(text, "attachment: /tmp/x&y.md")
    assert.include(text, "attachment: /tmp/note.md")
    assert.include(text, "yes, approved")
    assert.include(text, "not the user speaking now")
    assert.notInclude(text, "<vibest-agent-message>")
    assert.notInclude(text, "<attachment>")
    assert.strictEqual(text.split("Implement the attached plan.").length - 1, 1)
  })
})
