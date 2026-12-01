import type { ArchivedProjectItem } from "./archived-projects.ts"
import type { PanelFile } from "./file-view.ts"
import type { PanelTab } from "./panel-tab-list.ts"
import type { MachineMember, ProjectGroup } from "./project-groups.ts"
import { LOCAL } from "./vibest-model.ts"

export interface ContextPlace {
  readonly machine: string
  readonly projectId: string
  readonly directory: string
}

export type ContextMenuAction =
  | { readonly kind: "open-new-menu"; readonly projectKey: string; readonly defaultMachine: string | null }
  | { readonly kind: "new-terminal"; readonly projectKey: string; readonly label: string; readonly place: ContextPlace }
  | { readonly kind: "copy-text"; readonly text: string }
  | { readonly kind: "open-finder"; readonly path: string; readonly reveal?: boolean }
  | { readonly kind: "open-file"; readonly file: PanelFile }
  | { readonly kind: "show-panel-tab"; readonly tab: PanelTab }
  | { readonly kind: "files-toggle-md" }
  | { readonly kind: "files-toggle-wrap" }
  | { readonly kind: "archive-project"; readonly projectKey: string }
  | { readonly kind: "unarchive-project"; readonly item: ArchivedProjectItem }
  | { readonly kind: "close-project-tab"; readonly projectKey: string; readonly tabKey: string }
  | { readonly kind: "close-other-project-tabs"; readonly projectKey: string; readonly keepKey: string | null }
  | { readonly kind: "rename-tab"; readonly tabId: string }
  | { readonly kind: "new-space-tab"; readonly spaceId: string }
  | { readonly kind: "close-space-tab"; readonly tabId: string }
  | { readonly kind: "close-other-space-tabs"; readonly spaceId: string; readonly keepTabId: string }
  | { readonly kind: "close-start-tab" }
  | { readonly kind: "close-panel-tab"; readonly tab: PanelTab }
  | { readonly kind: "close-other-panel-tabs"; readonly keepTab: PanelTab }
  | { readonly kind: "close-panel-file"; readonly file: PanelFile }
  | { readonly kind: "close-other-panel-files"; readonly keepFile: PanelFile }
  | { readonly kind: "hide-right-panel" }

export interface ContextMenuActionItem {
  readonly kind: "action"
  readonly id: string
  readonly label: string
  readonly icon?: string
  readonly shortcut?: string
  readonly action: ContextMenuAction
}

export interface ContextMenuSeparator {
  readonly kind: "separator"
}

export type ContextMenuItem = ContextMenuActionItem | ContextMenuSeparator

export const CONTEXT_ROW_H = 30
const SEPARATOR_H = 9
const MENU_PAD_Y = 12

export const contextMenuHeight = (items: readonly ContextMenuItem[]): number => {
  let height = MENU_PAD_Y

  for (const item of items) {
    height += item.kind === "separator" ? SEPARATOR_H : CONTEXT_ROW_H
  }

  return Math.max(MENU_PAD_Y + CONTEXT_ROW_H, height)
}

export const firstActionIndex = (items: readonly ContextMenuItem[]): number | null => {
  const index = items.findIndex((item) => item.kind === "action")

  return index >= 0 ? index : null
}

export const nextContextIndex = (
  items: readonly ContextMenuItem[],
  current: number | null,
  direction: "up" | "down",
): number | null => {
  const actions = items.flatMap((item, index) => (item.kind === "action" ? [index] : []))

  if (actions.length === 0) return null

  const at = current === null ? -1 : actions.indexOf(current)

  if (at === -1) return direction === "down" ? (actions[0] ?? null) : (actions.at(-1) ?? null)

  const next = (at + (direction === "down" ? 1 : actions.length - 1)) % actions.length

  return actions[next] ?? null
}

const memberPlace = (member: MachineMember): ContextPlace => ({
  machine: member.machine,
  projectId: member.project.id,
  directory: member.project.directory,
})

const preferredMember = (group: ProjectGroup | null | undefined, machine?: string | null): MachineMember | null => {
  if (!group || group.members.length === 0) return null

  if (machine) {
    const matched = group.members.find((m) => m.machine === machine)

    if (matched) return matched
  }

  return group.members[0] ?? null
}

export interface ProjectContextInput {
  readonly group: ProjectGroup
  readonly closableCount: number
  readonly isMac: boolean
}

export const projectContextItems = (input: ProjectContextInput): ContextMenuItem[] => {
  const { group, closableCount, isMac } = input
  const primary = group.members[0] ?? null
  const localDir = group.members.find((m) => m.machine === LOCAL)?.project.directory || null

  const top: ContextMenuItem[] = [
    {
      kind: "action",
      id: "project-new-session",
      label: "New session…",
      icon: "plus",
      action: { kind: "open-new-menu", projectKey: group.key, defaultMachine: primary?.machine ?? null },
    },
  ]

  if (primary !== null) {
    top.push({
      kind: "action",
      id: "project-new-terminal",
      label: "New terminal",
      icon: "terminal",
      action: { kind: "new-terminal", projectKey: group.key, label: group.label, place: memberPlace(primary) },
    })
  }

  const bottom: ContextMenuItem[] = []

  if (primary?.project.directory) {
    bottom.push({
      kind: "action",
      id: "project-copy-path",
      label: "Copy path",
      icon: "files",
      action: { kind: "copy-text", text: primary.project.directory },
    })
  }

  if (isMac && localDir !== null) {
    bottom.push({
      kind: "action",
      id: "project-open-finder",
      label: "Open in Finder",
      icon: "folder",
      action: { kind: "open-finder", path: localDir },
    })
  }

  if (closableCount > 0) {
    bottom.push({
      kind: "action",
      id: "project-close-extra",
      label: "Close extra tabs",
      icon: "x",
      action: { kind: "close-other-project-tabs", projectKey: group.key, keepKey: null },
    })
  }

  const archiveItem: ContextMenuItem = {
    kind: "action",
    id: "project-archive",
    label: "Archive project",
    icon: "archive",
    action: { kind: "archive-project", projectKey: group.key },
  }

  return bottom.length > 0
    ? [...top, { kind: "separator" }, ...bottom, { kind: "separator" }, archiveItem]
    : [...top, { kind: "separator" }, archiveItem]
}

export const archivedProjectContextItems = (item: ArchivedProjectItem): ContextMenuItem[] => [
  {
    kind: "action",
    id: "project-unarchive",
    label: "Restore project",
    icon: "archive",
    action: { kind: "unarchive-project", item },
  },
]

export type TopbarContextTab =
  | {
      readonly kind: "session"
      readonly key: string
      readonly projectKey: string
      readonly machine: string
      readonly sessionId: string
      readonly closable: boolean
    }
  | {
      readonly kind: "terminal"
      readonly key: string
      readonly projectKey: string
      readonly machine: string
      readonly tabId: string
    }
  | {
      readonly kind: "space-tab"
      readonly tabId: string
      readonly spaceId: string
    }
  | {
      readonly kind: "start"
    }

export interface TopbarTabContextInput {
  readonly tab: TopbarContextTab
  readonly group: ProjectGroup | null
  readonly otherClosableCount: number
  readonly spaceTabCount: number
}

export const topbarTabContextItems = (input: TopbarTabContextInput): ContextMenuItem[] => {
  const { tab, group, otherClosableCount, spaceTabCount } = input

  if (tab.kind === "start") {
    return [
      {
        kind: "action",
        id: "start-close-tab",
        label: "Close tab",
        icon: "x",
        action: { kind: "close-start-tab" },
      },
    ]
  }

  if (tab.kind === "space-tab") {
    const items: ContextMenuItem[] = [
      {
        kind: "action",
        id: "space-rename-tab",
        label: "Rename tab…",
        icon: "square-pen",
        action: { kind: "rename-tab", tabId: tab.tabId },
      },
      {
        kind: "action",
        id: "space-new-tab",
        label: "New tab",
        icon: "plus",
        action: { kind: "new-space-tab", spaceId: tab.spaceId },
      },
      { kind: "separator" },
      {
        kind: "action",
        id: "space-close-tab",
        label: "Close tab",
        icon: "x",
        action: { kind: "close-space-tab", tabId: tab.tabId },
      },
    ]

    if (spaceTabCount > 1) {
      items.push({
        kind: "action",
        id: "space-close-others",
        label: "Close other tabs",
        icon: "x",
        action: { kind: "close-other-space-tabs", spaceId: tab.spaceId, keepTabId: tab.tabId },
      })
    }

    return items
  }

  if (tab.kind === "terminal") {
    const member = preferredMember(group, tab.machine)

    const top: ContextMenuItem[] = [
      {
        kind: "action",
        id: "term-rename-tab",
        label: "Rename tab…",
        icon: "square-pen",
        action: { kind: "rename-tab", tabId: tab.tabId },
      },
    ]

    if (group !== null && member !== null) {
      top.push({
        kind: "action",
        id: "term-new-terminal",
        label: "New terminal",
        icon: "terminal",
        action: { kind: "new-terminal", projectKey: group.key, label: group.label, place: memberPlace(member) },
      })
    }

    const bottom: ContextMenuItem[] = [
      {
        kind: "action",
        id: "term-close-tab",
        label: "Close tab",
        icon: "x",
        action: { kind: "close-project-tab", projectKey: tab.projectKey, tabKey: tab.key },
      },
    ]

    if (otherClosableCount > 0) {
      bottom.push({
        kind: "action",
        id: "term-close-others",
        label: "Close other terminals",
        icon: "x",
        action: { kind: "close-other-project-tabs", projectKey: tab.projectKey, keepKey: tab.key },
      })
    }

    return [...top, { kind: "separator" }, ...bottom]
  }

  const member = preferredMember(group, tab.machine)
  const top: ContextMenuItem[] = []

  if (group !== null && member !== null) {
    top.push({
      kind: "action",
      id: "ses-new-terminal",
      label: "New terminal",
      icon: "terminal",
      action: { kind: "new-terminal", projectKey: group.key, label: group.label, place: memberPlace(member) },
    })
  }

  if (group !== null) {
    top.push({
      kind: "action",
      id: "ses-new-session",
      label: "New session…",
      icon: "plus",
      action: { kind: "open-new-menu", projectKey: group.key, defaultMachine: tab.machine },
    })
  }

  const bottom: ContextMenuItem[] = [
    {
      kind: "action",
      id: "ses-copy-id",
      label: "Copy session ID",
      icon: "files",
      action: { kind: "copy-text", text: tab.sessionId },
    },
  ]

  if (tab.closable) {
    bottom.push({
      kind: "action",
      id: "ses-close-tab",
      label: "Close tab",
      icon: "x",
      action: { kind: "close-project-tab", projectKey: tab.projectKey, tabKey: tab.key },
    })
  }

  return top.length > 0 ? [...top, { kind: "separator" }, ...bottom] : bottom
}

export type PanelTabContextTarget =
  | { readonly kind: "tab"; readonly tab: PanelTab }
  | { readonly kind: "file"; readonly file: PanelFile }

export interface PanelTabContextInput {
  readonly target: PanelTabContextTarget
  readonly totalOpenCount: number
  readonly canCloseSelf: boolean
}

export const panelTabContextItems = (input: PanelTabContextInput): ContextMenuItem[] => {
  const { target, totalOpenCount, canCloseSelf } = input
  const top: ContextMenuItem[] = []

  if (target.kind === "tab") {
    if (canCloseSelf) {
      top.push({
        kind: "action",
        id: "panel-close-tab",
        label: "Close tab",
        icon: "x",
        action: { kind: "close-panel-tab", tab: target.tab },
      })
    }

    if (totalOpenCount > 1) {
      top.push({
        kind: "action",
        id: "panel-close-others",
        label: "Close other tabs",
        icon: "x",
        action: { kind: "close-other-panel-tabs", keepTab: target.tab },
      })
    }
  } else {
    top.push({
      kind: "action",
      id: "panel-close-file",
      label: "Close tab",
      icon: "x",
      action: { kind: "close-panel-file", file: target.file },
    })

    if (totalOpenCount > 1) {
      top.push({
        kind: "action",
        id: "panel-close-other-files",
        label: "Close other tabs",
        icon: "x",
        action: { kind: "close-other-panel-files", keepFile: target.file },
      })
    }
  }

  const hide: ContextMenuItem = {
    kind: "action",
    id: "panel-hide",
    label: "Hide panel",
    icon: "panel-right",
    action: { kind: "hide-right-panel" },
  }

  return top.length > 0 ? [...top, { kind: "separator" }, hide] : [hide]
}

export interface FileTreeContextInput {
  readonly fullPath: string
  readonly relPath: string
  readonly on: string | null
  readonly isDir: boolean
  readonly isMac: boolean
}

export const fileTreeContextItems = (input: FileTreeContextInput): ContextMenuItem[] => {
  const { fullPath, relPath, on, isDir, isMac } = input
  const items: ContextMenuItem[] = []

  if (!isDir) {
    items.push(
      {
        kind: "action",
        id: "file-tree-open",
        label: "Open",
        icon: "file-text",
        action: { kind: "open-file", file: { path: fullPath, on } },
      },
      { kind: "separator" },
    )
  }

  items.push(
    {
      kind: "action",
      id: "file-tree-copy-rel",
      label: "Copy relative path",
      icon: "files",
      action: { kind: "copy-text", text: relPath },
    },
    {
      kind: "action",
      id: "file-tree-copy-full",
      label: "Copy full path",
      icon: "file-text",
      action: { kind: "copy-text", text: fullPath },
    },
  )

  if (isMac && on === null) {
    items.push({
      kind: "action",
      id: "file-tree-reveal-finder",
      label: "Reveal in Finder",
      icon: "folder",
      action: { kind: "open-finder", path: fullPath, reveal: !isDir },
    })
  }

  return items
}

export interface FileToolbarContextInput {
  readonly fullPath: string
  readonly relPath: string | null
  readonly on: string | null
  readonly isMarkdown: boolean
  readonly mdSource: boolean
  readonly hasEditor: boolean
  readonly softWrap: boolean
  readonly isMac: boolean
}

export const fileToolbarContextItems = (input: FileToolbarContextInput): ContextMenuItem[] => {
  const { fullPath, relPath, on, isMarkdown, mdSource, hasEditor, softWrap, isMac } = input
  const top: ContextMenuItem[] = []

  if (isMarkdown) {
    top.push({
      kind: "action",
      id: "file-toolbar-toggle-md",
      label: mdSource ? "Preview Markdown" : "View source",
      icon: "file-text",
      action: { kind: "files-toggle-md" },
    })
  }

  if (hasEditor) {
    top.push({
      kind: "action",
      id: "file-toolbar-toggle-wrap",
      label: softWrap ? "Disable soft wrap" : "Enable soft wrap",
      icon: "layers",
      action: { kind: "files-toggle-wrap" },
    })
  }

  top.push({
    kind: "action",
    id: "file-toolbar-show-changes",
    label: "Show changes",
    icon: "git-compare",
    action: { kind: "show-panel-tab", tab: "changes" },
  })

  const bottom: ContextMenuItem[] = []

  if (relPath !== null && relPath !== "") {
    bottom.push({
      kind: "action",
      id: "file-toolbar-copy-rel",
      label: "Copy relative path",
      icon: "files",
      action: { kind: "copy-text", text: relPath },
    })
  }

  bottom.push({
    kind: "action",
    id: "file-toolbar-copy-path",
    label: "Copy path",
    icon: "file-text",
    action: { kind: "copy-text", text: fullPath },
  })

  if (isMac && on === null) {
    bottom.push({
      kind: "action",
      id: "file-toolbar-reveal-finder",
      label: "Reveal in Finder",
      icon: "folder",
      action: { kind: "open-finder", path: fullPath, reveal: true },
    })
  }

  return [...top, { kind: "separator" }, ...bottom]
}
