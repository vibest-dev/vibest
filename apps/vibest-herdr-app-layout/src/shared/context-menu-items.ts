import type { MachineLinkRow } from "@vibest/state/machine-links"
import type { PanelFile } from "@vibest/state/panel-file"
import type { PanelTab } from "@vibest/state/panel-tabs"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { type Hex, PROJECT_COLORS, projectMark } from "@vibest/state/project-mark"
import type { EnvironmentPlace, SessionRef } from "@vibest/state/vibest-model"

import type { ChangesTarget } from "./changes-target.ts"
import type { ActionIcon } from "./icons.ts"
import type { StartPlace } from "./session-ui.ts"
import { MENU_PAD, MENU_ROW_H } from "./tokens.ts"

export const CONTEXT_MENU_WIDTH = 210

export interface ContextPlace extends EnvironmentPlace {
  readonly projectId: string
  readonly directory: string
}

export type ContextMenuAction =
  | { readonly kind: "start-task"; readonly projectKey: string; readonly environmentId: string | null }
  | { readonly kind: "start-agent"; readonly projectKey: string; readonly place: StartPlace; readonly harness: string }
  | { readonly kind: "peek-session"; readonly terminal: string }
  | {
      readonly kind: "open-session"
      readonly session: SessionRef
      readonly projectKey: string
      readonly hasPlace: boolean
    }
  | { readonly kind: "stop-session"; readonly session: SessionRef }
  | { readonly kind: "handoff-session"; readonly session: SessionRef }
  | { readonly kind: "archive-session"; readonly session: SessionRef }
  | { readonly kind: "pin-terminal"; readonly terminal: string; readonly pinned: boolean }
  | { readonly kind: "start-terminal"; readonly projectKey: string; readonly place: StartPlace }
  | { readonly kind: "copy-text"; readonly text: string }
  | { readonly kind: "upgrade-vibest"; readonly argv: readonly string[] }
  | { readonly kind: "open-finder"; readonly path: string; readonly reveal?: boolean }
  | { readonly kind: "open-file"; readonly file: PanelFile }
  | { readonly kind: "show-panel-changes"; readonly target?: ChangesTarget }
  | { readonly kind: "files-toggle-wrap" }
  | { readonly kind: "archive-project"; readonly projectKey: string }
  | { readonly kind: "set-project-color"; readonly projectKey: string; readonly color: Hex | null }
  | { readonly kind: "rename-session"; readonly projectKey: string; readonly tabKey: string; readonly now: string }
  | { readonly kind: "close-project-tab"; readonly projectKey: string; readonly tabKey: string }
  | { readonly kind: "rename-tab"; readonly tabId: string }
  | { readonly kind: "close-space-tab"; readonly tabId: string }
  | { readonly kind: "close-other-space-tabs"; readonly spaceId: string; readonly keepTabId: string }
  | { readonly kind: "close-panel-tab"; readonly tab: PanelTab }
  | { readonly kind: "close-other-panel-tabs"; readonly keepTab: PanelTab }
  | { readonly kind: "close-panel-file"; readonly file: PanelFile }
  | { readonly kind: "close-other-panel-files"; readonly keepFile: PanelFile }
  | { readonly kind: "hide-right-panel" }
  | { readonly kind: "terminal-copy"; readonly terminal: string }
  | { readonly kind: "terminal-paste"; readonly terminal: string }
  | { readonly kind: "terminal-select-all"; readonly terminal: string }
  | { readonly kind: "terminal-right-click"; readonly terminal: string; readonly to: "program" | "menu" }
  | { readonly kind: "park-terminal"; readonly terminal: string }

export interface ContextMenuActionItem {
  readonly kind: "action"
  readonly id: string
  readonly label: string
  readonly icon?: ActionIcon
  readonly dot?: Hex
  readonly checked?: boolean
  readonly shortcut?: string
  readonly disabled?: boolean
  readonly action: ContextMenuAction
}

export interface ContextMenuSubmenuItem {
  readonly kind: "submenu"
  readonly id: string
  readonly label: string
  readonly icon?: ActionIcon
  readonly dot?: Hex
  readonly items: readonly ContextMenuItem[]
}

export interface ContextMenuSeparator {
  readonly kind: "separator"
}

export type ContextMenuItem = ContextMenuActionItem | ContextMenuSubmenuItem | ContextMenuSeparator

const CONTEXT_ROW_H = MENU_ROW_H
const SEPARATOR_H = 9
const MENU_PAD_Y = 2 * MENU_PAD + 2

const joinGroups = (groups: readonly (readonly ContextMenuItem[])[]): ContextMenuItem[] => {
  const out: ContextMenuItem[] = []

  for (const group of groups) {
    if (group.length === 0) continue

    if (out.length > 0) out.push({ kind: "separator" })

    out.push(...group)
  }

  return out
}

export const environmentContextItems = (rows: readonly MachineLinkRow[]): ContextMenuItem[] =>
  rows.flatMap(({ environmentId, name, login, upgrade }): ContextMenuItem[] => {
    if (login !== null) {
      const action = { kind: "copy-text", text: login } as const

      return [{ kind: "action", id: `login-${environmentId}`, label: `Copy login for ${name}`, action }]
    }

    if (upgrade === null) return []

    const action = { kind: "upgrade-vibest", argv: upgrade.argv } as const
    const label = `Upgrade vibest on ${upgrade.target}`

    return [{ kind: "action", id: `upgrade-${environmentId}`, label, action }]
  })

const isSelectableItem = (item: ContextMenuItem): boolean =>
  item.kind === "submenu" || (item.kind === "action" && !item.disabled)

export const contextMenuHeight = (items: readonly ContextMenuItem[]): number => {
  let height = MENU_PAD_Y

  for (const item of items) {
    height += item.kind === "separator" ? SEPARATOR_H : CONTEXT_ROW_H
  }

  return Math.max(MENU_PAD_Y + CONTEXT_ROW_H, height)
}

export const firstActionIndex = (items: readonly ContextMenuItem[]): number | null => {
  const index = items.findIndex(isSelectableItem)

  return index >= 0 ? index : null
}

export const nextContextIndex = (
  items: readonly ContextMenuItem[],
  current: number | null,
  direction: "up" | "down",
): number | null => {
  const actions = items.flatMap((item, index) => (isSelectableItem(item) ? [index] : []))

  if (actions.length === 0) return null

  const at = current === null ? -1 : actions.indexOf(current)

  if (at === -1) return direction === "down" ? (actions[0] ?? null) : (actions.at(-1) ?? null)

  const next = (at + (direction === "down" ? 1 : actions.length - 1)) % actions.length

  return actions[next] ?? null
}

export interface SoleSessionInput extends SessionRef {
  readonly key: string
  readonly title: string
  readonly running: boolean
  readonly closable: boolean
  readonly terminal: AgentRowInput["terminal"]
}

export interface ProjectContextInput {
  readonly group: ProjectGroup
  readonly isMac: boolean
  readonly color?: Hex | null
  readonly soleSession?: SoleSessionInput | null
}

const renameSessionItem = (
  projectKey: string,
  tabKey: string,
  now: string,
  inProject: boolean,
): ContextMenuActionItem => ({
  kind: "action",
  id: "ses-rename",
  label: inProject ? "Rename session…" : "Rename…",
  icon: "square-pen",
  action: { kind: "rename-session", projectKey, tabKey, now },
})

export const projectColorItems = (projectKey: string, chosen: Hex | null): ContextMenuItem[] => [
  ...PROJECT_COLORS.map(({ name, color }): ContextMenuActionItem => ({
    kind: "action",
    id: `project-color-${name.toLowerCase()}`,
    label: name,
    dot: color,
    checked: chosen === color,
    action: { kind: "set-project-color", projectKey, color },
  })),
  { kind: "separator" },
  {
    kind: "action",
    id: "project-color-usual",
    label: "Usual color",
    action: { kind: "set-project-color", projectKey, color: null },
  },
]

const pinItem = ({ address, pinned }: NonNullable<AgentRowInput["terminal"]>): ContextMenuItem => ({
  kind: "action",
  id: "ses-pin",
  label: pinned ? "Unpin" : "Pin",
  icon: pinned ? "pin-off" : "pin",
  action: { kind: "pin-terminal", terminal: address, pinned: !pinned },
})

const sessionMoreItems = (environmentId: string, sessionId: string, running: boolean): ContextMenuItem[] => [
  ...(running
    ? [
        {
          kind: "action" as const,
          id: "ses-handoff",
          label: "Hand off…",
          icon: "arrow-up",
          action: { kind: "handoff-session" as const, session: { environmentId, sessionId } },
        },
        {
          kind: "action" as const,
          id: "ses-stop",
          label: "Stop session",
          icon: "square",
          action: { kind: "stop-session" as const, session: { environmentId, sessionId } },
        },
      ]
    : []),
  {
    kind: "action" as const,
    id: "ses-copy-id",
    label: "Copy session ID",
    icon: "files",
    action: { kind: "copy-text" as const, text: sessionId },
  },
]

const archiveSessionItem = (environmentId: string, sessionId: string, inProject: boolean): ContextMenuItem => ({
  kind: "action",
  id: "ses-archive",
  label: inProject ? "Archive session" : "Archive",
  icon: "archive",
  action: { kind: "archive-session", session: { environmentId, sessionId } },
})

const closeSessionItem = (projectKey: string, tabKey: string): ContextMenuItem => ({
  kind: "action",
  id: "ses-close-tab",
  label: "Close session",
  icon: "x",
  action: { kind: "close-project-tab", projectKey, tabKey },
})

export const projectContextItems = (input: ProjectContextInput): ContextMenuItem[] => {
  const { group, isMac, color = null, soleSession = null } = input
  const localDir = group.members.find((m) => m.machine === null)?.project.project.directory || null

  const projectDir =
    localDir ?? (group.members.find((m) => m.project.project.directory)?.project.project.directory || null)

  const colorItem: ContextMenuSubmenuItem = {
    kind: "submenu",
    id: "project-color",
    label: "Color",
    dot: color ?? projectMark(group.name).color,
    items: projectColorItems(group.key, color),
  }

  const location: ContextMenuItem[] =
    isMac && localDir !== null
      ? [
          {
            kind: "action",
            id: "project-open-finder",
            label: "Open in Finder",
            icon: "folder",
            action: { kind: "open-finder", path: localDir },
          },
        ]
      : projectDir !== null
        ? [
            {
              kind: "action",
              id: "project-copy-path",
              label: "Copy path",
              icon: "folder",
              action: { kind: "copy-text", text: projectDir },
            },
          ]
        : []

  const archiveProject: ContextMenuItem = {
    kind: "action",
    id: "project-archive",
    label: "Archive project",
    icon: "circle-x",
    action: { kind: "archive-project", projectKey: group.key },
  }

  if (soleSession !== null) {
    const sessionChanges: ContextMenuItem[] = [
      renameSessionItem(group.key, soleSession.key, soleSession.title, true),
      ...(soleSession.terminal === null ? [] : [pinItem(soleSession.terminal)]),
    ]

    const more = sessionMoreItems(soleSession.environmentId, soleSession.sessionId, soleSession.running)

    const ends: ContextMenuItem[] = [
      archiveSessionItem(soleSession.environmentId, soleSession.sessionId, true),
      ...(soleSession.closable ? [closeSessionItem(group.key, soleSession.key)] : []),
      archiveProject,
    ]

    return joinGroups([sessionChanges, more, [colorItem, ...location], ends])
  }

  const start: ContextMenuItem[] = [
    {
      kind: "action",
      id: "project-new-session",
      label: "Start with a task…",
      icon: "plus",
      action: { kind: "start-task", projectKey: group.key, environmentId: null },
    },
  ]

  return joinGroups([start, [colorItem, ...location], [archiveProject]])
}

export interface AgentRowInput extends SessionRef {
  readonly projectKey: string
  readonly running: boolean
  readonly terminal: { readonly address: string; readonly pinned: boolean } | null
  readonly hasPlace?: boolean
  readonly changesTarget?: ChangesTarget | null
  readonly parentName?: string | null
}

export const agentRowContextItems = (input: AgentRowInput): ContextMenuItem[] => {
  const {
    projectKey,
    environmentId,
    sessionId,
    running,
    terminal,
    hasPlace = false,
    changesTarget = null,
    parentName = null,
  } = input

  const places: ContextMenuItem[] = []

  if (terminal !== null) {
    places.push(
      {
        kind: "action",
        id: "agent-look",
        label: "Look into it",
        icon: "search",
        action: { kind: "peek-session", terminal: terminal.address },
      },
      {
        kind: "action",
        id: "agent-open",
        label: hasPlace ? "Go to it" : "Open",
        icon: "terminal",
        action: {
          kind: "open-session",
          session: { environmentId, sessionId },
          projectKey,
          hasPlace,
        },
      },
    )
  }

  if (changesTarget !== null) {
    places.push({
      kind: "action",
      id: "agent-changes",
      label: "Changes",
      icon: "git-compare",
      action: { kind: "show-panel-changes", target: changesTarget },
    })
  }

  if (terminal !== null && hasPlace && parentName !== null) {
    places.push({
      kind: "action",
      id: "agent-send-back",
      label: `Send back to ${parentName}`,
      icon: "layers",
      action: { kind: "park-terminal", terminal: terminal.address },
    })
  }

  const changes: ContextMenuItem[] = terminal === null ? [] : [pinItem(terminal)]
  const more = sessionMoreItems(environmentId, sessionId, running)
  const ends: ContextMenuItem[] = [archiveSessionItem(environmentId, sessionId, false)]

  return joinGroups([places, changes, more, ends])
}

export type TopbarContextTab =
  | {
      readonly kind: "session"
      readonly key: string
      readonly projectKey: string
      readonly environmentId: string
      readonly sessionId: string
      readonly title: string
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
    const changes: ContextMenuItem[] = [
      {
        kind: "action",
        id: "space-rename-tab",
        label: "Rename…",
        icon: "square-pen",
        action: { kind: "rename-tab", tabId: tab.tabId },
      },
      ...(terminal === null ? [] : [pinItem(terminal)]),
    ]

    const ends: ContextMenuItem[] = [
      {
        kind: "action",
        id: "space-close-tab",
        label: "Close terminal",
        icon: "x",
        action: { kind: "close-space-tab", tabId: tab.tabId },
      },
      ...(spaceTabCount > 1
        ? [
            {
              kind: "action" as const,
              id: "space-close-others",
              label: "Close other terminals",
              icon: "circle-x",
              action: { kind: "close-other-space-tabs" as const, spaceId: tab.spaceId, keepTabId: tab.tabId },
            },
          ]
        : []),
    ]

    return joinGroups([changes, ends])
  }

  const { environmentId, sessionId, entry } = tab

  const changes: ContextMenuItem[] = [
    renameSessionItem(tab.projectKey, tab.key, tab.title, false),
    ...(terminal === null ? [] : [pinItem(terminal)]),
  ]

  const more = sessionMoreItems(environmentId, sessionId, entry.running)

  const ends: ContextMenuItem[] = [
    archiveSessionItem(environmentId, sessionId, false),
    ...(tab.closable ? [closeSessionItem(tab.projectKey, tab.key)] : []),
  ]

  return joinGroups([changes, more, ends])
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
        icon: "circle-x",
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
        icon: "circle-x",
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

  return joinGroups([top, [hide]])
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
  readonly hasEditor: boolean
  readonly softWrap: boolean
  readonly git: boolean
  readonly isMac: boolean
}

export const fileToolbarContextItems = (input: FileToolbarContextInput): ContextMenuItem[] => {
  const { fullPath, relPath, on, hasEditor, softWrap, git, isMac } = input
  const top: ContextMenuItem[] = []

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
      action: { kind: "show-panel-changes" },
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
  readonly hasSelection: boolean
  readonly toProgram: boolean
  readonly parentName: string | null
  readonly isMac?: boolean
}

export const terminalContextItems = (input: TerminalContextInput): ContextMenuItem[] => {
  const { terminal, hasSelection, toProgram, parentName, isMac = false } = input

  const edit: ContextMenuItem[] = [
    {
      kind: "action",
      id: "terminal-copy",
      label: "Copy",
      shortcut: isMac ? "⌘C" : undefined,
      disabled: !hasSelection,
      action: { kind: "terminal-copy", terminal },
    },
    {
      kind: "action",
      id: "terminal-paste",
      label: "Paste",
      shortcut: isMac ? "⌘V" : undefined,
      action: { kind: "terminal-paste", terminal },
    },
    {
      kind: "action",
      id: "terminal-select-all",
      label: "Select All",
      shortcut: isMac ? "⌘A" : undefined,
      action: { kind: "terminal-select-all", terminal },
    },
  ]

  const extra: ContextMenuItem[] = []

  if (parentName !== null) {
    extra.push({
      kind: "action",
      id: "terminal-park",
      label: `Send back to ${parentName}`,
      action: { kind: "park-terminal", terminal },
    })
  }

  extra.push(
    toProgram
      ? {
          kind: "action",
          id: "terminal-right-click-menu",
          label: "Use this menu again",
          action: { kind: "terminal-right-click", terminal, to: "menu" },
        }
      : {
          kind: "action",
          id: "terminal-right-click-program",
          label: "Send right-clicks to app",
          action: { kind: "terminal-right-click", terminal, to: "program" },
        },
  )

  return joinGroups([edit, extra])
}
