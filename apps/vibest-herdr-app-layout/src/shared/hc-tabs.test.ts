import { MINI, mockState, projectOf, sessionOf } from "@vibest/state/fakes/vibest-mock"
import type { VibestSession } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { leadingInHc, projectGroups } from "./hc-tabs.ts"

const shownFor = (sessions: readonly VibestSession[]) =>
  leadingInHc({ ...mockState(1), projects: [projectOf({ projectId: "p1" })], sessions })

const parents = (sessions: readonly VibestSession[]) => sessions.map((s) => [s.session.sessionId, s.parent])

describe("hc tabs", () => {
  it("lets a session whose parent is on another machine lead its own tree", () => {
    const shown = shownFor([
      sessionOf({ sessionId: "root", address: "t1r" }),
      sessionOf({ sessionId: "child", parentSessionId: "root", address: "t1r" }),
      sessionOf({ sessionId: "orphan", parentSessionId: "root", environmentId: MINI, address: "mini/t1r" }),
    ])

    expect(parents(shown.sessions)).toEqual([
      ["root", null],
      ["child", "root"],
      ["orphan", null],
    ])
  })

  it("gives a tab to a session in hc whose parent has no hc terminal, and none to the parent", () => {
    const shown = shownFor([
      sessionOf({ sessionId: "root", projectId: "p1" }),
      sessionOf({ sessionId: "child", projectId: "p1", parentSessionId: "root", address: "t1r" }),
      sessionOf({ sessionId: "kept", projectId: "p1", parentSessionId: "archived", address: "t1r" }),
    ])

    expect(parents(shown.sessions)).toEqual([
      ["root", null],
      ["child", null],
      ["kept", null],
    ])
    expect(projectGroups(shown).flatMap((g) => g.tops.map((s) => s.session.sessionId))).toEqual(["child", "kept"])
  })
})
