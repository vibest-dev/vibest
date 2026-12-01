import { describe, expect, it } from "vitest"

import type { ProjectGroup } from "../../shared/project-groups.ts"
import {
  archivedProjectContextItems,
  type ContextMenuItem,
  contextMenuHeight,
  fileToolbarContextItems,
  fileTreeContextItems,
  firstActionIndex,
  nextContextIndex,
  panelTabContextItems,
  projectContextItems,
  topbarTabContextItems,
} from "./menu-items.ts"

const group: ProjectGroup = {
  key: "github.com/vibest-dev/vibest",
  label: "vibest",
  members: [
    {
      machine: "local",
      project: { id: "prj_local", machine: "local", directory: "/Users/me/vibest", activity: "idle", repositories: [] },
    },
    {
      machine: "mac-mini",
      project: {
        id: "prj_remote",
        machine: "mac-mini",
        directory: "/remote/vibest",
        activity: "working",
        repositories: [],
      },
    },
  ],
  tops: [],
  sessions: [],
  activity: "working",
}

const labels = (items: readonly ContextMenuItem[]): string[] =>
  items.map((item) => (item.kind === "separator" ? "---" : item.label))

describe("vibest-context-menu items", () => {
  it("builds project sidebar menu items with macOS Finder, closable extra tabs, and archive action", () => {
    expect(labels(projectContextItems({ group, closableCount: 2, isMac: true }))).toEqual([
      "New session…",
      "New terminal",
      "---",
      "Copy path",
      "Open in Finder",
      "Close extra tabs",
      "---",
      "Archive project",
    ])

    expect(labels(projectContextItems({ group, closableCount: 0, isMac: false }))).toEqual([
      "New session…",
      "New terminal",
      "---",
      "Copy path",
      "---",
      "Archive project",
    ])

    expect(
      labels(
        archivedProjectContextItems({
          key: group.key,
          label: group.label,
          directory: "/Users/me/vibest",
          machine: "local",
          projectId: "prj_local",
          source: "daemon",
          archivedAt: 1700000000,
        }),
      ),
    ).toEqual(["Restore project"])
  })

  it("builds session tab menu items for top-level vs closable subagent tabs", () => {
    const topLevel = topbarTabContextItems({
      tab: {
        kind: "session",
        key: "session:mac-mini:ses_1",
        projectKey: group.key,
        machine: "mac-mini",
        sessionId: "ses_1",
        closable: false,
      },
      group,
      otherClosableCount: 0,
      spaceTabCount: 0,
    })

    expect(labels(topLevel)).toEqual(["New terminal", "New session…", "---", "Copy session ID"])

    const subagent = topbarTabContextItems({
      tab: {
        kind: "session",
        key: "session:local:ses_2",
        projectKey: group.key,
        machine: "local",
        sessionId: "ses_2",
        closable: true,
      },
      group,
      otherClosableCount: 0,
      spaceTabCount: 0,
    })

    expect(labels(subagent)).toEqual(["New terminal", "New session…", "---", "Copy session ID", "Close tab"])
  })

  it("builds project terminal tab menu items with optional close other terminals", () => {
    const single = topbarTabContextItems({
      tab: {
        kind: "terminal",
        key: "terminal:t1",
        projectKey: group.key,
        machine: "local",
        tabId: "vibest:term-1",
      },
      group,
      otherClosableCount: 0,
      spaceTabCount: 0,
    })

    expect(labels(single)).toEqual(["Rename tab…", "New terminal", "---", "Close tab"])

    const multi = topbarTabContextItems({
      tab: {
        kind: "terminal",
        key: "terminal:t1",
        projectKey: group.key,
        machine: "local",
        tabId: "vibest:term-1",
      },
      group,
      otherClosableCount: 2,
      spaceTabCount: 0,
    })

    expect(labels(multi)).toEqual(["Rename tab…", "New terminal", "---", "Close tab", "Close other terminals"])
  })

  it("builds space tab and start tab menu items", () => {
    const spaceMulti = topbarTabContextItems({
      tab: { kind: "space-tab", tabId: "tab-1", spaceId: "space-1" },
      group: null,
      otherClosableCount: 0,
      spaceTabCount: 3,
    })

    expect(labels(spaceMulti)).toEqual(["Rename tab…", "New tab", "---", "Close tab", "Close other tabs"])

    const spaceSingle = topbarTabContextItems({
      tab: { kind: "space-tab", tabId: "tab-1", spaceId: "space-1" },
      group: null,
      otherClosableCount: 0,
      spaceTabCount: 1,
    })

    expect(labels(spaceSingle)).toEqual(["Rename tab…", "New tab", "---", "Close tab"])

    const startTab = topbarTabContextItems({
      tab: { kind: "start" },
      group: null,
      otherClosableCount: 0,
      spaceTabCount: 0,
    })

    expect(labels(startTab)).toEqual(["Close tab"])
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
          fullPath: "/repo/src/index.ts",
          relPath: "src/index.ts",
          on: null,
          isDir: false,
          isMac: true,
        }),
      ),
    ).toEqual(["Open", "---", "Copy relative path", "Copy full path", "Reveal in Finder"])

    expect(
      labels(
        fileTreeContextItems({
          fullPath: "/remote/src/index.ts",
          relPath: "src/index.ts",
          on: "mac-mini",
          isDir: false,
          isMac: true,
        }),
      ),
    ).toEqual(["Open", "---", "Copy relative path", "Copy full path"])

    expect(
      labels(
        fileTreeContextItems({
          fullPath: "/repo/src",
          relPath: "src",
          on: null,
          isDir: true,
          isMac: true,
        }),
      ),
    ).toEqual(["Copy relative path", "Copy full path", "Reveal in Finder"])
  })

  it("builds file toolbar popup items for Markdown preview/source, code soft-wrap, and local/remote paths", () => {
    expect(
      labels(
        fileToolbarContextItems({
          fullPath: "/repo/README.md",
          relPath: "README.md",
          on: null,
          isMarkdown: true,
          mdSource: false,
          hasEditor: false,
          softWrap: true,
          isMac: true,
        }),
      ),
    ).toEqual(["View source", "Show changes", "---", "Copy relative path", "Copy path", "Reveal in Finder"])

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
          isMac: true,
        }),
      ),
    ).toEqual(["Enable soft wrap", "Show changes", "---", "Copy path"])
  })
})
