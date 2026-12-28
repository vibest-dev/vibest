import { nextTarget } from "@vibest/state/changes"
import { MINI, projectOf, sessionOf } from "@vibest/state/fakes/vibest-mock"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { type ProjectTabsState, sessionTabKey } from "@vibest/state/project-tabs"
import { placeIn } from "@vibest/state/worktrees"
import { expect, it } from "vitest"

import { lastSelection, resolveSelection } from "../../shared/focus-target.ts"

it("keeps the target, and so the chosen file, while the shown terminal is not matched to its session", () => {
  const web = (address: string | null): ProjectGroup => {
    const shown = sessionOf({
      sessionId: "ses_shown",
      environmentId: MINI,
      directory: "/wt/shown",
      activeAt: 1,
      address,
    })

    const newer = sessionOf({ sessionId: "ses_newer", environmentId: MINI, directory: "/wt/newer", activeAt: 2 })

    return {
      key: "web",
      label: "web",
      name: "web",
      machine: null,
      members: [
        {
          environmentId: MINI,
          label: "mini",
          machine: "mini",
          project: projectOf({ environmentId: MINI, directory: "/repo" }),
        },
      ],
      tops: [shown, newer],
      sessions: [shown, newer],
    }
  }

  const activeKey = sessionTabKey({ environmentId: MINI, sessionId: "ses_shown" })
  const tabs: ProjectTabsState = { byProject: { web: { entries: [], activeKey, mru: [] } } }

  const other: ProjectGroup = {
    key: "other",
    label: "other",
    name: "other",
    machine: null,
    members: [],
    tops: [],
    sessions: [],
  }

  const follow = (before: ReturnType<typeof nextTarget>, address: string | null) => {
    const groups = [other, web(address)]
    const chosen = resolveSelection(groups, new Set(["term_1"])) ?? lastSelection(groups, ["web"], tabs)

    return nextTarget(before, placeIn(chosen!, null, undefined), new Map())
  }

  const first = follow(null, "term_1")

  expect(first?.place.wanted).toBe("/wt/shown")
  expect(follow(first, null)).toBe(first)
})
