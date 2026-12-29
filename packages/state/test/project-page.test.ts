import { expect, it } from "vitest"

import { LOCAL, MINI, mockState, sessionOf } from "../fakes/vibest-mock.ts"
import { projectGroups } from "../src/project-groups.ts"
import { projectAfterLastTab, projectTargetOn, startAmong, type StartRequest } from "../src/project-page.ts"

it("keeps the open project when its last session or native tab exits", () => {
  const live = sessionOf({ sessionId: "ses_1", address: "t1" })
  const group = { ...projectGroups(mockState(0))[0]!, tops: [live] }
  const shown = { projectKey: group.key, spaceId: "vibest-prj_1", tabId: "vibest-ses_1", session: live.session }
  const empty: typeof group = { ...group, tops: [] }
  const space = { active: true, id: shown.spaceId, tabs: [{ id: shown.tabId }] }

  expect(projectAfterLastTab(shown, [empty], [space])).toBe(empty)
  expect(projectAfterLastTab(shown, [group], [])).toBe(group)
  expect(projectAfterLastTab(shown, [group, { ...empty, key: "background" }], [space])).toBeNull()
  expect(projectAfterLastTab(shown, [empty], [{ ...space, active: false }])).toBeNull()
  expect(
    projectAfterLastTab(shown, [{ ...group, tops: [sessionOf({ sessionId: "other", address: "t1" })] }], []),
  ).toBeNull()
})

it("returns to the project when its last terminal closes, not while its space is still there", () => {
  const group = projectGroups(mockState(0))[0]!
  const shown = { projectKey: group.key, spaceId: "vibest-prj_1", tabId: "tb1", session: null }

  expect(projectAfterLastTab(shown, [group], [])).toBe(group)
  expect(projectAfterLastTab(shown, [group], [{ active: true, id: "vibest-prj_1", tabs: [] }])).toBeNull()
})

it("keeps the choice of an open start page among the computers the project is on now", () => {
  const place = (environmentId: string) => ({
    environmentId,
    label: environmentId,
    machine: undefined,
    projectId: environmentId,
    directory: "/shop",
  })

  const open: StartRequest = {
    key: "shop",
    label: "shop",
    fresh: true,
    places: [place("here")],
    environmentId: "here",
    launched: null,
    originTab: null,
  }

  const added = startAmong(open, [place("studio"), place("here")])

  expect(added).toMatchObject({ environmentId: "here", places: [{}, {}] })
  expect(startAmong({ ...added, environmentId: "studio" }, [place("here")]).environmentId).toBe("here")
})

it("opens a project on a specific computer via its remembered tab, then main live top, never a child or stopped session", () => {
  const localTop = sessionOf({ environmentId: LOCAL, sessionId: "ses_local", address: "t1", activeAt: 100 })
  const miniTop = sessionOf({ environmentId: MINI, sessionId: "ses_mini_top", address: "t2", activeAt: 10 })

  const miniChild = sessionOf({
    environmentId: MINI,
    sessionId: "ses_mini_child",
    parentSessionId: "ses_mini_top",
    address: "t3",
    activeAt: 999,
  })

  const miniStopped = sessionOf({ environmentId: MINI, sessionId: "ses_mini_stopped", address: null, activeAt: 500 })
  const base = projectGroups(mockState(0))[0]!

  const group = {
    ...base,
    tops: [localTop, miniTop, miniStopped],
    sessions: [miniChild, miniStopped, localTop, miniTop],
  }

  expect(projectTargetOn(group, { environmentId: MINI, sessionId: "ses_mini_child" }, MINI).session).toBe(miniChild)
  expect(projectTargetOn(group, { environmentId: LOCAL, sessionId: "ses_local" }, MINI).session).toBe(miniTop)
  expect(projectTargetOn(group, null, MINI).session).toBe(miniTop)
  expect(projectTargetOn({ ...group, tops: [localTop, miniStopped] }, null, MINI)).toEqual({
    session: null,
    environmentId: MINI,
    fresh: false,
  })
})
