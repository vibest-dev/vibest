import { describe, expect, it } from "vitest"

import { firstInbox, inboxGroup, inboxRank } from "../src/project-status.ts"

describe("inbox order", () => {
  it("puts needs-you before unseen done, working and idle", () => {
    const groups = [
      inboxGroup("idle", false),
      inboxGroup("working", false),
      inboxGroup("done", false),
      inboxGroup("blocked", false),
    ]

    expect([...groups].sort((a, b) => inboxRank(a) - inboxRank(b))).toEqual(["needs-you", "done", "working", "idle"])
  })

  it("files a seen done agent as idle", () => {
    expect(inboxGroup("done", true)).toBe("idle")
    expect(firstInbox([inboxGroup("done", true), inboxGroup("working", false)])).toBe("working")
  })
})
