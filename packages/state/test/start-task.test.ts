import { describe, expect, it } from "vitest"

import { issueTask, stillNames, withTask } from "../src/start.ts"

describe("start with a task", () => {
  const first = issueTask(1, "Fix it")
  const second = issueTask(12, "Ship it")

  it("puts the task below what was typed, in the place of the task before", () => {
    expect(withTask("", null, first.words)).toBe(first.words)
    expect(withTask(`Carefully\n\n${first.words}`, first.words, second.words)).toBe(`Carefully\n\n${second.words}`)
  })

  it("links the issue only while the text still names it", () => {
    expect(stillNames(first.words, first)).toBe(true)
    expect(stillNames(second.words, first)).toBe(false)
  })
})
