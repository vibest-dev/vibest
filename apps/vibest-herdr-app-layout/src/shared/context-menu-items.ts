import type { PanelFile } from "@vibest/state/panel-file"
import type { PanelTab } from "@vibest/state/panel-tabs"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { EnvironmentPlace, SessionRef } from "@vibest/state/vibest-model"

import type { StartPlace } from "./session-ui.ts"
import { MENU_ROW_H } from "./tokens.ts"

export interface ContextPlace extends EnvironmentPlace {
  readonly projectId: string
  readonly directory: string
}

export type ContextMenuAction =
  | { readonly kind: "open-new-menu"; readonly projectKey: string }
  | { readonly kind: "start-task"; readonly projectKey: string; readonly environmentId: string | null }
  | { readonly kind: "start-agent"; readonly projectKey: string; readonly place: StartPlace; readonly harness: string }
  | { readonly kind: "stop-session"; readonly session: SessionRef }
  | { readonly kind: "handoff-session"; readonly session: SessionRef }
  | { readonly kind: "archive-session"; readonly session: SessionRef }
  | { readonly kind: "pin-terminal"; readonly terminal: string; readonly pinned: boolean }
  | { readonly kind: "start-terminal"; readonly projectKey: string; readonly place: StartPlace }
  | { readonly kind: "open-space"; readonly directory: string; readonly machine: string }
  | { readonly kind: "copy-text"; readonly text: string }
  | { readonly kind: "open-finder"; readonly path: string; readonly reveal?: boolean }
  | { readonly kind: "open-file"; readonly file: PanelFile }
  | { readonly kind: "show-panel-tab"; readonly tab: PanelTab }
  | { readonly kind: "files-toggle-md" }
  | { readonly kind: "files-toggle-wrap" }
  | { readonly kind: "archive-project"; readonly projectKey: string }
  | { readonly kind: "close-project-tab"; readonly projectKey: string; readonly tabKey: string }
  | { readonly kind: "close-other-project-tabs"; readonly projectKey: string; readonly keepKey: string | null }
  | { readonly kind: "rename-tab"; readonly tabId: string }
  | { readonly kind: "close-space-tab"; readonly tabId: string }
  | { readonly kind: "close-other-space-tabs"; readonly spaceId: string; readonly keepTabId: string }
  | { readonly kind: "close-panel-tab"; readonly tab: PanelTab }
  | { readonly kind: "close-other-panel-tabs"; readonly keepTab: PanelTab }
  | { readonly kind: "close-panel-file"; readonly file: PanelFile }
  | { readonly kind: "close-other-panel-files"; readonly keepFile: PanelFile }
  | { readonly kind: "hide-right-panel" }
  | { readonly kind: "terminal-right-click"; readonly terminal: string; readonly to: "program" | "menu" }
  | { readonly kind: "park-terminal"; readonly terminal: string }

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

const CONTEXT_ROW_H = MENU_ROW_H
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

export interface ProjectContextInput {
  readonly group: ProjectGroup
  readonly closableCount: number
  readonly isMac: boolean
  readonly agent?: readonly ContextMenuItem[]
}

export const projectContextItems = (input: ProjectContextInput): ContextMenuItem[] => {
  const { group, closableCount, isMac, agent = [] } = input
  const agentEnd = agent.map((item) => item.kind).lastIndexOf("separator")
  const agentTop = agent.slice(0, Math.max(0, agentEnd))
  const primary = group.members[0] ?? null
  const localDir = group.members.find((m) => m.machine === null)?.project.project.directory || null

  const top: ContextMenuItem[] = [
    {
      kind: "action",
      id: "project-new-session",
      label: "New session…",
      icon: "plus",
      action: { kind: "open-new-menu", projectKey: group.key },
    },
  ]

  if (primary?.project.project.directory && primary.machine !== undefined) {
    top.push({
      kind: "action",
      id: "project-open-space",
      label: "Open a space here",
      icon: "terminal",
      action: { kind: "open-space", directory: primary.project.project.directory, machine: primary.machine ?? "" },
    })
  }

  const bottom: ContextMenuItem[] = []

  if (primary?.project.project.directory) {
    bottom.push({
      kind: "action",
      id: "project-copy-path",
      label: "Copy path",
      icon: "files",
      action: { kind: "copy-text", text: primary.project.project.directory },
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

  return [
    ...[top, agentTop, bottom].flatMap((part): ContextMenuItem[] =>
      part.length > 0 ? [...part, { kind: "separator" }] : [],
    ),
    ...agent
      .slice(agentEnd + 1)
      .map((item) =>
        item.kind === "action" && item.id === "ses-archive" ? { ...item, label: "Archive session" } : item,
      ),
    archiveItem,
  ]
}

export interface AgentRowInput extends SessionRef {
  readonly running: boolean
  readonly terminal: { readonly address: string; readonly pinned: boolean } | null
}

const pinItem = ({ address, pinned }: NonNullable<AgentRowInput["terminal"]>): ContextMenuItem => ({
  kind: "action",
  id: "ses-pin",
  label: pinned ? "Unpin" : "Pin",
  icon: pinned ? "pin-off" : "pin",
  action: { kind: "pin-terminal", terminal: address, pinned: !pinned },
})

export const agentRowContextItems = (input: AgentRowInput): ContextMenuItem[] => {
  const { environmentId, sessionId, running, terminal } = input
  const items: ContextMenuItem[] = []

  if (terminal !== null) items.push(pinItem(terminal))

  items.push({
    kind: "action",
    id: "ses-copy-id",
    label: "Copy session ID",
    icon: "files",
    action: { kind: "copy-text", text: sessionId },
  })

  items.push({ kind: "separator" })

  if (running) {
    items.push({
      kind: "action",
      id: "ses-handoff",
      label: "Hand off…",
      icon: "mods/vibest-start/arrow-up.svg",
      action: { kind: "handoff-session", session: { environmentId, sessionId } },
    })
    items.push({
      kind: "action",
      id: "ses-stop",
      label: "Stop session",
      icon: "square",
      action: { kind: "stop-session", session: { environmentId, sessionId } },
    })
    items.push({ kind: "separator" })
  }

  items.push({
    kind: "action",
    id: "ses-archive",
    label: "Archive",
    icon: "archive",
    action: { kind: "archive-session", session: { environmentId, sessionId } },
  })

  return items
}

export type TopbarContextTab =
  | {
      readonly kind: "session"
      readonly key: string
      readonly projectKey: string
      readonly environmentId: string
      readonly sessionId: string
      readonly closable: boolean
      readonly entry: { readonly running: boolean }
    }
  | {
      readonly kind: "space-tab"
      readonly tabId: string
      readonly spaceId: string
    }

export interface TopbarTabContextInput {
  readonly tab: TopbarContextTab
  readonly spaceTabCount: number
  readonly terminal?: AgentRowInput["terminal"]
}

export const topbarTabContextItems = (input: TopbarTabContextInput): ContextMenuItem[] => {
  const { tab, spaceTabCount, terminal = null } = input

  if (tab.kind === "space-tab") {
    const items: ContextMenuItem[] = [
      {
        kind: "action",
        id: "space-rename-tab",
        label: "Rename tab…",
        icon: "square-pen",
        action: { kind: "rename-tab", tabId: tab.tabId },
      },
      { kind: "separator" },
      ...(terminal === null ? [] : [pinItem(terminal), { kind: "separator" } as const]),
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

  const { environmentId, sessionId, entry } = tab
  const items = agentRowContextItems({ environmentId, sessionId, running: entry.running, terminal })

  if (tab.closable) {
    items.push({
      kind: "action",
      id: "ses-close-tab",
      label: "Close tab",
      icon: "x",
      action: { kind: "close-project-tab", projectKey: tab.projectKey, tabKey: tab.key },
    })
  }

  return items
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
  readonly file: PanelFile
  readonly relPath: string
  readonly isDir: boolean
  readonly isMac: boolean
}

export const fileTreeContextItems = (input: FileTreeContextInput): ContextMenuItem[] => {
  const { file, relPath, isDir, isMac } = input
  const { path: fullPath, on } = file
  const items: ContextMenuItem[] = []

  if (!isDir) {
    items.push(
      {
        kind: "action",
        id: "file-tree-open",
        label: "Open",
        icon: "file-text",
        action: { kind: "open-file", file },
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
  readonly git: boolean
  readonly isMac: boolean
}

export const fileToolbarContextItems = (input: FileToolbarContextInput): ContextMenuItem[] => {
  const { fullPath, relPath, on, isMarkdown, mdSource, hasEditor, softWrap, git, isMac } = input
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

  if (git) {
    top.push({
      kind: "action",
      id: "file-toolbar-show-changes",
      label: "Show changes",
      icon: "git-compare",
      action: { kind: "show-panel-tab", tab: "changes" },
    })
  }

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

  return top.length > 0 ? [...top, { kind: "separator" }, ...bottom] : bottom
}

export interface TerminalContextInput {
  readonly terminal: string
  readonly toProgram: boolean
  readonly parentName: string | null
  readonly spaceTabId: string | null
}

export const terminalContextItems = (input: TerminalContextInput): ContextMenuItem[] => {
  const { terminal, toProgram, parentName, spaceTabId } = input

  const items: ContextMenuItem[] = [
    toProgram
      ? {
          kind: "action",
          id: "terminal-right-click-menu",
          label: "Use this menu again",
          icon: "terminal",
          action: { kind: "terminal-right-click", terminal, to: "menu" },
        }
      : {
          kind: "action",
          id: "terminal-right-click-program",
          label: "Send right-clicks to app",
          icon: "terminal",
          action: { kind: "terminal-right-click", terminal, to: "program" },
        },
  ]

  if (parentName !== null) {
    items.push({
      kind: "action",
      id: "terminal-park",
      label: `Send back to ${parentName}`,
      icon: "terminal",
      action: { kind: "park-terminal", terminal },
    })
  }

  if (spaceTabId === null) return items

  return [
    ...items,
    { kind: "separator" },
    {
      kind: "action",
      id: "terminal-close-tab",
      label: "Close tab",
      icon: "x",
      action: { kind: "close-space-tab", tabId: spaceTabId },
    },
  ]
}
