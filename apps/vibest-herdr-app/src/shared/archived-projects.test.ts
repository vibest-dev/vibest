import { describe, expect, it } from "vitest"

import {
  liveSessionCount,
  parseArchivedKeys,
  projectArchivePlan,
  serializeArchivedKeys,
  visibleProjectGroups,
} from "./archived-projects.ts"
import type { ProjectGroup } from "./project-groups.ts"
import type { VibestSession } from "./vibest-model.ts"

const makeSession = (
  id: string,
  terminal: string | null,
  status: VibestSession["status"] = "unknown",
): VibestSession => ({
  id,
  projectId: "prj_1",
  machine: "mac-mini",
  parentId: null,
  name: id,
  agent: "general",
  harness: "pi",
  status,
  branch: "main",
  terminal,
  lastActive: 1000,
  finished: null,
  to: [],
})

const makeGroup = (
  key: string,
  label: string,
  directory: string,
  id: string,
  machine = "local",
  sessions: readonly VibestSession[] = [],
): ProjectGroup => ({
  key,
  label,
  members: [{ machine, project: { id, machine, directory, activity: "idle", repositories: [] } }],
  tops: [],
  sessions,
  activity: "idle",
})

describe("archived-projects", () => {
  it("parses and serializes archived project keys safely", () => {
    expect(parseArchivedKeys("")).toEqual(new Set())
    expect(parseArchivedKeys("not-json")).toEqual(new Set())
    expect(parseArchivedKeys("{}")).toEqual(new Set())
    expect(parseArchivedKeys('["b","a","b",""]')).toEqual(new Set(["a", "b"]))
    expect(serializeArchivedKeys(new Set(["z", "a"]))).toBe('["a","z"]')
  })

  it("filters locally archived project groups out of the visible list", () => {
    const g1 = makeGroup("repo/alpha", "alpha", "/work/alpha", "prj_1")
    const g2 = makeGroup("repo/beta", "beta", "/work/beta", "prj_2", "mac-mini")

    expect(visibleProjectGroups([g1, g2], new Set(["repo/beta"]))).toEqual([g1])
  })

  it("plans direct force-archive when no live terminal sessions exist, and confirms when live sessions are running", () => {
    const empty = makeGroup("repo/empty", "empty", "/work/empty", "prj_0", "local", [])

    expect(liveSessionCount(empty)).toBe(0)
    expect(projectArchivePlan(empty)).toEqual({ kind: "direct", force: true })

    const deadOnly = makeGroup("repo/shop", "shop", "/work/shop", "prj_1", "mac-mini", [
      makeSession("ses_dead_1", null, "unknown"),
      makeSession("ses_dead_2", null, "idle"),
    ])

    expect(liveSessionCount(deadOnly)).toBe(0)
    expect(projectArchivePlan(deadOnly)).toEqual({ kind: "direct", force: true })

    const withLive = makeGroup("repo/live", "live", "/work/live", "prj_2", "local", [
      makeSession("ses_dead", null, "unknown"),
      makeSession("ses_live_1", "t1", "working"),
      makeSession("ses_live_2", "t2", "idle"),
    ])

    expect(liveSessionCount(withLive)).toBe(2)
    expect(projectArchivePlan(withLive)).toEqual({ kind: "confirm", liveCount: 2 })
  })
})
