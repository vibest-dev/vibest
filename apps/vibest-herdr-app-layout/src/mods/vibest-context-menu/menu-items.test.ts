import { LOCAL, MINI, projectOf } from "@vibest/state/fakes/vibest-mock"
import type { PanelFile } from "@vibest/state/panel-file"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { describe, expect, it } from "vitest"

import {
  agentRowContextItems,
  type ContextMenuItem,
  contextMenuHeight,
  fileToolbarContextItems,
  fileTreeContextItems,
  firstActionIndex,
  nextContextIndex,
  panelTabContextItems,
  projectContextItems,
  terminalContextItems,
  topbarTabContextItems,
} from "./menu-items.ts"

const group: ProjectGroup = {
  key: "github.com/vibest-dev/vibest",
  label: "vibest",
  name: "vibest",
  machine: null,
  members: [
    {
      environmentId: LOCAL,
      label: null,
      machine: null,
      project: projectOf({
        projectId: "prj_local",
        environmentId: LOCAL,
        directory: "/Users/me/vibest",
        repositories: [],
        archivedAt: null,
        changedAt: 0,
      }),
    },
    {
      environmentId: MINI,
      label: "mac-mini",
      machine: "hc-mini",
      project: projectOf({
        projectId: "prj_remote",
        environmentId: MINI,
        directory: "/remote/vibest",
        repositories: [],
        archivedAt: null,
        changedAt: 0,
      }),
    },
  ],
  tops: [],
  sessions: [],
}

const remoteGroup: ProjectGroup = {
  ...group,
  machine: "hc-mini",
  members: [group.members[1]!],
}

const labels = (items: readonly ContextMenuItem[]): string[] =>
  items.map((item) => (item.kind === "separator" ? "---" : item.label))

const icons = (items: readonly ContextMenuItem[]): string[] =>
  items.flatMap((item) => (item.kind !== "separator" && item.icon ? [item.icon] : []))

const expectDistinctIcons = (items: readonly ContextMenuItem[]): void => {
  const list = icons(items)

  expect(new Set(list).size).toBe(list.length)
}

describe("vibest-context-menu items", () => {
  it("builds shortened project sidebar menu items with Color submenu and distinct icons", () => {
    const macItems = projectContextItems({ group, isMac: true, color: "#22a99a" })

    expect(labels(macItems)).toEqual(["Start with a task…", "---", "Color", "Open in Finder", "---", "Archive project"])
    expect(icons(macItems)).toEqual(["plus", "folder", "circle-x"])
    expectDistinctIcons(macItems)
    expect(macItems[0]).toMatchObject({
      kind: "action",
      icon: "plus",
      action: { kind: "start-task", projectKey: group.key, environmentId: null },
    })

    const colorSub = macItems[2]

    expect(colorSub).toMatchObject({ kind: "submenu", label: "Color", dot: "#22a99a" })

    if (colorSub?.kind === "submenu") {
      expect(labels(colorSub.items)).toEqual([
        "Teal",
        "Orange",
        "Blue",
        "Violet",
        "Green",
        "Pink",
        "---",
        "Usual color",
      ])
      expect(colorSub.items[0]).toMatchObject({
        kind: "action",
        dot: "#22a99a",
        checked: true,
        action: { kind: "set-project-color", projectKey: group.key, color: "#22a99a" },
      })
      expect(colorSub.items[1]).toMatchObject({ kind: "action", dot: "#e3814f", checked: false })
      expect(colorSub.items[7]).toMatchObject({
        kind: "action",
        label: "Usual color",
        action: { kind: "set-project-color", projectKey: group.key, color: null },
      })
    }

    const linuxItems = projectContextItems({ group, isMac: false })

    expect(labels(linuxItems)).toEqual(["Start with a task…", "---", "Color", "Copy path", "---", "Archive project"])
    expect(icons(linuxItems)).toEqual(["plus", "folder", "circle-x"])
    expectDistinctIcons(linuxItems)
    expect(linuxItems[3]).toMatchObject({
      kind: "action",
      icon: "folder",
      action: { kind: "copy-text", text: "/Users/me/vibest" },
    })

    const remoteMacItems = projectContextItems({ group: remoteGroup, isMac: true })

    expect(labels(remoteMacItems)).toEqual([
      "Start with a task…",
      "---",
      "Color",
      "Copy path",
      "---",
      "Archive project",
    ])
    expect(icons(remoteMacItems)).toEqual(["plus", "folder", "circle-x"])
    expectDistinctIcons(remoteMacItems)
    expect(remoteMacItems[3]).toMatchObject({
      kind: "action",
      icon: "folder",
      action: { kind: "copy-text", text: "/remote/vibest" },
    })
  })

  it("separates session actions from project actions in one-line project menu", () => {
    const macOneLine = projectContextItems({
      group,
      isMac: true,
      soleSession: {
        key: `session:${MINI}:ses_1`,
        environmentId: MINI,
        sessionId: "ses_1",
        title: "Plan",
        running: true,
        closable: false,
        terminal: { address: "t1", pinned: false },
      },
    })

    expect(labels(macOneLine)).toEqual([
      "Rename session…",
      "Pin",
      "---",
      "Hand off…",
      "Stop session",
      "Copy session ID",
      "---",
      "Archive session",
      "---",
      "Color",
      "Open in Finder",
      "---",
      "Archive project",
    ])
    expect(macOneLine[0]).toMatchObject({
      kind: "action",
      icon: "square-pen",
      action: { kind: "rename-session", projectKey: group.key, tabKey: `session:${MINI}:ses_1`, now: "Plan" },
    })
    expectDistinctIcons(macOneLine)

    const remoteOneLine = projectContextItems({
      group: remoteGroup,
      isMac: true,
      soleSession: {
        key: `session:${MINI}:ses_1`,
        environmentId: MINI,
        sessionId: "ses_1",
        title: "Plan",
        running: true,
        closable: false,
        terminal: { address: "t1", pinned: false },
      },
    })

    expect(labels(remoteOneLine)).toEqual([
      "Rename session…",
      "Pin",
      "---",
      "Hand off…",
      "Stop session",
      "Copy session ID",
      "---",
      "Archive session",
      "---",
      "Color",
      "Copy path",
      "---",
      "Archive project",
    ])
    expect(remoteOneLine[10]).toMatchObject({
      kind: "action",
      icon: "folder",
      action: { kind: "copy-text", text: "/remote/vibest" },
    })
    expectDistinctIcons(remoteOneLine)

    const linuxStopped = projectContextItems({
      group,
      isMac: false,
      soleSession: {
        key: `session:${MINI}:ses_1`,
        environmentId: MINI,
        sessionId: "ses_1",
        title: "Plan",
        running: false,
        closable: true,
        terminal: null,
      },
    })

    expect(labels(linuxStopped)).toEqual([
      "Rename session…",
      "---",
      "Copy session ID",
      "---",
      "Archive session",
      "Close session",
      "---",
      "Color",
      "Copy path",
      "---",
      "Archive project",
    ])
    expectDistinctIcons(linuxStopped)
  })

  it("builds sidebar session row menu items with Rename…, session wording, and distinct icons", () => {
    const topLevel = topbarTabContextItems({
      tab: {
        kind: "session",
        key: `session:${MINI}:ses_1`,
        projectKey: group.key,
        environmentId: MINI,
        sessionId: "ses_1",
        title: "Lead",
        closable: false,
        entry: { running: true },
      },
      spaceTabCount: 0,
      terminal: { address: "t1", pinned: false },
    })

    expect(labels(topLevel)).toEqual([
      "Rename…",
      "Pin",
      "---",
      "Hand off…",
      "Stop session",
      "Copy session ID",
      "---",
      "Archive",
    ])
    expect(topLevel[0]).toMatchObject({
      kind: "action",
      icon: "square-pen",
      action: { kind: "rename-session", projectKey: group.key, tabKey: `session:${MINI}:ses_1`, now: "Lead" },
    })
    expectDistinctIcons(topLevel)

    const stopped = topbarTabContextItems({
      tab: {
        kind: "session",
        key: `session:${MINI}:ses_1`,
        projectKey: group.key,
        environmentId: MINI,
        sessionId: "ses_1",
        title: "Lead",
        closable: true,
        entry: { running: false },
      },
      spaceTabCount: 0,
    })

    expect(labels(stopped)).toEqual(["Rename…", "---", "Copy session ID", "---", "Archive", "Close session"])
    expectDistinctIcons(stopped)
  })

  it("builds agent card menu items across places, changes, more, and archive groups", () => {
    const unplacedHelper = agentRowContextItems({
      projectKey: group.key,
      environmentId: LOCAL,
      sessionId: "ses_kid",
      running: true,
      terminal: { address: "t-kid", pinned: false },
      hasPlace: false,
      changesTarget: {
        projectKey: group.key,
        environmentId: LOCAL,
        projectId: "prj_local",
        directory: "/Users/me/vibest",
      },
      parentName: "Lead",
    })

    expect(labels(unplacedHelper)).toEqual([
      "Look into it",
      "Open",
      "Changes",
      "---",
      "Pin",
      "---",
      "Hand off…",
      "Stop session",
      "Copy session ID",
      "---",
      "Archive",
    ])
    expectDistinctIcons(unplacedHelper)

    const placedHelper = agentRowContextItems({
      projectKey: group.key,
      environmentId: LOCAL,
      sessionId: "ses_kid",
      running: true,
      terminal: { address: "t-kid", pinned: true },
      hasPlace: true,
      changesTarget: null,
      parentName: "Lead",
    })

    expect(labels(placedHelper)).toEqual([
      "Look into it",
      "Go to it",
      "Send back to Lead",
      "---",
      "Unpin",
      "---",
      "Hand off…",
      "Stop session",
      "Copy session ID",
      "---",
      "Archive",
    ])
    expectDistinctIcons(placedHelper)
  })

  it("builds terminal row and space tab menu items with terminal wording", () => {
    const spaceMulti = topbarTabContextItems({
      tab: { kind: "space-tab", tabId: "tab-1", spaceId: "space-1" },
      spaceTabCount: 3,
    })

    expect(labels(spaceMulti)).toEqual(["Rename…", "---", "Close terminal", "Close other terminals"])
    expectDistinctIcons(spaceMulti)

    const spaceSingle = topbarTabContextItems({
      tab: { kind: "space-tab", tabId: "tab-1", spaceId: "space-1" },
      spaceTabCount: 1,
    })

    expect(labels(spaceSingle)).toEqual(["Rename…", "---", "Close terminal"])
    expectDistinctIcons(spaceSingle)

    const projectTerminal = topbarTabContextItems({
      tab: { kind: "space-tab", tabId: "tab-1", spaceId: "vibest-prj" },
      spaceTabCount: 0,
      terminal: { address: "t1", pinned: true },
    })

    expect(labels(projectTerminal)).toEqual(["Rename…", "Unpin", "---", "Close terminal"])
    expectDistinctIcons(projectTerminal)
  })

  it("builds right-panel tab and file tab menu items keeping tab wording and distinct icons", () => {
    const multiTab = panelTabContextItems({
      target: { kind: "tab", tab: "agents" },
      totalOpenCount: 2,
      canCloseSelf: true,
    })

    expect(labels(multiTab)).toEqual(["Close tab", "Close other tabs", "---", "Hide panel"])
    expectDistinctIcons(multiTab)

    expect(
      labels(
        panelTabContextItems({
          target: { kind: "tab", tab: "agents" },
          totalOpenCount: 1,
          canCloseSelf: false,
        }),
      ),
    ).toEqual(["Hide panel"])

    const fileTab = panelTabContextItems({
      target: { kind: "file", file: { path: "/tmp/a.ts", on: null } },
      totalOpenCount: 3,
      canCloseSelf: true,
    })

    expect(labels(fileTab)).toEqual(["Close tab", "Close other tabs", "---", "Hide panel"])
    expectDistinctIcons(fileTab)
  })

  it("calculates exact height and navigates enabled action and submenu items while skipping separators and disabled items", () => {
    const items = projectContextItems({ group, isMac: true })

    expect(contextMenuHeight(items)).toBe(10 + 4 * 28 + 2 * 9)
    expect(firstActionIndex(items)).toBe(0)
    expect(nextContextIndex(items, null, "down")).toBe(0)
    expect(nextContextIndex(items, null, "up")).toBe(5)
    expect(nextContextIndex(items, 0, "down")).toBe(2)
    expect(nextContextIndex(items, 2, "up")).toBe(0)
    expect(nextContextIndex(items, 2, "down")).toBe(3)
    expect(nextContextIndex(items, 3, "down")).toBe(5)
    expect(nextContextIndex(items, 5, "down")).toBe(0)

    const term = terminalContextItems({ terminal: "t1", hasSelection: false, toProgram: false, parentName: null })

    expect(firstActionIndex(term)).toBe(1)
    expect(nextContextIndex(term, null, "down")).toBe(1)
    expect(nextContextIndex(term, 2, "down")).toBe(4)
    expect(nextContextIndex(term, 4, "down")).toBe(1)
    expect(nextContextIndex(term, 1, "up")).toBe(4)
  })

  it("builds file tree context menu items for local/remote files and folders", () => {
    expect(
      labels(
        fileTreeContextItems({
          file: { path: "/repo/src/index.ts", on: null },
          relPath: "src/index.ts",
          isDir: false,
          isMac: true,
        }),
      ),
    ).toEqual(["Open", "---", "Copy relative path", "Copy full path", "Reveal in Finder"])

    expect(
      labels(
        fileTreeContextItems({
          file: { path: "/remote/src/index.ts", on: "mac-mini" },
          relPath: "src/index.ts",
          isDir: false,
          isMac: true,
        }),
      ),
    ).toEqual(["Open", "---", "Copy relative path", "Copy full path"])

    expect(
      labels(
        fileTreeContextItems({
          file: { path: "/repo/src", on: null },
          relPath: "src",
          isDir: true,
          isMac: true,
        }),
      ),
    ).toEqual(["Copy relative path", "Copy full path", "Reveal in Finder"])
  })

  it("opens a project-folder tree file with its project, so the tree keeps its root", () => {
    const file: PanelFile = { path: "/store/notes.md", on: null, project: { label: "Demo", directory: "/store" } }
    const open = fileTreeContextItems({ file, relPath: "notes.md", isDir: false, isMac: true })[0]

    expect(open?.kind === "action" && open.action).toEqual({ kind: "open-file", file })
  })

  it("builds file toolbar popup items for Markdown preview/source, code soft-wrap, and local/remote paths", () => {
    const items = fileToolbarContextItems({
      fullPath: "/repo/README.md",
      relPath: "README.md",
      on: null,
      isMarkdown: true,
      mdSource: false,
      hasEditor: false,
      softWrap: true,
      git: true,
      isMac: true,
    })

    expect(labels(items)).toEqual([
      "View source",
      "Show changes",
      "---",
      "Copy relative path",
      "Copy path",
      "Reveal in Finder",
    ])
    expect(items[1]?.kind === "action" && items[1].action).toEqual({ kind: "show-panel-changes" })

    expect(
      labels(
        fileToolbarContextItems({
          fullPath: "/repo/README.md",
          relPath: "README.md",
          on: null,
          isMarkdown: true,
          mdSource: true,
          hasEditor: true,
          softWrap: true,
          git: true,
          isMac: true,
        }),
      ),
    ).toEqual([
      "Preview Markdown",
      "Disable soft wrap",
      "Show changes",
      "---",
      "Copy relative path",
      "Copy path",
      "Reveal in Finder",
    ])

    expect(
      labels(
        fileToolbarContextItems({
          fullPath: "/remote/src/app.ts",
          relPath: null,
          on: "mac-mini",
          isMarkdown: false,
          mdSource: false,
          hasEditor: true,
          softWrap: false,
          git: true,
          isMac: true,
        }),
      ),
    ).toEqual(["Enable soft wrap", "Show changes", "---", "Copy path"])

    expect(
      labels(
        fileToolbarContextItems({
          fullPath: "/notes/cover.png",
          relPath: "cover.png",
          on: null,
          isMarkdown: false,
          mdSource: false,
          hasEditor: false,
          softWrap: false,
          git: false,
          isMac: false,
        }),
      ),
    ).toEqual(["Copy relative path", "Copy path"])
  })

  it("builds terminal right-click items with Copy/Paste/Select All and the right-click mode toggle", () => {
    const plain = terminalContextItems({
      terminal: "t1",
      hasSelection: false,
      toProgram: false,
      parentName: null,
      isMac: true,
    })

    expect(labels(plain)).toEqual(["Copy", "Paste", "Select All", "---", "Send right-clicks to app"])
    expect(icons(plain)).toEqual([])
    expect(plain[0]).toMatchObject({ kind: "action", disabled: true, shortcut: "⌘C" })
    expect(plain[4]).toMatchObject({
      kind: "action",
      action: { kind: "terminal-right-click", terminal: "t1", to: "program" },
    })

    const active = terminalContextItems({
      terminal: "t2",
      hasSelection: true,
      toProgram: true,
      parentName: "lead",
      isMac: false,
    })

    expect(labels(active)).toEqual(["Copy", "Paste", "Select All", "---", "Send back to lead", "Use this menu again"])
    expect(icons(active)).toEqual([])
    expect(active[0]).toMatchObject({ kind: "action", disabled: false, shortcut: undefined })
    expect(active[5]).toMatchObject({
      kind: "action",
      action: { kind: "terminal-right-click", terminal: "t2", to: "menu" },
    })
  })
})
