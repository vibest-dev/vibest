import { describe, expect, it } from "vitest"

import {
  type ArchivedProjectItem,
  daemonArchivedItem,
  liveSessionCount,
  mergeArchivedItems,
  parseArchivedKeys,
  partitionProjectGroups,
  projectArchivePlan,
  serializeArchivedKeys,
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

  it("partitions project groups into visible and localArchived items", () => {
    const g1 = makeGroup("repo/alpha", "alpha", "/work/alpha", "prj_1")
    const g2 = makeGroup("repo/beta", "beta", "/work/beta", "prj_2", "mac-mini")
    const result = partitionProjectGroups([g1, g2], new Set(["repo/beta"]))

    expect(result.visible).toEqual([g1])
    expect(result.localArchived).toEqual([
      {
        key: "repo/beta",
        label: "beta",
        directory: "/work/beta",
        machine: "mac-mini",
        projectId: "prj_2",
        source: "local",
        archivedAt: null,
      },
    ])
  })

  it("merges local and daemon archived items, preferring daemon entries, deduplicating, and sorting by label", () => {
    const localItems: ArchivedProjectItem[] = [
      {
        key: "repo/zeta",
        label: "zeta",
        directory: "/work/zeta",
        machine: "local",
        projectId: "prj_z",
        source: "local",
        archivedAt: null,
      },
      {
        key: "repo/alpha",
        label: "alpha",
        directory: "/work/alpha/",
        machine: "local",
        projectId: "prj_a",
        source: "local",
        archivedAt: null,
      },
    ]

    const daemonItems: ArchivedProjectItem[] = [
      daemonArchivedItem({ id: "prj_a", directory: "/work/alpha", archivedAt: 1700000000 }, "local"),
      daemonArchivedItem({ id: "prj_b", directory: "/remote/beta", archivedAt: 1700000100 }, "mac-mini"),
    ]

    expect(mergeArchivedItems(localItems, daemonItems)).toEqual([
      {
        key: "local:prj_a",
        label: "alpha",
        directory: "/work/alpha",
        machine: "local",
        projectId: "prj_a",
        source: "daemon",
        archivedAt: 1700000000,
      },
      {
        key: "mac-mini:prj_b",
        label: "beta",
        directory: "/remote/beta",
        machine: "mac-mini",
        projectId: "prj_b",
        source: "daemon",
        archivedAt: 1700000100,
      },
      {
        key: "repo/zeta",
        label: "zeta",
        directory: "/work/zeta",
        machine: "local",
        projectId: "prj_z",
        source: "local",
        archivedAt: null,
      },
    ])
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
