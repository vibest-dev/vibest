import { describe, expect, it } from "vitest"

import {
  type ArchivedProjectItem,
  daemonArchivedItem,
  mergeArchivedItems,
  parseArchivedKeys,
  partitionProjectGroups,
  serializeArchivedKeys,
} from "./archived-projects.ts"
import type { ProjectGroup } from "./project-groups.ts"

const makeGroup = (key: string, label: string, directory: string, id: string, machine = "local"): ProjectGroup => ({
  key,
  label,
  members: [{ machine, project: { id, machine, directory, activity: "idle", repositories: [] } }],
  tops: [],
  sessions: [],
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
})
