import { assert, describe, it } from "@effect/vitest"

import { handoffInput } from "../src/dispatch/handoff-input.ts"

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
    content: `reply ${at} ${"x".repeat(100)}`,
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
  })
})
