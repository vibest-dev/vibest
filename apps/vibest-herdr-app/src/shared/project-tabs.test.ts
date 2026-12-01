import { describe, expect, it } from "vitest"

import {
  activateProjectTab,
  closeProjectTab,
  EMPTY_PROJECT_TABS,
  entryTabKey,
  fileTabKey,
  findProjectForSessionId,
  findProjectForTabId,
  findProjectForTerminal,
  lastActiveProjectTab,
  parseProjectTabs,
  previousProjectTab,
  projectTabAtIndex,
  projectTabList,
  pruneProjectTabs,
  serializeProjectTabs,
  type SessionTabEntry,
  sessionTabKey,
  type TerminalTabEntry,
  terminalTabKey,
} from "./project-tabs.ts"

const session = (id: string, title = id, machine = "local", topLevel = true): SessionTabEntry => ({
  kind: "session",
  machine,
  sessionId: id,
  title,
  topLevel,
})

const terminal = (
  addr: string,
  title = "Terminal",
  machine = "local",
  tabId = `vibest-term-${addr}`,
): TerminalTabEntry => ({
  kind: "terminal",
  machine,
  terminal: addr,
  tabId,
  title,
})

describe("project-tabs", () => {
  it("tracks open tabs independently per project, preserves tab order, and keeps extras after top-level sessions", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("s1", "Main"))
    state = activateProjectTab(state, "proj-a", terminal("t10", "zsh"))
    state = activateProjectTab(state, "proj-a", session("sub1", "Helper", "local", false))
    state = activateProjectTab(state, "proj-a", session("s2", "Worker"))
    state = activateProjectTab(state, "proj-b", session("b1", "API"))
    state = activateProjectTab(state, "proj-a", session("s1", "Main renamed"))

    const listA = projectTabList(state, "proj-a")
    const listB = projectTabList(state, "proj-b")

    expect(listA.entries).toEqual([
      session("s1", "Main renamed"),
      session("s2", "Worker"),
      terminal("t10", "zsh"),
      session("sub1", "Helper", "local", false),
    ])
    expect(listA.activeKey).toBe(sessionTabKey("local", "s1"))
    expect(listA.mru).toEqual([
      sessionTabKey("local", "s1"),
      sessionTabKey("local", "s2"),
      sessionTabKey("local", "sub1"),
      terminalTabKey("t10"),
    ])

    expect(listB.entries).toEqual([session("b1", "API")])
    expect(listB.activeKey).toBe(sessionTabKey("local", "b1"))
  })

  it("evicts least-recently-used non-active subagents on overflow without evicting top-level or terminal tabs", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("s1"), 4)
    state = activateProjectTab(state, "proj-a", terminal("t10", "zsh"), 4)
    state = activateProjectTab(state, "proj-a", session("sub1", "Sub 1", "local", false), 4)
    state = activateProjectTab(state, "proj-a", session("sub2", "Sub 2", "local", false), 4)
    state = activateProjectTab(state, "proj-a", session("sub1", "Sub 1", "local", false), 4)
    state = activateProjectTab(state, "proj-a", session("sub3", "Sub 3", "local", false), 4)

    expect(projectTabList(state, "proj-a").entries.map(entryTabKey)).toEqual([
      sessionTabKey("local", "s1"),
      terminalTabKey("t10"),
      sessionTabKey("local", "sub1"),
      sessionTabKey("local", "sub3"),
    ])
    expect(projectTabList(state, "proj-a").activeKey).toBe(sessionTabKey("local", "sub3"))
  })

  it("closes terminal and subagent tabs with adjacent neighbor focus, while refusing to close top-level sessions", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("s1"))
    state = activateProjectTab(state, "proj-a", terminal("t10", "zsh"))
    state = activateProjectTab(state, "proj-a", session("sub1", "Sub 1", "local", false))

    const refusedTop = closeProjectTab(state, "proj-a", sessionTabKey("local", "s1"))

    expect(refusedTop.focus).toBeNull()
    expect(projectTabList(refusedTop.next, "proj-a").entries).toHaveLength(3)

    const closedSub = closeProjectTab(state, "proj-a", sessionTabKey("local", "sub1"))

    expect(closedSub.focus).toEqual(terminal("t10", "zsh"))
    expect(projectTabList(closedSub.next, "proj-a").activeKey).toBe(terminalTabKey("t10"))

    const closedTerm = closeProjectTab(closedSub.next, "proj-a", terminalTabKey("t10"))

    expect(closedTerm.focus).toEqual(session("s1"))
    expect(projectTabList(closedTerm.next, "proj-a").activeKey).toBe(sessionTabKey("local", "s1"))
    expect(projectTabList(closedTerm.next, "proj-a").entries).toEqual([session("s1")])
  })

  it("prunes exited project terminal tabs once ready, while protecting newly spawned terminals", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("s1", "Main"))
    state = activateProjectTab(state, "proj-a", terminal("t10", "Terminal"))
    state = activateProjectTab(state, "proj-a", terminal("t11", "Terminal"))

    const whileSpawning = pruneProjectTabs(state, {
      sessions: [{ projectKey: "proj-a", machine: "local", sessionId: "s1", title: "Main", isTop: true }],
      loadedSessionMachines: new Set(["local"]),
      terminals: [{ terminal: "t10", tabId: "vibest-term-t10", title: "nvim" }],
      loadedTerminalMachines: new Set(["local"]),
      protectedTerminalKeys: new Set([terminalTabKey("t11")]),
    })

    expect(projectTabList(whileSpawning, "proj-a").entries).toEqual([
      session("s1", "Main"),
      terminal("t10", "nvim"),
      terminal("t11", "Terminal"),
    ])

    const afterExit = pruneProjectTabs(whileSpawning, {
      sessions: [{ projectKey: "proj-a", machine: "local", sessionId: "s1", title: "Main", isTop: true }],
      loadedSessionMachines: new Set(["local"]),
      terminals: [],
      loadedTerminalMachines: new Set(["local"]),
      protectedTerminalKeys: new Set(),
    })

    expect(projectTabList(afterExit, "proj-a").entries).toEqual([session("s1", "Main")])
    expect(projectTabList(afterExit, "proj-a").activeKey).toBe(sessionTabKey("local", "s1"))
  })

  it("auto-includes all live top-level sessions in stable order while preserving terminal and subagent tabs", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("s2", "Second"))
    state = activateProjectTab(state, "proj-a", terminal("t10", "zsh"))
    state = activateProjectTab(state, "proj-a", session("sub1", "Subagent", "local", false))

    const synced = pruneProjectTabs(state, {
      sessions: [
        { projectKey: "proj-a", machine: "local", sessionId: "s1", title: "First", isTop: true },
        { projectKey: "proj-a", machine: "local", sessionId: "s2", title: "Second live", isTop: true },
        { projectKey: "proj-a", machine: "mac-mini", sessionId: "r1", title: "Remote", isTop: true },
        { projectKey: "proj-a", machine: "local", sessionId: "sub1", title: "Subagent", isTop: false },
      ],
      loadedSessionMachines: new Set(["local", "mac-mini"]),
      terminals: [{ terminal: "t10", tabId: "vibest-term-t10", title: "zsh" }],
      loadedTerminalMachines: new Set(["local", "mac-mini"]),
    })

    expect(projectTabList(synced, "proj-a").entries).toEqual([
      session("s2", "Second live"),
      session("s1", "First"),
      session("r1", "Remote", "mac-mini"),
      terminal("t10", "zsh"),
      session("sub1", "Subagent", "local", false),
    ])
  })

  it("resolves MRU, 1-based lookup, and terminal/tabId project lookup helpers", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("s1"))
    state = activateProjectTab(state, "proj-a", terminal("mac-mini/t9", "zsh", "mac-mini", "vibest-term-9"))

    expect(previousProjectTab(state, "proj-a")).toEqual(session("s1"))
    expect(lastActiveProjectTab(state, "proj-a")).toEqual(terminal("mac-mini/t9", "zsh", "mac-mini", "vibest-term-9"))
    expect(projectTabAtIndex(state, "proj-a", 1)).toEqual(session("s1"))
    expect(projectTabAtIndex(state, "proj-a", 2)).toEqual(terminal("mac-mini/t9", "zsh", "mac-mini", "vibest-term-9"))
    expect(findProjectForSessionId(state, "s1")).toBe("proj-a")
    expect(findProjectForTerminal(state, "mac-mini/t9")?.projectKey).toBe("proj-a")
    expect(findProjectForTabId(state, "vibest-term-9")?.projectKey).toBe("proj-a")
  })

  it("round-trips both session and terminal entries through JSON and migrates legacy entries", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-a", session("s1", "Main"))
    state = activateProjectTab(state, "proj-a", terminal("t10", "zsh"))

    expect(parseProjectTabs(serializeProjectTabs(state))).toEqual(state)

    const legacy = JSON.stringify({
      byProject: {
        "proj-a": {
          entries: [{ machine: "local", sessionId: "s1", title: "Main", subagent: false }],
          activeKey: "local:s1",
          mru: ["local:s1"],
        },
      },
    })

    expect(parseProjectTabs(legacy)).toEqual({
      byProject: {
        "proj-a": {
          entries: [session("s1", "Main")],
          activeKey: sessionTabKey("local", "s1"),
          mru: [sessionTabKey("local", "s1")],
        },
      },
    })
  })

  it("prunes dead sessions missing from liveSessions and falls back activeKey to the remaining live tab", () => {
    let state = EMPTY_PROJECT_TABS

    state = activateProjectTab(state, "proj-agyx", session("ses_live", "main", "mac-mini"))
    state = activateProjectTab(state, "proj-agyx", session("ses_dead", "Vibest/agyx", "local"))

    const pruned = pruneProjectTabs(state, {
      sessions: [{ projectKey: "proj-agyx", machine: "mac-mini", sessionId: "ses_live", title: "main", isTop: true }],
      loadedSessionMachines: new Set(["local", "mac-mini"]),
    })

    expect(projectTabList(pruned, "proj-agyx").entries).toEqual([session("ses_live", "main", "mac-mini")])
    expect(projectTabList(pruned, "proj-agyx").activeKey).toBe(sessionTabKey("mac-mini", "ses_live"))
  })

  it("keeps file tabs across a prune and a save, and closes them like terminals", () => {
    const file = { kind: "file", machine: "local", path: "/repo/README.md", title: "README.md" } as const
    const opened = activateProjectTab(EMPTY_PROJECT_TABS, "proj", file)
    const pruned = pruneProjectTabs(opened, { sessions: [], loadedSessionMachines: new Set(["local"]) })
    const restored = parseProjectTabs(serializeProjectTabs(pruned))

    expect(projectTabList(restored, "proj").entries).toEqual([file])
    expect(projectTabList(restored, "proj").activeKey).toBe(fileTabKey("local", "/repo/README.md"))
    expect(closeProjectTab(restored, "proj", fileTabKey("local", "/repo/README.md")).next).toEqual(EMPTY_PROJECT_TABS)
  })
})
