import type { AsyncContext } from "gpui-kit"
import { exec, openOverlay, run, setShared, shared, spaces, window } from "herdr"

import {
  type ContextMenuAction,
  type ContextMenuItem,
  contextMenuHeight,
  type FileToolbarContextInput,
  fileToolbarContextItems,
  type FileTreeContextInput,
  fileTreeContextItems,
  type PanelTabContextTarget,
  panelTabContextItems,
  projectContextItems,
  replySelectionItems,
  type TopbarContextTab,
  topbarTabContextItems,
} from "./context-menu-items.ts"
import { openFiles, sameFile, setOpenFiles, setShownFile, shownFile } from "./file-view.ts"
import { findNode, RIGHT_PANEL, RIGHT_STACK } from "./layout-tree.ts"
import { liveLayout } from "./live-layout.ts"
import { closeTab } from "./panel-tab-list.ts"
import {
  closePanelFile,
  FILE_CHILD,
  openPanelTabs,
  setOpenPanelTabs,
  shownPanelTab,
  showPanelFile,
  showPanelTab,
} from "./panel-tabs.ts"
import type { ProjectGroup } from "./project-groups.ts"
import { readProjectTabs } from "./project-tabs-store.ts"
import { entryTabKey, isClosableEntry, projectTabList } from "./project-tabs.ts"
import {
  archiveProjectSession,
  closeCurrentProjectTab,
  openProjectNewMenu,
  showTabs,
  stopProjectSession,
} from "./session-ui.ts"
import { LOCAL, type VibestSession } from "./vibest-model.ts"
import { SIGNAL } from "./view-state-slots.ts"

const CONTEXT_ACTION_KEY = SIGNAL.contextAction
const FILES_ACTION_KEY = SIGNAL.filesAction
const QUOTE_ACTION_KEY = SIGNAL.quoteAction
const ARCHIVE_ACTION_KEY = SIGNAL.projectArchiveAction
const MENU_WIDTH = 210

export interface MenuPlace {
  readonly x: number
  readonly y: number
}

export const openContextMenu = (items: readonly ContextMenuItem[], at: MenuPlace | null = null): void => {
  if (items.length === 0) return

  openOverlay({
    mod: "vibest-context-menu",
    kind: "popup",
    width: MENU_WIDTH,
    height: contextMenuHeight(items),
    at: at ?? "pointer",
    props: { items },
  })
}

export const openProjectContextMenu = (group: ProjectGroup): void => {
  const list = projectTabList(readProjectTabs(), group.key)
  const closableCount = list.entries.filter(isClosableEntry).length
  const isMac = window()?.platform === "macos"

  openContextMenu(projectContextItems({ group, closableCount, isMac }))
}

export interface ProjectArchiveAction {
  readonly kind: "archive-project"
  readonly projectKey: string
}

export const consumeProjectArchiveAction = (): ProjectArchiveAction | null => {
  const raw = shared(ARCHIVE_ACTION_KEY)

  if (!raw) return null

  setShared(ARCHIVE_ACTION_KEY, null)

  try {
    const parsed: ProjectArchiveAction | null = JSON.parse(String(raw))

    if (parsed && parsed.kind === "archive-project") return parsed

    return null
  } catch {
    return null
  }
}

export const openTopbarTabContextMenu = (tab: TopbarContextTab, spaceTabCount = 0): void => {
  openContextMenu(topbarTabContextItems({ tab, spaceTabCount }))
}

export const openPanelTabContextMenu = (target: PanelTabContextTarget): void => {
  const openTabs = openPanelTabs()
  const files = openFiles()
  const totalOpenCount = openTabs.length + files.length
  const canCloseSelf = target.kind === "file" || openTabs.length > 1

  openContextMenu(panelTabContextItems({ target, totalOpenCount, canCloseSelf }))
}

export const openFileTreeContextMenu = (input: Omit<FileTreeContextInput, "isMac">): void => {
  const isMac = window()?.platform === "macos"

  openContextMenu(fileTreeContextItems({ ...input, isMac }))
}

export const openFileToolbarContextMenu = (input: Omit<FileToolbarContextInput, "isMac">): void => {
  const isMac = window()?.platform === "macos"

  openContextMenu(fileToolbarContextItems({ ...input, isMac }))
}

export const openReplySelectionMenu = (text: string, end: MenuPlace | null): void => {
  openContextMenu(replySelectionItems(text), end)
}

export const consumeQuoteAction = (): string | null => {
  const raw = String(shared(QUOTE_ACTION_KEY) ?? "")

  if (raw === "") return null

  setShared(QUOTE_ACTION_KEY, null)

  return raw
}

export const consumeFilesAction = (): "files-toggle-md" | "files-toggle-wrap" | null => {
  const raw = shared(FILES_ACTION_KEY)

  if (raw !== "files-toggle-md" && raw !== "files-toggle-wrap") return null

  setShared(FILES_ACTION_KEY, null)

  return raw
}

const queueContextAction = (action: ContextMenuAction): void => {
  setShared(CONTEXT_ACTION_KEY, JSON.stringify(action))
}

export const executeContextAction = (action: ContextMenuAction): void => {
  switch (action.kind) {
    case "open-space":
      showTabs()
      run("space.new", { folder: action.directory, machine: action.machine === LOCAL ? "" : action.machine })

      return

    case "open-new-menu":
    case "copy-text":
    case "open-finder":
    case "close-project-tab":
    case "stop-project-session":
    case "archive-project-session":
    case "close-other-project-tabs":
      queueContextAction(action)

      return

    case "terminal-right-click":
      run("terminal.right_click", { terminal: action.terminal, to: action.to })

      return

    case "park-terminal":
      run("terminal.park", { terminal: action.terminal })

      return

    case "rename-tab":
      run("tab.rename", { id: action.tabId })

      return

    case "close-space-tab":
      run("tab.close", { id: action.tabId })

      return

    case "close-other-space-tabs": {
      const space = spaces().find((s) => s.id === action.spaceId)

      if (!space) return

      for (const tab of space.tabs) {
        if (tab.id !== action.keepTabId) run("tab.close", { id: tab.id })
      }

      return
    }

    case "close-start-tab":
      showTabs()

      return

    case "close-panel-tab": {
      const child = findNode(liveLayout(), RIGHT_STACK)?.active
      const shown = child === FILE_CHILD && shownFile() !== null ? null : shownPanelTab(child)
      const { open, next } = closeTab(openPanelTabs(), action.tab)

      setOpenPanelTabs(open)

      if (action.tab === shown && next !== null) showPanelTab(next)

      return
    }

    case "close-other-panel-tabs":
      setOpenPanelTabs([action.keepTab])
      setOpenFiles([])
      setShownFile(null)
      showPanelTab(action.keepTab)

      return

    case "close-panel-file": {
      const child = findNode(liveLayout(), RIGHT_STACK)?.active
      const showing = child === FILE_CHILD && sameFile(action.file, shownFile())

      closePanelFile(action.file, showing)

      return
    }

    case "close-other-panel-files": {
      const first = openPanelTabs()[0] ?? "agents"

      setOpenPanelTabs([first])
      setOpenFiles([action.keepFile])
      showPanelFile(action.keepFile)

      return
    }

    case "open-file":
      showPanelFile(action.file)

      return

    case "show-panel-tab":
      showPanelTab(action.tab)

      return

    case "files-toggle-md":
    case "files-toggle-wrap":
      setShared(FILES_ACTION_KEY, action.kind)

      return

    case "quote-reply":
      setShared(QUOTE_ACTION_KEY, action.text)

      return

    case "archive-project":
      setShared(ARCHIVE_ACTION_KEY, JSON.stringify(action))

      return

    case "hide-right-panel":
      run("layout.hide", { id: RIGHT_PANEL })
  }
}

const copyToClipboard = async (text: string): Promise<void> => {
  if (window()?.platform === "macos") {
    await exec("sh", ["-c", 'printf %s "$1" | pbcopy', "copy", text])

    return
  }

  await exec("sh", [
    "-c",
    'if command -v wl-copy >/dev/null 2>&1; then printf %s "$1" | wl-copy; elif command -v xclip >/dev/null 2>&1; then printf %s "$1" | xclip -selection clipboard; fi',
    "copy",
    text,
  ])
}

export const processContextAction = (
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  cx: AsyncContext,
): void => {
  const raw = shared(CONTEXT_ACTION_KEY)

  if (!raw) return

  setShared(CONTEXT_ACTION_KEY, null)

  let action: ContextMenuAction | null = null

  try {
    action = JSON.parse(String(raw))
  } catch {
    return
  }

  if (!action) return

  switch (action.kind) {
    case "open-new-menu": {
      const group = groups.find((g) => g.key === action.projectKey)

      if (group) openProjectNewMenu(group, action.defaultMachine, "pointer")

      return
    }

    case "copy-text": {
      const text = action.text

      cx.spawn(async () => {
        await copyToClipboard(text).catch((): undefined => undefined)
      })

      return
    }

    case "open-finder": {
      const path = action.path
      const args = action.reveal ? ["-R", path] : [path]

      cx.spawn(async () => {
        await exec("open", args).catch((): undefined => undefined)
      })

      return
    }

    case "close-project-tab":
      closeCurrentProjectTab(action.projectKey, action.tabKey, groups, sessions, cx)

      return

    case "stop-project-session":
      stopProjectSession(action.projectKey, action.machine, action.sessionId, groups, sessions, cx)

      return

    case "archive-project-session":
      archiveProjectSession(action.projectKey, action.machine, action.sessionId, groups, sessions, cx)

      return

    case "close-other-project-tabs": {
      const list = projectTabList(readProjectTabs(), action.projectKey)
      const closable = list.entries.filter((entry) => isClosableEntry(entry) && entryTabKey(entry) !== action.keepKey)

      for (const entry of closable) {
        closeCurrentProjectTab(action.projectKey, entryTabKey(entry), groups, sessions, cx)
      }

      return
    }

    default:
      return
  }
}
