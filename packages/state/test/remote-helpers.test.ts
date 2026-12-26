import { describe, expect, it } from "vitest"

import { LOCAL, MINI, mockState, projectOf, sessionOf } from "../fakes/vibest-mock.ts"
import { agentTree, projectGroups, withRemoteHelpers } from "../src/project-groups.ts"

const repositories = [{ path: "/a/b", identity: "github.com/o/r" }]

const starter = sessionOf({ sessionId: "a" })

const helper = sessionOf({
  sessionId: "b",
  environmentId: MINI,
  remoteParent: { environmentId: LOCAL, sessionId: "a" },
})

const state = (sessions: (typeof starter)[]) => ({
  ...mockState(0),
  projects: [projectOf({ repositories }), projectOf({ environmentId: MINI, repositories })],
  sessions,
})

describe("a helper of another computer", () => {
  it("is under its starter", () => {
    const [group] = projectGroups(withRemoteHelpers(state([starter, helper])))

    expect(group!.tops.map((s) => s.session.sessionId)).toEqual(["a"])
    expect(agentTree(group!.sessions, group!.tops[0]!.session).map((r) => r.session.session.sessionId)).toEqual(["b"])
  })

  it("keeps its own tab when the starter is not listed", () => {
    expect(projectGroups(withRemoteHelpers(state([helper])))[0]!.tops).toHaveLength(1)
  })
})
