import { describe, expect, it } from "vitest"

import { sessionOf } from "../fakes/vibest-mock.ts"
import { earlierConversations, lastSpoke } from "../src/earlier.ts"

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
