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
  items.flatMap((item) => (item.kind === "action" && item.icon ? [item.icon] : []))

const expectDistinctIcons = (items: readonly ContextMenuItem[]): void => {
  const list = icons(items)

  expect(new Set(list).size).toBe(list.length)
}

describe("vibest-context-menu items", () => {
  it("builds shortened project sidebar menu items with distinct icons", () => {
    const macItems = projectContextItems({ group, isMac: true })

    expect(labels(macItems)).toEqual(["Start with a task…", "---", "Open in Finder", "---", "Archive project"])
    expect(icons(macItems)).toEqual(["plus", "folder", "circle-x"])
    expect(macItems[0]).toMatchObject({
      kind: "action",
      icon: "plus",
      action: { kind: "start-task", projectKey: group.key, environmentId: null },
    })

    const linuxItems = projectContextItems({ group, isMac: false })

    expect(labels(linuxItems)).toEqual(["Start with a task…", "---", "Copy path", "---", "Archive project"])
    expect(icons(linuxItems)).toEqual(["plus", "files", "circle-x"])
    expect(linuxItems[2]).toMatchObject({
      kind: "action",
      icon: "files",
      action: { kind: "copy-text", text: "/Users/me/vibest" },
    })

    const remoteMacItems = projectContextItems({ group: remoteGroup, isMac: true })

    expect(labels(remoteMacItems)).toEqual(["Start with a task…", "---", "Copy path", "---", "Archive project"])
    expect(icons(remoteMacItems)).toEqual(["plus", "files", "circle-x"])
    expect(remoteMacItems[2]).toMatchObject({
      kind: "action",
      icon: "files",
      action: { kind: "copy-text", text: "/remote/vibest" },
    })
  })

  it("combines one-line project menu without Start with a task… and groups Pin with Finder or Copy path and Archives together", () => {
    const macOneLine = projectContextItems({
      group,
      isMac: true,
      soleSession: {
        key: `session:${MINI}:ses_1`,
        environmentId: MINI,
        sessionId: "ses_1",
        running: true,
        closable: false,
        terminal: { address: "t1", pinned: false },
      },
    })

    expect(labels(macOneLine)).toEqual([
      "Pin",
      "Open in Finder",
      "---",
      "Hand off…",
      "Stop session",
      "Copy session ID",
      "---",
      "Archive session",
      "Archive project",
    ])
    expectDistinctIcons(macOneLine)

    const remoteOneLine = projectContextItems({
      group: remoteGroup,
      isMac: true,
      soleSession: {
        key: `session:${MINI}:ses_1`,
        environmentId: MINI,
        sessionId: "ses_1",
        running: true,
        closable: false,
        terminal: { address: "t1", pinned: false },
      },
    })

    expect(labels(remoteOneLine)).toEqual([
      "Pin",
      "Copy path",
      "---",
      "Hand off…",
      "Stop session",
      "Copy session ID",
      "---",
      "Archive session",
      "Archive project",
    ])
    expect(remoteOneLine[1]).toMatchObject({
      kind: "action",
      icon: "files",
      action: { kind: "copy-text", text: "/remote/vibest" },
    })

    const linuxStopped = projectContextItems({
      group,
      isMac: false,
      soleSession: {
        key: `session:${MINI}:ses_1`,
        environmentId: MINI,
        sessionId: "ses_1",
        running: false,
        closable: true,
        terminal: null,
      },
    })

    expect(labels(linuxStopped)).toEqual([
      "Copy path",
      "---",
      "Copy session ID",
      "---",
      "Archive session",
      "Close session",
      "Archive project",
    ])
  })

  it("builds sidebar session row menu items with session wording and distinct icons", () => {
    const topLevel = topbarTabContextItems({
      tab: {
        kind: "session",
        key: `session:${MINI}:ses_1`,
        projectKey: group.key,
        environmentId: MINI,
        sessionId: "ses_1",
        closable: false,
        entry: { running: true },
      },
      spaceTabCount: 0,
      terminal: { address: "t1", pinned: false },
    })

    expect(labels(topLevel)).toEqual(["Pin", "---", "Hand off…", "Stop session", "Copy session ID", "---", "Archive"])
    expectDistinctIcons(topLevel)

    const stopped = topbarTabContextItems({
      tab: {
        kind: "session",
        key: `session:${MINI}:ses_1`,
        projectKey: group.key,
        environmentId: MINI,
        sessionId: "ses_1",
        closable: true,
        entry: { running: false },
      },
      spaceTabCount: 0,
    })

    expect(labels(stopped)).toEqual(["Copy session ID", "---", "Archive", "Close session"])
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

  it("calculates exact height and navigates enabled action items while skipping separators and disabled items", () => {
    const items = projectContextItems({ group, isMac: true })

    expect(contextMenuHeight(items)).toBe(10 + 3 * 28 + 2 * 9)
    expect(firstActionIndex(items)).toBe(0)
    expect(nextContextIndex(items, null, "down")).toBe(0)
    expect(nextContextIndex(items, null, "up")).toBe(4)
    expect(nextContextIndex(items, 0, "down")).toBe(2)
    expect(nextContextIndex(items, 2, "up")).toBe(0)
    expect(nextContextIndex(items, 2, "down")).toBe(4)
    expect(nextContextIndex(items, 4, "down")).toBe(0)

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
