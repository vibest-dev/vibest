import type { ProjectGroup } from "@vibest/state/project-groups"
import { awaitedTop, projectAfterLastTab, type ShownConversation } from "@vibest/state/project-page"
import { isProjectSpace } from "@vibest/state/project-space"
import { findProjectForSession, lastActiveProjectTab } from "@vibest/state/project-tabs"
import {
  downEnvironments,
  environmentDown,
  hiddenTerminalNote,
  sameSession,
  sessionKey,
} from "@vibest/state/vibest-model"
import { pendingEnvironments } from "@vibest/state/watch-state"
import { ScrollHandle } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, View } from "gpui-kit"
import { checking, nextCommand, notify, panes, setBadge, spaces, window } from "herdr"

import { openTopbarTabContextMenu } from "../../shared/context-menu.ts"
import { projectGroups } from "../../shared/hc-tabs.ts"
import { isKeyCopy } from "../../shared/key-copy.ts"
import { findNode } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-layout.ts"
import { togglePanel } from "../../shared/panel-tabs.ts"
import { ProjectPage } from "../../shared/project-page.ts"
import { tabSessionRef, viewBelowHub } from "../../shared/project-space.ts"
import {
  activeFocus,
  readProjectTabs,
  type SyncedProjectTabs,
  syncProjectTabs,
} from "../../shared/project-tabs-store.ts"
import {
  closeActiveTab,
  closeCurrentProjectTab,
  closeStartTab,
  focusProjectTab,
  followMain,
  followView,
  type MenuAnchor,
  newTop,
  openProjectNewMenu,
  openSpaceNewMenu,
  selectTabIndex,
  switchRecentTab,
  projectPageKey,
  startRequest,
  syncProjectPage,
  viewMode,
} from "../../shared/session-ui.ts"
import { BAR_PAD, barInset } from "../../shared/sidebar-toggle.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import type { VibestFeed } from "../../shared/vibest-feed.ts"
import { markSeen, SharedVibestState, startFeed } from "../../shared/vibest-source.ts"
import { viewState } from "../../shared/view-state.ts"
import { activeTopbarTab, topbarState, type TopbarTab } from "./topbar-state.ts"
import { type TopbarUi, topbarView } from "./view.ts"

interface ActiveProject {
  readonly key: string | null
  readonly group: ProjectGroup | null
}

const activeProject = (
  pageKey: string | null,
  synced: SyncedProjectTabs,
  groups: readonly ProjectGroup[],
): ActiveProject => {
  const focusedTab = activeFocus()?.tab

  const tabFallbackProject = findProjectForSession(synced.tabs, tabSessionRef(focusedTab ?? "", groups))

  const key = pageKey ?? synced.focused?.group.key ?? tabFallbackProject

  return { key, group: key ? (groups.find((g) => g.key === key) ?? null) : null }
}

export default class Topbar extends View {
  hovered: string | null = null
  scroll: ScrollHandle
  selectedKey: string | null = null
  shown: ShownConversation | null = null
  page: ProjectPage
  selectedIndex = -1
  scrolledAway = false
  feed: SharedVibestState
  owner: VibestFeed | null = null
  markedSeen: string | null = null
  badge: number | null = null

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.badge = null
    this.hovered = null
    this.scroll = ScrollHandle.new()
    this.selectedKey = null
    this.shown = null
    this.page = new ProjectPage()
    this.selectedIndex = -1
    this.scrolledAway = false
    this.feed = new SharedVibestState()

    if (checking() || !isKeyCopy()) return

    this.owner = startFeed(cx)
    cx.spawn(async (task) => {
      for (;;) this.command(await nextCommand(), task)
    })
  }

  command(name: string, cx: Context): void {
    const state = this.feed.state
    const groups = projectGroups(state)

    if (name === "new" || name === "new-menu") return this.openNewMenu(true)

    if (name === "toggle-panel") {
      if (viewMode() === "project") togglePanel()

      return
    }

    if (name === "recent") return switchRecentTab(groups, state.sessions, cx)

    if (name === "close-tab") return closeActiveTab(groups, state.sessions, cx)

    if (name.startsWith("tab:")) {
      const index = Number(name.slice("tab:".length))

      if (Number.isInteger(index)) selectTabIndex(index, groups, state.sessions, cx)
    }
  }

  openNewMenu(fromKeyboard: boolean): void {
    const tree = liveLayout()
    const sidebarHidden = Boolean(findNode(tree ?? undefined, "sidebar")?.hidden)
    const at: MenuAnchor = fromKeyboard ? { x: sidebarHidden ? 16 : 264, y: 44 } : "pointer"

    const pageKey = projectPageKey()

    if (viewBelowHub(pageKey, spaces()) === "space") return openSpaceNewMenu(at)

    const live = this.feed.state
    const groups = projectGroups(live)
    const allPanes = panes()

    const synced = syncProjectTabs({
      groups,
      sessions: live.sessions,
      pendingEnvironments: pendingEnvironments(live, this.feed.harnesses),
      downEnvironments: downEnvironments(live),
      panes: allPanes,
      pageActive: pageKey !== null,
    })

    const activeGroup = activeProject(pageKey, synced, groups).group

    if (activeGroup !== null) {
      const defaultEnvironmentId =
        startRequest()?.environmentId ?? lastActiveProjectTab(synced.tabs, activeGroup.key)?.environmentId

      openProjectNewMenu(activeGroup, defaultEnvironmentId, at)
    }
  }

  hover(key: string) {
    return (on: boolean, cx: Context): void => {
      if (on) this.hovered = key
      else if (this.hovered === key) this.hovered = null

      cx.notify()
    }
  }

  showBadge(): void {
    if (checking()) return

    const { attention } = viewState.hubCounts.get()

    if (attention === this.badge) return

    this.badge = attention
    setBadge(attention > 0 ? String(attention) : null)
  }

  close(): void {
    this.owner?.stop()
  }

  render(): Element {
    if (isKeyCopy()) {
      this.showBadge()

      return div()
    }

    const tree = liveLayout()
    const allSpaces = spaces()
    let page = checking() ? null : syncProjectPage(this.page, allSpaces)
    const allPanes = panes()
    const live = this.feed.state
    const groups = projectGroups(live)

    if (!checking() && page === null && live.note === "") {
      const emptied = projectAfterLastTab(this.shown, groups, allSpaces)

      if (emptied) {
        newTop(emptied, false, undefined, undefined, this.shown?.session)
        page = syncProjectPage(this.page, allSpaces)
      }
    }

    const synced = checking()
      ? { tabs: readProjectTabs(), focused: null }
      : syncProjectTabs({
          groups,
          sessions: live.sessions,
          pendingEnvironments: pendingEnvironments(live, this.feed.harnesses),
          downEnvironments: downEnvironments(live),
          panes: allPanes,
          pageActive: page !== null,
        })

    if (!checking() && !followView()) followMain(page?.child ?? "terminals")

    const { key: activeProjectKey, group: activeGroup } = activeProject(page?.key ?? null, synced, groups)

    const space = allSpaces.find((s) => s.active)
    const tabId = space?.tabs.find((tab) => tab.active)?.id

    if (page || !space || !isProjectSpace(space.id)) this.shown = null
    else if (synced.focused && tabId) {
      const { group, session } = synced.focused

      this.shown = { projectKey: group.key, session: session.session, spaceId: space.id, tabId }
    } else if (this.shown?.spaceId !== space.id) this.shown = null

    const lookedAt = page === null && window()?.active ? synced.focused?.session.session : undefined
    const unseen = lookedAt?.needs === "look" ? sessionKey(lookedAt) : null

    if (unseen !== this.markedSeen) {
      this.markedSeen = unseen

      if (lookedAt && unseen !== null) void markSeen(lookedAt).catch(() => {})
    }

    const start = page?.start ?? null
    const awaited = activeGroup && awaitedTop(activeGroup, start)

    const state = topbarState({
      layout: tree,
      state: live,
      projectTabs: synced.tabs,
      activeProjectKey,
      hasActiveGroup: activeGroup !== null,
      sessions: live.sessions,
      start: awaited ? null : start,
    })

    const active = activeTopbarTab(state.tabs)

    if (active.key !== this.selectedKey || active.index !== this.selectedIndex) {
      this.selectedKey = active.key
      this.selectedIndex = active.index
      this.scrolledAway = false

      if (active.index >= 0) this.scroll.scroll_to_item(active.index)
    }

    const ui: TopbarUi = {
      hovered: this.hovered,
      scroll: this.scroll,
      reveal: (cx: Context) => {
        if (this.selectedIndex >= 0 && !this.scrolledAway) {
          this.scroll.scroll_to_item(this.selectedIndex)
          cx.notify()
        }
      },
      hover: (key) => this.hover(key),
      scrolled: () => {
        this.scrolledAway = true
      },
      select: (tab: TopbarTab, cx: Context) => {
        if (tab.kind === "start" || focusProjectTab(tab.projectKey, tab.entry, groups, live.sessions, cx)) return

        const shown = live.sessions.find((s) => sameSession(s.session, tab.entry))

        const note =
          environmentDown(live, tab.entry.environmentId) ?? (shown ? hiddenTerminalNote(live, shown.session) : null)

        if (note) notify({ title: note, level: "warning" })
      },
      close: (tab: TopbarTab, cx: Context) => {
        if (tab.kind === "start") return closeStartTab(groups, cx)

        closeCurrentProjectTab(tab.projectKey, tab.key, groups, live.sessions, cx)
      },
      menu: (tab: TopbarTab) => openTopbarTabContextMenu(tab, tab.controlName),
      add: () => this.openNewMenu(false),
    }

    return topbarView(
      themeColors(),
      state,
      {
        inset: barInset(state.sidebarHidden),
        buttons: Boolean(window()?.buttons),
        pad: BAR_PAD,
      },
      ui,
    )
  }
}
