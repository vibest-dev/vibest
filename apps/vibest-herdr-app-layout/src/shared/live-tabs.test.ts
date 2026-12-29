import { environmentOf, LOCAL, MINI, projectOf, sessionOf } from "@vibest/state/fakes/vibest-mock"
import { projectGroups } from "@vibest/state/project-groups"
import { EMPTY_PROJECT_TABS, projectTabList, sessionTabKey } from "@vibest/state/project-tabs"
import { sidebarRows } from "@vibest/state/sidebar-rows"
import type { VibestState } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { projectLiveTabs, renameLiveProjectTab } from "./live-tabs.ts"

describe("renameLiveProjectTab", () => {
  it("renames a newly discovered remote session without activating its tab first", () => {
    const remote = sessionOf({
      environmentId: MINI,
      sessionId: "ses_remote",
      projectId: "prj_remote",
      title: "Build",
      harness: "pi",
      address: "mini/t1",
    })

    const state: VibestState = {
      note: "",
      localEnvironmentId: LOCAL,
      localKind: null,
      environments: [environmentOf(MINI, "mac-mini", "connected")],
      projects: [
        projectOf({
          environmentId: MINI,
          projectId: "prj_remote",
          directory: "/remote/shop",
          repositories: [{ path: "/", identity: "github.com/acme/shop" }],
        }),
      ],
      sessions: [remote],
    }

    const groups = projectGroups(state)
    const projectKey = groups[0]!.key
    const tabKey = sessionTabKey(remote.session)
    const live = { groups, pendingEnvironments: new Set<string>(), downEnvironments: new Set<string>() }

    expect(projectTabList(EMPTY_PROJECT_TABS, projectKey).entries).toEqual([])

    const renamed = renameLiveProjectTab(EMPTY_PROJECT_TABS, live, projectKey, tabKey, "Mini deploy")

    expect(renamed).not.toBeNull()
    expect(projectTabList(renamed!, projectKey).entries[0]).toMatchObject({
      environmentId: MINI,
      sessionId: "ses_remote",
      title: "Build",
      name: "Mini deploy",
    })

    const afterRefresh = projectLiveTabs(renamed!, live)

    expect(projectTabList(afterRefresh, projectKey).entries[0]).toMatchObject({ name: "Mini deploy" })

    const rows = sidebarRows({
      state,
      groups,
      tabs: afterRefresh,
      foldedProjects: [],
      terminals: [],
      pinnedTerminals: new Set(),
      selected: null,
    })

    expect(rows.projects[0]?.kind === "project" && rows.projects[0].loneAgent?.title).toBe("Mini deploy")

    const cleared = renameLiveProjectTab(afterRefresh, live, projectKey, tabKey, "")

    expect(cleared).not.toBeNull()
    expect(projectTabList(cleared!, projectKey).entries[0]?.name).toBeUndefined()
    expect(renameLiveProjectTab(cleared!, live, projectKey, tabKey, "")).toBeNull()
  })
})
