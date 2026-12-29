import { describe, expect, it } from "vitest"

import { sessionOf } from "../fakes/vibest-mock.ts"
import { earlierConversations, endedAgentsUnder, lastSpoke } from "../src/earlier.ts"

const of = (sessionId: string, activeAt: number, fields: Parameters<typeof sessionOf>[0] = {}) =>
  sessionOf({ sessionId, activeAt, environmentId: "env", ...fields }).session

describe("earlier conversations of a project", () => {
  it("keeps the person's own ones that have ended, the newest first", () => {
    const old = of("old", 1)
    const recent = of("recent", 3)
    const live = of("live", 4)
    const agent = of("agent", 5, { parentSessionId: "old" })
    const sent = of("sent", 6, { remoteParent: { sessionId: "x", environmentId: "other" } })

    expect(earlierConversations([old, live, agent, recent, sent], [live], "env")).toEqual([recent, old])
  })

  it("goes by the last turn, which the end of every program at once does not move", () => {
    const turn = (endedAt: number) => ({ executionId: 1, outcome: "completed" as const, summary: "", endedAt })
    const before = of("before", 9, { execution: turn(1) })
    const after = of("after", 8, { execution: turn(2) })

    expect(earlierConversations([before, after], [], "env")).toEqual([after, before])
    expect(lastSpoke(after)).toBe(2)
  })

  it("shows at most five", () => {
    const all = [1, 2, 3, 4, 5, 6].map((at) => of(`s${at}`, at))

    expect(earlierConversations(all, [], "env").map((s) => s.activeAt)).toEqual([6, 5, 4, 3, 2])
  })
})

describe("ended agents under the open conversation", () => {
  it("keeps only ended descendants of the open conversation at any depth, last active first", () => {
    const main1 = of("main1", 1)
    const main2 = of("main2", 2)
    const liveChild = of("live3", 3, { parentSessionId: "main2" })
    const endedUnderMain1 = of("e7", 9, { parentSessionId: "main1" })
    const endedUnderMain2 = of("e5", 4, { parentSessionId: "main2" })
    const endedUnderEnded = of("e6", 8, { parentSessionId: "e5" })
    const endedUnderLive = of("e8", 10, { parentSessionId: "live3" })

    const remoteEnded = of("r9", 7, {
      environmentId: "mini",
      remoteParent: { environmentId: "env", sessionId: "main2" },
    })

    const live = [main1, main2, liveChild]
    const all = [...live, endedUnderMain1, endedUnderMain2, endedUnderEnded, endedUnderLive, remoteEnded]

    expect(endedAgentsUnder(live, all, main1).map((s) => s.sessionId)).toEqual(["e7"])
    expect(endedAgentsUnder(live, all, main2).map((s) => s.sessionId)).toEqual(["e8", "e6", "r9", "e5"])
  })
})
