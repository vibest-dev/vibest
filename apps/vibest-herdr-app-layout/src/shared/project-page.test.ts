import { LOCAL, mockState, projectOf, sessionOf } from "@vibest/state/fakes/vibest-mock"
import { projectGroups } from "@vibest/state/project-groups"
import { closeStartPage, type StartRequest } from "@vibest/state/project-page"
import { expect, it } from "vitest"

import { resolveSelection } from "./focus-target.ts"
import { PROJECT_HOME } from "./layout-tree.ts"
import { ProjectPage } from "./project-page.ts"

it.each(["New session", "Overview"])("Go to selects Grok in shop from docs %s", (from) => {
  const sessions = ["pi", "grok"].map((harness) =>
    sessionOf({ projectId: "shop", sessionId: harness, harness, address: harness }),
  )

  const groups = projectGroups({
    ...mockState(1),
    projects: ["shop", "docs"].map((projectId) => projectOf({ projectId, directory: `/${projectId}` })),
    sessions,
  })

  const docs = groups[1]!
  const page = new ProjectPage()

  let start: StartRequest | null = {
    key: docs.key,
    label: "docs",
    fresh: false,
    places: [],
    environmentId: LOCAL,
    launched: null,
    originTab: "pi",
  }

  let homeKey: string | null = null

  expect(page.sync("pi", start, homeKey)?.child).toBe("start")

  if (from === "Overview") {
    closeStartPage(groups, start, {
      setStart: (value) => {
        start = value
      },
      restore: () => expect.unreachable(),
      overview: (group) => {
        homeKey = group.key
      },
    })
    expect(start).toBeNull()
    expect(page.sync("pi", start, homeKey)).toEqual({ key: docs.key, child: PROJECT_HOME, start: null })
  }

  expect(page.sync("grok", start, homeKey)).toBeNull()
  expect(resolveSelection(groups, new Set(["grok"]))?.top).toBe(sessions[1])
})
