import { describe, expect, it } from "vitest"

import { type SessionFields, sessionOf } from "../fakes/vibest-mock.ts"
import { agentInbox, firstInbox, inboxRank } from "../src/project-status.ts"

const inbox = (fields: SessionFields) => agentInbox(sessionOf(fields))

describe("inbox order", () => {
  it("puts needs-you before finished and not looked at, working and seen", () => {
    const groups = [
      inbox({ status: "idle", needs: null }),
      inbox({ status: "working", needs: null }),
      inbox({ status: "idle", needs: "look" }),
      inbox({ status: "blocked", needs: "answer" }),
    ]

    expect(groups.toSorted((a, b) => inboxRank(a) - inboxRank(b))).toEqual(["needs-you", "done", "working", "idle"])
    expect(firstInbox(groups)).toBe("needs-you")
  })

  it("files a finished agent as idle once it was seen, whatever its terminal still says", () => {
    expect(inbox({ status: "done", needs: null })).toBe("idle")
  })

  it("files an agent with an open attention item by what it does", () => {
    expect([inbox({ status: "idle", needs: "answer" }), inbox({ status: "working", needs: "answer" })]).toEqual([
      "idle",
      "working",
    ])
  })

  it("puts a failed agent with those that need you until it was seen", () => {
    const execution = { executionId: 1, outcome: "failed", summary: "usage limit reached", endedAt: 1 } as const

    expect([inbox({ needs: "look", execution }), inbox({ needs: null, execution })]).toEqual(["needs-you", "idle"])
  })

  it("goes by the terminal's status for a vibestd that does not say what a session needs", () => {
    expect([inbox({ status: "done" }), inbox({ status: "blocked" })]).toEqual(["done", "needs-you"])
  })
})
