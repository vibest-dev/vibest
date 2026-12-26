import { confirmTitle, nameList } from "@vibest/state/confirm-text"
import { PANEL_LABELS } from "@vibest/state/panel-tabs"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { entryTabKey, isClosableEntry, projectTabList } from "@vibest/state/project-tabs"
import {
  runningAgents,
  runningInHc,
  sameSession,
  type SessionRef,
  type VibestSession,
} from "@vibest/state/vibest-model"
import type { AsyncContext } from "gpui-kit"
import { exec, notify, openOverlay, run, setShared, shared, spaces, terminals, window } from "herdr"

import {
  agentRowContextItems,
  type AgentRowInput,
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
  type TopbarContextTab,
  topbarTabContextItems,
} from "./context-menu-items.ts"
import { controlName, projectName } from "./control-name.ts"
import { openMenu } from "./menu-overlay.ts"
import {
  closePanelItem,
  closeOtherPanelItems,
  readPanel,
  setPanelMode,
  showPanelFile,
  showPanelTab,
} from "./panel-tabs.ts"
import { readProjectTabs } from "./project-tabs-store.ts"
import {
  closeCurrentProjectTab,
  closeStartTab,
  newTop,
  openProjectNewMenu,
  requestNewAgent,
  showTabs,
} from "./session-ui.ts"
import { stopSession } from "./vibest-source.ts"
import { SIGNAL } from "./view-state-slots.ts"

const CONTEXT_ACTION_KEY = SIGNAL.contextAction
const FILES_ACTION_KEY = SIGNAL.filesAction
const STOP_PENDING_KEY = SIGNAL.stopPending
const MENU_WIDTH = 210

const openContextMenu = (items: readonly ContextMenuItem[], subject: string): void => {
  if (items.length === 0) return

  openMenu({
    mod: "vibest-context-menu",
    kind: "popup",
    width: MENU_WIDTH,
    height: contextMenuHeight(items),
    at: "pointer",
    props: { items, subject },
  })
}

export const openProjectContextMenu = (group: ProjectGroup): void => {
  const list = projectTabList(readProjectTabs(), group.key)
  const closableCount = list.entries.filter(isClosableEntry).length
  const isMac = window()?.platform === "macos"

  openContextMenu(projectContextItems({ group, closableCount, isMac }), projectName(group))
}

const sessionTerminal = (sessionId: string): AgentRowInput["terminal"] => {
  const found = terminals().find((t) => t.labels?.["vibest.session"] === sessionId)

  return found ? { address: found.address, pinned: found.pinned } : null
}

export const openAgentRowMenu = (session: VibestSession): void => {
  const { environmentId, sessionId, title } = session.session
  const terminal = sessionTerminal(sessionId)

  openContextMenu(
    agentRowContextItems({ environmentId, sessionId, running: runningInHc(session), terminal }),
    title || sessionId,
  )
}

export const openTopbarTabContextMenu = (tab: TopbarContextTab, title: string, spaceTabCount = 0): void => {
  const terminal = tab.kind === "session" ? sessionTerminal(tab.sessionId) : null

  openContextMenu(topbarTabContextItems({ tab, spaceTabCount, terminal }), title)
}

export const openPanelTabContextMenu = (target: PanelTabContextTarget): void => {
  const { open: openTabs, files } = readPanel()
  const totalOpenCount = openTabs.length + files.length
  const canCloseSelf = target.kind === "file" || target.tab !== "overview"

  openContextMenu(
    panelTabContextItems({ target, totalOpenCount, canCloseSelf }),
    target.kind === "tab" ? PANEL_LABELS[target.tab] : controlName(target.file.path, undefined, target.file.on),
  )
}

export const openFileTreeContextMenu = (input: Omit<FileTreeContextInput, "isMac">): void => {
  const isMac = window()?.platform === "macos"

  openContextMenu(fileTreeContextItems({ ...input, isMac }), input.relPath)
}

export const openFileToolbarContextMenu = (input: Omit<FileToolbarContextInput, "isMac">): void => {
  const isMac = window()?.platform === "macos"

  openContextMenu(fileToolbarContextItems({ ...input, isMac }), input.relPath ?? input.fullPath)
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
      run("space.new", { folder: action.directory, machine: action.machine })

      return

    case "open-new-menu":
    case "start-task":
    case "start-agent":
    case "stop-session":
    case "copy-text":
    case "open-finder":
    case "close-start-tab":
    case "close-project-tab":
    case "close-other-project-tabs":
      queueContextAction(action)

      return

    case "terminal-right-click":
      run("terminal.right_click", { terminal: action.terminal, to: action.to })

      return

    case "park-terminal":
      run("terminal.park", { terminal: action.terminal })

      return

    case "pin-terminal":
      run("terminal.pin", { terminal: action.terminal, pinned: action.pinned })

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

    case "close-panel-tab":
      return closePanelItem(action.tab)
    case "close-other-panel-tabs":
      return closeOtherPanelItems(action.keepTab)
    case "close-panel-file":
      return closePanelItem(action.file)
    case "close-other-panel-files":
      return closeOtherPanelItems(action.keepFile)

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

    case "archive-project":
      run(`vibest-sidebar.archive:${action.projectKey}`)

      return

    case "hide-right-panel":
      setPanelMode("hidden")
  }
}

export const confirmStop = (cx: AsyncContext): void => {
  const raw = shared(STOP_PENDING_KEY)

  setShared(STOP_PENDING_KEY, null)

  if (raw) stopSessions(JSON.parse(String(raw)), cx)
}

const stopSessions = (refs: readonly SessionRef[], cx: AsyncContext): void => {
  cx.spawn(async () => {
    for (const ref of refs) {
      await stopSession(ref).catch(() => {
        notify({ title: "Couldn't stop the session", level: "error" })
      })
    }
  })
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

      if (group) openProjectNewMenu(group, action.defaultEnvironmentId, "pointer")

      return
    }

    case "start-task": {
      const group = groups.find((g) => g.key === action.projectKey)

      if (group) newTop(group, true, action.environmentId ?? undefined)

      return
    }

    case "start-agent":
      requestNewAgent(cx, action.projectKey, action.place, action.harness)

      return

    case "stop-session": {
      const agents = runningAgents(sessions, action.session)

      if (agents.length === 0) return stopSessions([action.session], cx)

      setShared(
        STOP_PENDING_KEY,
        JSON.stringify(
          [...agents.map((s) => s.session), action.session].map(({ environmentId, sessionId }) => ({
            environmentId,
            sessionId,
          })),
        ),
      )

      const title = sessions.find((s) => sameSession(s.session, action.session))?.session.title || "this session"
      const names = nameList(agents.map((s) => s.session.title || s.session.sessionId))

      openOverlay({
        mod: "confirm",
        kind: "dialog",
        width: 420,
        height: 185,
        props: {
          title: confirmTitle("Stop", title),
          detail: `${agents.length === 1 ? "1 agent it started is" : `${agents.length} agents it started are`} still running${names ? `: ${names}` : ""}. They stop too; a message resumes any of them.`,
          command: { name: "vibest-sidebar.confirm-stop" },
        },
      })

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

    case "close-start-tab":
      return closeStartTab(groups, cx)

    case "close-project-tab":
      closeCurrentProjectTab(action.projectKey, action.tabKey, groups, sessions, cx)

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
