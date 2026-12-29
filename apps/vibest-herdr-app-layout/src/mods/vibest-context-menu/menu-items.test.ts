import { LOCAL, MINI, projectOf } from "@vibest/state/fakes/vibest-mock"
import type { PanelFile } from "@vibest/state/panel-file"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { describe, expect, it } from "vitest"

import {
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

const labels = (items: readonly ContextMenuItem[]): string[] =>
  items.map((item) => (item.kind === "separator" ? "---" : item.label))

describe("vibest-context-menu items", () => {
  it("builds project sidebar menu items with macOS Finder, closable extra tabs, and archive action", () => {
    const macItems = projectContextItems({ group, closableCount: 2, isMac: true })

    expect(labels(macItems)).toEqual([
      "Start with a task…",
      "Open a space here",
      "---",
      "Copy path",
      "Open in Finder",
      "Close extra tabs",
      "---",
      "Archive project",
    ])
    expect(macItems[0]).toMatchObject({
      kind: "action",
      icon: "square-pen",
      action: { kind: "start-task", projectKey: group.key, environmentId: null },
    })

    expect(labels(projectContextItems({ group, closableCount: 0, isMac: false }))).toEqual([
      "Start with a task…",
      "Open a space here",
      "---",
      "Copy path",
      "---",
      "Archive project",
    ])
  })

  it("builds session tab menu items for top-level vs closable subagent tabs", () => {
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
    })

    expect(labels(topLevel)).toEqual(["Copy session ID", "---", "Hand off…", "Stop session", "---", "Archive"])

    expect(labels(projectContextItems({ group, closableCount: 0, isMac: false, agent: topLevel }))).toEqual([
      "Start with a task…",
      "Open a space here",
      "---",
      "Copy session ID",
      "---",
      "Hand off…",
      "Stop session",
      "---",
      "Copy path",
      "---",
      "Archive session",
      "Archive project",
    ])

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

    expect(labels(stopped)).toEqual(["Copy session ID", "---", "Archive", "Close tab"])

    const subagent = topbarTabContextItems({
      tab: {
        kind: "session",
        key: `session:${LOCAL}:ses_2`,
        projectKey: group.key,
        environmentId: LOCAL,
        sessionId: "ses_2",
        closable: true,
        entry: { running: true },
      },
      spaceTabCount: 0,
    })

    expect(labels(subagent)).toEqual([
      "Copy session ID",
      "---",
      "Hand off…",
      "Stop session",
      "---",
      "Archive",
      "Close tab",
    ])
  })

  it("builds space tab menu items", () => {
    const spaceMulti = topbarTabContextItems({
      tab: { kind: "space-tab", tabId: "tab-1", spaceId: "space-1" },
      spaceTabCount: 3,
    })

    expect(labels(spaceMulti)).toEqual(["Rename tab…", "---", "Close tab", "Close other tabs"])

    const spaceSingle = topbarTabContextItems({
      tab: { kind: "space-tab", tabId: "tab-1", spaceId: "space-1" },
      spaceTabCount: 1,
    })

    expect(labels(spaceSingle)).toEqual(["Rename tab…", "---", "Close tab"])

    const projectTerminal = topbarTabContextItems({
      tab: { kind: "space-tab", tabId: "tab-1", spaceId: "vibest-prj" },
      spaceTabCount: 0,
      terminal: { address: "t1", pinned: true },
    })

    expect(labels(projectTerminal)).toEqual(["Rename tab…", "---", "Unpin", "---", "Close tab"])
  })

  it("builds right-panel tab and file tab menu items", () => {
    expect(
      labels(
        panelTabContextItems({
          target: { kind: "tab", tab: "agents" },
          totalOpenCount: 2,
          canCloseSelf: true,
        }),
      ),
    ).toEqual(["Close tab", "Close other tabs", "---", "Hide panel"])

    expect(
      labels(
        panelTabContextItems({
          target: { kind: "tab", tab: "agents" },
          totalOpenCount: 1,
          canCloseSelf: false,
        }),
      ),
    ).toEqual(["Hide panel"])

    expect(
      labels(
        panelTabContextItems({
          target: { kind: "file", file: { path: "/tmp/a.ts", on: null } },
          totalOpenCount: 3,
          canCloseSelf: true,
        }),
      ),
    ).toEqual(["Close tab", "Close other tabs", "---", "Hide panel"])
  })

  it("calculates exact height and navigates action items while skipping separators", () => {
    const items = projectContextItems({ group, closableCount: 0, isMac: false })

    expect(contextMenuHeight(items)).toBe(12 + 4 * 30 + 2 * 9)
    expect(firstActionIndex(items)).toBe(0)
    expect(nextContextIndex(items, null, "down")).toBe(0)
    expect(nextContextIndex(items, null, "up")).toBe(5)
    expect(nextContextIndex(items, 1, "down")).toBe(3)
    expect(nextContextIndex(items, 3, "up")).toBe(1)
    expect(nextContextIndex(items, 3, "down")).toBe(5)
    expect(nextContextIndex(items, 5, "down")).toBe(0)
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

  it("builds terminal right-click items without split, and closes only a space tab", () => {
    expect(
      labels(terminalContextItems({ terminal: "t1", toProgram: false, parentName: null, spaceTabId: "tab-1" })),
    ).toEqual(["Send right-clicks to app", "---", "Close tab"])

    expect(
      labels(terminalContextItems({ terminal: "t2", toProgram: true, parentName: "lead", spaceTabId: null })),
    ).toEqual(["Use this menu again", "Send back to lead"])
  })
})
