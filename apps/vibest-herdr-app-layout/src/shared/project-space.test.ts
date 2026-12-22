import { mockState, LOCAL, MINI, sessionOf } from "@vibest/state/fakes/vibest-mock"
import { projectGroups } from "@vibest/state/project-groups"
import { describe, expect, it } from "vitest"

import {
  isProjectSpace,
  isProjectTab,
  moveCommand,
  nativeTabTitle,
  opensByPeek,
  type PeekedSession,
  projectSpace,
  spaceUpkeep,
  tabSessionRef,
  viewBelowHub,
} from "./project-space.ts"

describe("project space", () => {
  it("knows a project's space, the old shared space and the session tabs on any machine", () => {
    expect(projectSpace("prj_01af")).toBe("vibest-prj_01af")
    expect(isProjectSpace("vibest-prj_01af")).toBe(true)
    expect(isProjectSpace("mac-mini/vibest-prj_01af")).toBe(true)
    expect(isProjectSpace("vibest-projects")).toBe(true)
    expect(isProjectSpace("mac-mini/vibest-projects")).toBe(true)
    expect(isProjectSpace("sp123")).toBe(false)
    expect(isProjectTab("mac-mini/vibest-01af")).toBe(true)
    expect(isProjectTab("tb123")).toBe(false)
    expect(isProjectTab(null)).toBe(false)
  })

  it("finds the project or the plain space under the Attention and Automation pages", () => {
    const plain = { id: "sp123", active: true }
    const project = { id: "mac-mini/vibest-prj_a", active: true }

    expect(viewBelowHub(null, [{ ...project, active: false }, plain])).toBe("space")
    expect(viewBelowHub(null, [{ ...plain, active: false }, project])).toBe("project")
    expect(viewBelowHub("env:prj_a", [plain])).toBe("project")
  })

  it("moves session terminals out of the old shared space and closes it once empty", () => {
    const session = { terminal: "t1", projectId: "prj_a", title: "Fix login", projectLabel: "app" }
    const old = { id: "vibest-projects", name: "vibest-projects", tabs: [{ id: "tb1", name: "app" }] }

    expect(spaceUpkeep([old], [{ tab: "tb1", terminal: "t1" }], [session])).toEqual([{ kind: "move", terminal: "t1" }])
    expect(spaceUpkeep([old], [{ tab: "tb1", terminal: "t9" }], [session])).toEqual([])
    expect(spaceUpkeep([old], [], [session])).toEqual([{ kind: "close-space", id: "vibest-projects" }])
  })

  it("names a project space after the project and its tabs after the sessions, once", () => {
    const space = {
      id: "mac-mini/vibest-prj_a",
      name: "repo",
      tabs: [
        { id: "mac-mini/vibest-ses_1", name: "1" },
        { id: "mac-mini/vibest-ses_2", name: "Review" },
      ],
    }

    const panes = [
      { tab: "mac-mini/vibest-ses_1", terminal: "mac-mini/t1" },
      { tab: "mac-mini/vibest-ses_2", terminal: "mac-mini/t2" },
    ]

    const sessions = [
      { terminal: "mac-mini/t1", projectId: "prj_a", title: "Fix login", projectLabel: "app" },
      { terminal: "mac-mini/t2", projectId: "prj_a", title: "Review", projectLabel: "app" },
    ]

    expect(spaceUpkeep([space], panes, sessions)).toEqual([
      { kind: "rename-space", id: "mac-mini/vibest-prj_a", name: "app" },
      { kind: "rename-tab", id: "mac-mini/vibest-ses_1", name: "Fix login" },
    ])
    expect(
      spaceUpkeep(
        [{ ...space, name: "app", tabs: [{ id: "mac-mini/vibest-ses_1", name: "Fix login" }] }],
        panes,
        sessions,
      ),
    ).toEqual([])
  })

  it("names matching root tabs by harness in Herdr's Go to picker", () => {
    const pi = sessionOf({ title: "Vibest/shop", harness: "pi" })
    const grok = sessionOf({ title: "Vibest/shop", harness: "grok", sessionId: "ses_2" })

    expect(nativeTabTitle(pi, [pi, grok])).toBe("Pi · Vibest/shop")
    expect(nativeTabTitle(grok, [pi, grok])).toBe("Grok · Vibest/shop")
    expect(nativeTabTitle(pi, [pi])).toBe("Vibest/shop")
  })

  it("names a tab only from sessions on its own machine, so screens that see different peers agree", () => {
    const pi = sessionOf({ title: "Vibest/shop", harness: "pi" })
    const peer = sessionOf({ title: "Vibest/shop", harness: "grok", sessionId: "ses_2", environmentId: MINI })

    expect(nativeTabTitle(pi, [pi, peer])).toBe("Vibest/shop")
  })

  it("keeps a shell in a plain space before moving its last pane into a project", () => {
    const source = { id: "sp1", folder: "/home/me", tabs: [{ panes: 1 }] }

    expect(moveCommand(source, "t1")).toEqual(["tab.new", { space: "sp1", folder: "/home/me", focus: false }])

    for (const tabs of [[{ panes: 1 }, { panes: 1 }], [{ panes: 2 }]]) {
      expect(moveCommand({ ...source, tabs }, "t1")).toEqual(["terminal.park", { terminal: "t1" }])
    }

    expect(moveCommand({ ...source, id: "vibest-projects" }, "t1")).toEqual(["terminal.park", { terminal: "t1" }])
  })

  it("leaves a session terminal in a person's own space alone", () => {
    const own = { id: "sp1", name: "work", tabs: [{ id: "tb1", name: "shell" }] }

    expect(
      spaceUpkeep(
        [own],
        [{ tab: "tb1", terminal: "t1" }],
        [{ terminal: "t1", projectId: "prj_a", title: "Main", projectLabel: "app" }],
      ),
    ).toEqual([])
  })

  it("peeks a session with no pane or a subagent in its own runtime-placed tab, and focuses any other pane", () => {
    const sub = { sessionId: "ses_2", projectId: "prj_a", parent: "ses_1" }
    const root: PeekedSession = { sessionId: "ses_1", projectId: "prj_a", parent: null }

    expect(opensByPeek(undefined, undefined, sub)).toBe(true)
    expect(opensByPeek(undefined, undefined, root)).toBe(true)
    expect(opensByPeek({ tab: "mac-mini/vibest-ses_2", terminal: "t2" }, "mac-mini/vibest-prj_a", sub)).toBe(true)
    expect(opensByPeek({ tab: "vibest-ses_1", terminal: "t1" }, "vibest-prj_a", root)).toBe(false)
    expect(opensByPeek({ tab: "tb7", terminal: "t2" }, "sp1", sub)).toBe(false)
  })

  it("reads the session of a tab, whose remote id carries its machine", () => {
    const groups = projectGroups(mockState(0))
    expect(tabSessionRef("vibest-ses_1", groups)).toEqual({ environmentId: LOCAL, sessionId: "ses_1" })
    expect(tabSessionRef("mini-hc/vibest-ses_1", groups)).toEqual({ environmentId: MINI, sessionId: "ses_1" })
    expect(tabSessionRef("mac-mini/vibest-ses_1", groups)).toBeNull()
    expect(tabSessionRef("mac-mini/tb1", groups)).toBeNull()
  })
})
