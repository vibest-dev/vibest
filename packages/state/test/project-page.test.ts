import { expect, it } from "vitest"

import { mockState, sessionOf } from "../fakes/vibest-mock.ts"
import { projectGroups } from "../src/project-groups.ts"
import { projectAfterLastTab, startAmong, type StartRequest } from "../src/project-page.ts"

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
