import { describe, expect, it } from "vitest"

import { LOCAL, sessionOf } from "../fakes/vibest-mock.ts"
import { agentInbox, firstInbox, inboxGroup, inboxRank } from "../src/project-status.ts"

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

  it("files an idle agent with an open ask on its machine as needs-you", () => {
    const asker = sessionOf({
      sessionId: "ses_1",
      projectId: "prj_1",
      environmentId: LOCAL,
      parentSessionId: null,
      title: "Asker",
      agent: "general",
      harness: "pi",
      status: "idle",
      branch: "main",
      address: "t1",
      activeAt: 1000,
      to: [],
    })

    expect(agentInbox(asker, false, [{ environmentId: LOCAL, sessionId: "ses_1" }])).toBe("needs-you")
    expect(agentInbox(asker, false, [{ environmentId: "other", sessionId: "ses_1" }])).toBe("idle")
    expect(agentInbox(asker, false, [])).toBe("idle")
  })
})
