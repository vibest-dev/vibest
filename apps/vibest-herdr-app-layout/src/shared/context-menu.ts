import { confirmTitle, nameList } from "@vibest/state/confirm-text"
import { type MachineLinkRow, upgradeSpace } from "@vibest/state/machine-links"
import { isPinnedTab, PANEL_LABELS } from "@vibest/state/panel-tabs"
import { agentTree, hasRepositories, type ProjectGroup } from "@vibest/state/project-groups"
import { withProjectColor } from "@vibest/state/project-mark"
import {
  archiveNote,
  archivePrompt,
  archiveRefusedPrompt,
  hasOwnWorktree,
  worksInFolderOfPerson,
} from "@vibest/state/session-archive"
import type { SessionRow, TerminalRow } from "@vibest/state/sidebar-rows"
import {
  runningAgents,
  runningInHc,
  sameSession,
  type SessionRef,
  type VibestSession,
} from "@vibest/state/vibest-model"
import type { AsyncContext } from "gpui-kit"
import { exec, notify, openOverlay, panes, run, setShared, shared, spaces, terminals, window } from "herdr"

import type { ChangesTarget } from "./changes-target.ts"
import {
  agentRowContextItems,
  type AgentRowInput,
  CONTEXT_MENU_WIDTH,
  type ContextMenuAction,
  type ContextMenuItem,
  contextMenuHeight,
  environmentContextItems,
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
import { clearPanelFocus } from "./panel-focus.ts"
import {
  closePanelItem,
  closeOtherPanelItems,
  readPanel,
  setPanelMode,
  showPanelChanges,
  showPanelFile,
} from "./panel-tabs.ts"
import { isPinned } from "./pinned-terminals.ts"
import {
  closeCurrentProjectTab,
  openAgentTerminal,
  openSessionOrStart,
  openHandoff,
  requestNewAgent,
  requestNewTerminal,
  showTabs,
  startProjectTask,
} from "./session-ui.ts"
import { DIALOG_WIDTH } from "./tokens.ts"
import { archiveSession, stopSession, VibestdError } from "./vibest-source.ts"
import { SIGNAL } from "./view-state-slots.ts"
import { viewState } from "./view-state.ts"

const CONTEXT_ACTION_KEY = SIGNAL.contextAction
const FILES_ACTION_KEY = SIGNAL.filesAction
const STOP_PENDING_KEY = SIGNAL.stopPending
const ARCHIVE_PENDING_KEY = SIGNAL.archivePending

const openContextMenu = (items: readonly ContextMenuItem[], subject: string): void => {
  if (items.length === 0) return

  openMenu({
    mod: "vibest-context-menu",
    kind: "popup",
    width: CONTEXT_MENU_WIDTH,
    height: contextMenuHeight(items),
    at: "pointer",
    props: { items, subject },
  })
}

export const openEnvironmentMenu = (rows: readonly MachineLinkRow[]): boolean => {
  const items = environmentContextItems(rows)

  openContextMenu(items, "Environments")

  return items.length > 0
}

const upgradeVibest = (argv: readonly string[]): void => {
  showTabs()
  const space = upgradeSpace(spaces())
  const name = argv.join(" ")

  if (space === null) run("space.new", { machine: "", tab: name, argv: [...argv] })
  else run("tab.new", { space, name, argv: [...argv] })
}

const findSessionTerminal = (
  all: ReturnType<typeof terminals>,
  sessionId: string,
  address: string | null = null,
): ReturnType<typeof terminals>[number] | undefined =>
  all.find((t) => (address !== null && t.address === address) || t.labels?.["vibest.session"] === sessionId)

const terminalEntry = (term: ReturnType<typeof terminals>[number] | undefined): AgentRowInput["terminal"] =>
  term ? { address: term.address, pinned: isPinned(term) } : null

const sessionTerminal = (sessionId: string): AgentRowInput["terminal"] =>
  terminalEntry(findSessionTerminal(terminals(), sessionId))

export const openProjectContextMenu = (group: ProjectGroup, loneAgent: SessionRow | null): void => {
  const isMac = window()?.platform === "macos"
  const color = viewState.projectMarks.get()[group.key]?.color ?? null

  const soleSession =
    loneAgent === null
      ? null
      : {
          key: loneAgent.key,
          environmentId: loneAgent.environmentId,
          sessionId: loneAgent.sessionId,
          title: loneAgent.title,
          running: loneAgent.entry.running,
          closable: loneAgent.closable,
          terminal: sessionTerminal(loneAgent.sessionId),
        }

  openContextMenu(projectContextItems({ group, isMac, color, soleSession }), projectName(group))
}

export const openAgentRowMenu = (
  session: VibestSession,
  group?: ProjectGroup,
  changesTarget: ChangesTarget | null = null,
): void => {
  const { environmentId, sessionId, title } = session.session
  const all = terminals()
  const term = findSessionTerminal(all, sessionId, session.address)
  const terminal = terminalEntry(term)
  const hasPlace = terminal !== null && panes().some((p) => p.terminal === terminal.address)
  const running = runningInHc(session) && !session.away

  let parentName: string | null = null

  if (session.parent !== null && hasPlace && term?.parent) {
    const parentSession = group?.sessions.find(
      (p) => p.session.environmentId === environmentId && p.session.sessionId === session.parent,
    )

    const parentTerm = all.find((t) => t.address === term.parent)

    parentName = parentSession?.session.title || parentTerm?.name || parentTerm?.address || session.parent
  }

  openContextMenu(
    agentRowContextItems({
      projectKey: group?.key ?? "",
      environmentId,
      sessionId,
      running,
      terminal,
      hasPlace,
      changesTarget: session.parent !== null ? changesTarget : null,
      parentName,
    }),
    title || sessionId,
  )
}

export const openTopbarTabContextMenu = (tab: TopbarContextTab, title: string, spaceTabCount = 0): void => {
  const terminal = tab.kind === "session" ? sessionTerminal(tab.sessionId) : null

  openContextMenu(topbarTabContextItems({ tab, spaceTabCount, terminal }), title)
}

export const openTerminalRowMenu = ({ shell, pinned, title }: TerminalRow): void => {
  const tab = { kind: "space-tab", tabId: shell.tabId, spaceId: shell.spaceId } as const

  openContextMenu(
    topbarTabContextItems({ tab, spaceTabCount: 0, terminal: { address: shell.terminal, pinned } }),
    title,
  )
}

export const openPanelTabContextMenu = (target: PanelTabContextTarget): void => {
  const { open: openTabs, files } = readPanel()
  const totalOpenCount = openTabs.length + files.length
  const canCloseSelf = target.kind === "file" || !isPinnedTab(target.tab)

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

export const consumeFilesAction = (): "files-toggle-wrap" | null => {
  const raw = shared(FILES_ACTION_KEY)

  if (raw !== "files-toggle-wrap") return null

  setShared(FILES_ACTION_KEY, null)

  return raw
}

const queueContextAction = (action: ContextMenuAction): void => {
  setShared(CONTEXT_ACTION_KEY, JSON.stringify(action))
}

export const executeContextAction = (action: ContextMenuAction): void => {
  switch (action.kind) {
    case "handoff-session":
      return openHandoff(action.session)

    case "upgrade-vibest":
      return upgradeVibest(action.argv)

    case "peek-session":
      clearPanelFocus()
      run("terminal.peek", { terminal: action.terminal })

      return

    case "start-task":
    case "start-agent":
    case "start-terminal":
    case "open-session":
    case "stop-session":
    case "archive-session":
    case "copy-text":
    case "open-finder":
    case "close-project-tab":
      queueContextAction(action)

      return

    case "terminal-copy":
      run("pane.focus", { terminal: action.terminal })
      run("terminal.copy")

      return

    case "terminal-paste":
      run("pane.focus", { terminal: action.terminal })
      run("terminal.paste")

      return

    case "terminal-select-all":
      run("pane.focus", { terminal: action.terminal })
      run("terminal.select_all", { terminal: action.terminal })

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

    case "show-panel-changes":
      showPanelChanges(action.target)

      return

    case "files-toggle-wrap":
      setShared(FILES_ACTION_KEY, action.kind)

      return

    case "archive-project":
      run(`vibest-sidebar.archive:${action.projectKey}`)

      return

    case "set-project-color": {
      const before = viewState.projectMarks.get()
      const next = withProjectColor(before, action.projectKey, action.color)

      if (next !== before) viewState.projectMarks.set(next)

      return
    }

    case "rename-session":
      setShared(
        SIGNAL.renameSession,
        JSON.stringify({ projectKey: action.projectKey, tabKey: action.tabKey, now: action.now }),
      )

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

interface PendingArchive extends SessionRef {
  readonly name: string
  readonly ownWorktree: boolean
  readonly yes: boolean
}

const confirmArchiveWith = (pending: PendingArchive, props: { title: string; detail: string }): void => {
  setShared(ARCHIVE_PENDING_KEY, JSON.stringify(pending))
  openOverlay({
    mod: "confirm",
    kind: "dialog",
    width: DIALOG_WIDTH,
    height: 240,
    props: { ...props, command: { name: "vibest-sidebar.confirm-session-archive" } },
  })
}

const askArchive = (groups: readonly ProjectGroup[], sessions: readonly VibestSession[], ref: SessionRef): void => {
  const session = sessions.find((s) => sameSession(s.session, ref))

  if (!session) return

  const member = groups
    .flatMap((g) => g.members)
    .find((m) => m.environmentId === ref.environmentId && m.project.project.projectId === session.session.projectId)

  const repositories = hasRepositories(member ?? null)
  const ownWorktree = hasOwnWorktree(session, member?.project.project.directory, repositories)
  const helpers = agentTree(sessions, ref).map((row) => row.session)

  confirmArchiveWith(
    {
      environmentId: ref.environmentId,
      sessionId: ref.sessionId,
      name: session.session.title || "this session",
      ownWorktree,
      yes: false,
    },
    archivePrompt(session, ownWorktree && !worksInFolderOfPerson(session, sessions), repositories, helpers),
  )
}

export const confirmSessionArchive = (cx: AsyncContext): void => {
  const raw = shared(ARCHIVE_PENDING_KEY)

  setShared(ARCHIVE_PENDING_KEY, null)

  if (!raw) return

  const pending: PendingArchive = JSON.parse(String(raw))
  const { name, ownWorktree, yes } = pending

  cx.spawn(async () => {
    try {
      const answer = await archiveSession(pending, yes ? { yes } : {})

      if (answer === null) return

      const note = archiveNote(answer, ownWorktree)

      notify({ title: `Archived ${name}`, body: note.detail, level: note.warning ? "warning" : "info" })
    } catch (error) {
      if (!yes && error instanceof VibestdError && error.tag === "SessionArchiveRefused") {
        confirmArchiveWith({ ...pending, yes: true }, archiveRefusedPrompt(name, error.message))

        return
      }

      notify({ title: `Couldn't archive ${name}`, level: "error" })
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
    case "start-task": {
      const group = groups.find((g) => g.key === action.projectKey)

      if (group) {
        if (action.environmentId === null) startProjectTask(group, cx)
        else openSessionOrStart(group, { session: null, environmentId: action.environmentId, fresh: true }, cx)
      }

      return
    }

    case "start-agent":
      requestNewAgent(cx, action.projectKey, action.place, action.harness)

      return

    case "start-terminal":
      requestNewTerminal(cx, action.projectKey, action.place)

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
        width: DIALOG_WIDTH,
        height: 185,
        props: {
          title: confirmTitle("Stop", title),
          detail: `${agents.length === 1 ? "1 agent it started is" : `${agents.length} agents it started are`} still running${names ? `: ${names}` : ""}. They stop too; a message resumes any of them.`,
          command: { name: "vibest-sidebar.confirm-stop" },
        },
      })

      return
    }

    case "archive-session":
      return askArchive(groups, sessions, action.session)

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

    case "open-session": {
      const group = groups.find((g) => g.key === action.projectKey)
      const session = sessions.find((s) => sameSession(s.session, action.session))

      if (group && session) openAgentTerminal(group, session, action.hasPlace, cx)

      return
    }

    case "close-project-tab":
      closeCurrentProjectTab(action.projectKey, action.tabKey, groups, sessions, cx)

      return

    default:
      return
  }
}
