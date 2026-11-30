import { describe, expect, it } from "vitest"

import {
  activateEntry,
  closeEntry,
  EMPTY_WORKING_SET,
  entryAtIndex,
  entryKey,
  parseWorkingSet,
  previousEntry,
  pruneWorkingSet,
  serializeWorkingSet,
  sessionEntryKey,
  type SessionWorkingEntry,
  shouldRecordEntry,
  tabEntryKey,
  type TabWorkingEntry,
} from "./working-set.ts"

const session = (
  id: string,
  title = id,
  machine = "local",
  projectKey = "repo:vibest",
  projectLabel = "vibest",
): SessionWorkingEntry => ({
  kind: "session",
  machine,
  sessionId: id,
  title,
  projectKey,
  projectLabel,
})

const tab = (id: string, title = id, spaceId = "sp1"): TabWorkingEntry => ({
  kind: "tab",
  tabId: id,
  spaceId,
  title,
})

describe("working-set", () => {
  it("appends new entries and preserves existing position when focusing an already-open tab", () => {
    let ws = EMPTY_WORKING_SET

    ws = activateEntry(ws, session("s1", "Coordinator"))
    ws = activateEntry(ws, tab("tb1", "shell"))
    ws = activateEntry(ws, session("s2", "Worker"))

    expect(ws.entries.map(entryKey)).toEqual([
      sessionEntryKey("local", "s1"),
      tabEntryKey("tb1"),
      sessionEntryKey("local", "s2"),
    ])
    expect(ws.activeKey).toBe(sessionEntryKey("local", "s2"))
    expect(ws.mru).toEqual([sessionEntryKey("local", "s2"), tabEntryKey("tb1"), sessionEntryKey("local", "s1")])

    ws = activateEntry(ws, session("s1", "Coordinator renamed"))

    expect(ws.entries.map(entryKey)).toEqual([
      sessionEntryKey("local", "s1"),
      tabEntryKey("tb1"),
      sessionEntryKey("local", "s2"),
    ])
    expect(ws.entries[0]?.title).toBe("Coordinator renamed")
    expect(ws.activeKey).toBe(sessionEntryKey("local", "s1"))
    expect(ws.mru).toEqual([sessionEntryKey("local", "s1"), sessionEntryKey("local", "s2"), tabEntryKey("tb1")])
  })

  it("evicts the oldest non-active entry when exceeding the cap", () => {
    let ws = EMPTY_WORKING_SET

    ws = activateEntry(ws, session("s1"), 3)
    ws = activateEntry(ws, session("s2"), 3)
    ws = activateEntry(ws, session("s3"), 3)
    ws = activateEntry(ws, session("s1"), 3)
    ws = activateEntry(ws, session("s4"), 3)

    expect(ws.entries.map(entryKey)).toEqual([
      sessionEntryKey("local", "s1"),
      sessionEntryKey("local", "s3"),
      sessionEntryKey("local", "s4"),
    ])
    expect(ws.activeKey).toBe(sessionEntryKey("local", "s4"))
  })

  it("focuses the right neighbor when closing an active tab, or left neighbor for the last tab", () => {
    let ws = EMPTY_WORKING_SET

    ws = activateEntry(ws, session("s1"))
    ws = activateEntry(ws, tab("tb1"))
    ws = activateEntry(ws, session("s2"))
    ws = activateEntry(ws, session("s1"))

    const closedFirst = closeEntry(ws, sessionEntryKey("local", "s1"))

    expect(closedFirst.focus).toEqual(tab("tb1"))
    expect(closedFirst.next.activeKey).toBe(tabEntryKey("tb1"))
    expect(closedFirst.next.entries.map(entryKey)).toEqual([tabEntryKey("tb1"), sessionEntryKey("local", "s2")])

    const activatedLast = activateEntry(closedFirst.next, session("s2"))
    const closedLast = closeEntry(activatedLast, sessionEntryKey("local", "s2"))

    expect(closedLast.focus).toEqual(tab("tb1"))
    expect(closedLast.next.activeKey).toBe(tabEntryKey("tb1"))

    const closedOnly = closeEntry(closedLast.next, tabEntryKey("tb1"))

    expect(closedOnly.focus).toBeNull()
    expect(closedOnly.next).toEqual(EMPTY_WORKING_SET)
  })

  it("keeps the active tab unchanged when closing an inactive tab", () => {
    let ws = EMPTY_WORKING_SET

    ws = activateEntry(ws, session("s1"))
    ws = activateEntry(ws, session("s2"))
    ws = activateEntry(ws, session("s3"))

    const closed = closeEntry(ws, sessionEntryKey("local", "s1"))

    expect(closed.focus).toBeNull()
    expect(closed.next.activeKey).toBe(sessionEntryKey("local", "s3"))
    expect(closed.next.entries.map(entryKey)).toEqual([sessionEntryKey("local", "s2"), sessionEntryKey("local", "s3")])
  })

  it("picks the previously active entry from MRU for ctrl-tab and supports 1-based lookup", () => {
    let ws = EMPTY_WORKING_SET

    expect(previousEntry(ws)).toBeNull()

    ws = activateEntry(ws, session("s1"))

    expect(previousEntry(ws)).toBeNull()

    ws = activateEntry(ws, tab("tb1"))
    ws = activateEntry(ws, session("s2"))
    ws = activateEntry(ws, session("s1"))

    expect(previousEntry(ws)).toEqual(session("s2"))
    expect(entryAtIndex(ws, 1)).toEqual(session("s1"))
    expect(entryAtIndex(ws, 2)).toEqual(tab("tb1"))
    expect(entryAtIndex(ws, 3)).toEqual(session("s2"))
    expect(entryAtIndex(ws, 0)).toBeNull()
    expect(entryAtIndex(ws, 4)).toBeNull()
  })

  it("never wipes persisted sessions or tabs before their feed has loaded", () => {
    let ws = EMPTY_WORKING_SET

    ws = activateEntry(ws, session("s1", "Local", "local"))
    ws = activateEntry(ws, session("r1", "Remote", "box"))
    ws = activateEntry(ws, tab("tb1", "Shell"))

    const beforeLoad = pruneWorkingSet(ws, {
      sessions: [],
      loadedSessionMachines: new Set(),
      tabs: [],
      loadedTabMachines: new Set(),
      localMachine: "local",
    })

    expect(beforeLoad.entries.map(entryKey)).toEqual([
      sessionEntryKey("local", "s1"),
      sessionEntryKey("box", "r1"),
      tabEntryKey("tb1"),
    ])

    const afterLocalOnly = pruneWorkingSet(ws, {
      sessions: [],
      loadedSessionMachines: new Set(["local"]),
      tabs: [{ tabId: "tb1", spaceId: "sp2", title: "Renamed shell" }],
      loadedTabMachines: new Set(["local"]),
      localMachine: "local",
    })

    expect(afterLocalOnly.entries).toEqual([
      session("r1", "Remote", "box"),
      { kind: "tab", tabId: "tb1", spaceId: "sp2", title: "Renamed shell" },
    ])
  })

  it("prunes ended sessions and closed tabs once loaded and refreshes live metadata", () => {
    let ws = EMPTY_WORKING_SET

    ws = activateEntry(ws, session("s1", "Old title", "local", "old-key", "old-label"))
    ws = activateEntry(ws, session("s2", "Ended", "local"))
    ws = activateEntry(ws, tab("tb1", "Gone"))

    const pruned = pruneWorkingSet(ws, {
      sessions: [
        {
          machine: "local",
          sessionId: "s1",
          title: "Fresh title",
          projectKey: "repo:vibest",
          projectLabel: "vibest",
        },
      ],
      loadedSessionMachines: new Set(["local"]),
      tabs: [],
      loadedTabMachines: new Set(["local"]),
      localMachine: "local",
    })

    expect(pruned.entries).toEqual([session("s1", "Fresh title", "local", "repo:vibest", "vibest")])
    expect(pruned.activeKey).toBe(sessionEntryKey("local", "s1"))
  })

  it("round-trips through JSON serialization and safely ignores malformed input", () => {
    let ws = EMPTY_WORKING_SET

    ws = activateEntry(ws, session("s1", "Coordinator"))
    ws = activateEntry(ws, tab("tb1", "api"))

    expect(parseWorkingSet(serializeWorkingSet(ws))).toEqual(ws)
    expect(parseWorkingSet(null)).toEqual(EMPTY_WORKING_SET)
    expect(parseWorkingSet("{bad json")).toEqual(EMPTY_WORKING_SET)
    expect(parseWorkingSet(JSON.stringify({ entries: [{ kind: "unknown" }] }))).toEqual(EMPTY_WORKING_SET)
  })

  it("upgrades a regular tab entry in place to its Vibest session when the feed loads", () => {
    let ws = EMPTY_WORKING_SET

    ws = activateEntry(ws, session("s1", "Local"))
    ws = activateEntry(ws, tab("mac-mini/tb59", "vibest", "mac-mini/sp1"))
    ws = activateEntry(ws, tab("tb2", "shell", "sp2"))
    ws = activateEntry(ws, tab("mac-mini/tb59", "vibest", "mac-mini/sp1"))

    const remoteMeta = {
      machine: "mac-mini",
      sessionId: "ses_e646",
      title: "main",
      projectKey: "github.com/vibest-dev/vibest",
      projectLabel: "vibest",
    }

    const reconciled = pruneWorkingSet(ws, {
      sessions: [
        { machine: "local", sessionId: "s1", title: "Local", projectKey: "repo:vibest", projectLabel: "vibest" },
        remoteMeta,
      ],
      loadedSessionMachines: new Set(["local", "mac-mini"]),
      tabs: [
        { tabId: "mac-mini/tb59", spaceId: "mac-mini/sp1", title: "vibest" },
        { tabId: "tb2", spaceId: "sp2", title: "shell" },
      ],
      loadedTabMachines: new Set(["local", "mac-mini"]),
      localMachine: "local",
      tabSessions: new Map([["mac-mini/tb59", [remoteMeta]]]),
    })

    expect(reconciled.entries).toEqual([
      session("s1", "Local"),
      session("ses_e646", "main", "mac-mini", "github.com/vibest-dev/vibest", "vibest"),
      tab("tb2", "shell", "sp2"),
    ])
    expect(reconciled.activeKey).toBe(sessionEntryKey("mac-mini", "ses_e646"))
    expect(reconciled.mru).toEqual([
      sessionEntryKey("mac-mini", "ses_e646"),
      tabEntryKey("tb2"),
      sessionEntryKey("local", "s1"),
    ])
  })

  it("deduplicates persisted tab and session entries for the same terminal while preserving activeKey and MRU", () => {
    const remoteSession = session("ses_e646", "main", "mac-mini", "github.com/vibest-dev/vibest", "vibest")
    const otherSession = session("s1", "Local")
    const dupTab = tab("mac-mini/tb59", "vibest", "mac-mini/sp1")

    const remoteMeta = {
      machine: "mac-mini",
      sessionId: "ses_e646",
      title: "main",
      projectKey: "github.com/vibest-dev/vibest",
      projectLabel: "vibest",
    }

    const localMeta = {
      machine: "local",
      sessionId: "s1",
      title: "Local",
      projectKey: "repo:vibest",
      projectLabel: "vibest",
    }

    const withTabAfter = {
      entries: [remoteSession, otherSession, dupTab],
      activeKey: tabEntryKey("mac-mini/tb59"),
      mru: [tabEntryKey("mac-mini/tb59"), sessionEntryKey("local", "s1"), sessionEntryKey("mac-mini", "ses_e646")],
    }

    const healedAfter = pruneWorkingSet(withTabAfter, {
      sessions: [remoteMeta, localMeta],
      loadedSessionMachines: new Set(["local", "mac-mini"]),
      tabs: [{ tabId: "mac-mini/tb59", spaceId: "mac-mini/sp1", title: "vibest" }],
      loadedTabMachines: new Set(["local", "mac-mini"]),
      localMachine: "local",
      tabSessions: new Map([["mac-mini/tb59", [remoteMeta]]]),
    })

    expect(healedAfter.entries).toEqual([remoteSession, otherSession])
    expect(healedAfter.activeKey).toBe(sessionEntryKey("mac-mini", "ses_e646"))
    expect(healedAfter.mru).toEqual([sessionEntryKey("mac-mini", "ses_e646"), sessionEntryKey("local", "s1")])

    const withTabBefore = {
      entries: [dupTab, otherSession, remoteSession],
      activeKey: sessionEntryKey("mac-mini", "ses_e646"),
      mru: [sessionEntryKey("mac-mini", "ses_e646"), tabEntryKey("mac-mini/tb59"), sessionEntryKey("local", "s1")],
    }

    const healedBefore = pruneWorkingSet(withTabBefore, {
      sessions: [remoteMeta, localMeta],
      loadedSessionMachines: new Set(["local", "mac-mini"]),
      tabs: [{ tabId: "mac-mini/tb59", spaceId: "mac-mini/sp1", title: "vibest" }],
      loadedTabMachines: new Set(["local", "mac-mini"]),
      localMachine: "local",
      tabSessions: new Map([["mac-mini/tb59", [remoteMeta]]]),
    })

    expect(healedBefore.entries).toEqual([otherSession, remoteSession])
    expect(healedBefore.activeKey).toBe(sessionEntryKey("mac-mini", "ses_e646"))
    expect(healedBefore.mru).toEqual([sessionEntryKey("mac-mini", "ses_e646"), sessionEntryKey("local", "s1")])
  })

  it("blocks premature regular tab recording until that machine Vibest feed has settled", () => {
    const localTab = tab("tb1", "shell", "sp1")
    const remoteTab = tab("mac-mini/tb59", "vibest", "mac-mini/sp1")
    const remoteSession = session("ses_e646", "main", "mac-mini")

    expect(shouldRecordEntry(localTab, new Set(), "local")).toBe(false)
    expect(shouldRecordEntry(remoteTab, new Set(["local"]), "local")).toBe(false)
    expect(shouldRecordEntry(remoteSession, new Set(), "local")).toBe(true)

    expect(shouldRecordEntry(localTab, new Set(["local"]), "local")).toBe(true)
    expect(shouldRecordEntry(remoteTab, new Set(["local", "mac-mini"]), "local")).toBe(true)
  })
})
