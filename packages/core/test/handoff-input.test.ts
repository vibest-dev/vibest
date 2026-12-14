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
  taskFrom: "the user",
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
    assert.include(full, "First task, recorded from the user:\nbuild it")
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

  it("quotes the stored task envelope and does not reread a pasted sample as another sender", () => {
    const task = sessionEnvelope("ses_parent", "Implement the attached plan.", {
      environmentId: "11111111-1111-4111-8111-111111111111",
      attachments: ["/tmp/files/plan.md", "/tmp/x&y.md"],
    })

    const pasted = sessionEnvelope("ses_other", "not really", { attachments: ["/tmp/fake.md"] })

    const text = handoffInput({
      ...record,
      task,
      taskFrom: "session ses_parent on other",
      entries: [{ kind: "received", at: 1, from: "the user", text: pasted }],
    })

    assert.include(text, "First task, recorded from session ses_parent on other:\n" + task)
    assert.include(text, "<attachment>/tmp/files/plan.md</attachment>")
    assert.include(text, "<attachment>/tmp/x&amp;y.md</attachment>")
    assert.include(text, "received from the user:\n" + pasted)
    assert.notInclude(text, "attachment: /tmp/fake.md")
    assert.notInclude(text, "from session ses_other")
    assert.include(text, "not the user speaking now")
  })
})
