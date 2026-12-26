import { expect, it } from "vitest"

import { mockState, sessionOf } from "../fakes/vibest-mock.ts"
import { projectGroups } from "../src/project-groups.ts"
import { projectAfterLastTab } from "../src/project-page.ts"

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
