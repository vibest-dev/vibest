import { expect, it } from "vitest"

import { LOCAL, mockState, sessionOf } from "../fakes/vibest-mock.ts"
import { projectGroups } from "../src/project-groups.ts"
import { awaitedTop, followedTop, projectAfterLastTab, type StartRequest } from "../src/project-page.ts"
import type { VibestSession } from "../src/vibest-model.ts"

it("keeps the open project on its start page when its last session or native tab exits", () => {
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

it.each(["only this conversation", "another conversation too"])(
  "stays with a conversation handed to another program in a project with %s",
  (project) => {
    const now = (address: string | null) => sessionOf({ sessionId: "ses_1", address })
    const other = sessionOf({ sessionId: "ses_2", address: "t2" })
    const others = project === "only this conversation" ? [] : [other]
    const base = projectGroups(mockState(0))[0]!
    const groupWith = (...tops: VibestSession[]) => ({ ...base, tops: [...others, ...tops] })
    const shown = { projectKey: base.key, spaceId: "vibest-prj_1", tabId: "vibest-ses_1", session: now("t1").session }
    const spaceWith = (...tabs: string[]) => ({ id: shown.spaceId, active: true, tabs: tabs.map((id) => ({ id })) })
    const left = others.length === 0 ? [] : [spaceWith("vibest-ses_2")]

    expect(projectAfterLastTab(shown, [groupWith(now("t1"))], [spaceWith("vibest-ses_2", shown.tabId)])).toBeNull()

    const between = groupWith(now(null))

    expect(projectAfterLastTab(shown, [between], left)).toBe(between)

    const start: StartRequest = {
      key: base.key,
      label: base.label,
      fresh: false,
      places: [],
      environmentId: LOCAL,
      launched: null,
      awaited: shown.session,
      originTab: null,
    }

    const back = now("t3")

    expect(followedTop(between, start)?.address).toBeNull()
    expect(followedTop(groupWith(back), start)).toBe(back)
    expect(awaitedTop(groupWith(), start)).toBeNull()
    expect(followedTop(groupWith(), start)).toBe(others[0] ?? null)
    expect(followedTop(groupWith(back), { ...start, fresh: true })).toBeNull()
  },
)
