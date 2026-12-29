import { EARLIER_PAGE, endedAgentsUnder } from "@vibest/state/earlier"
import { isNarrowed } from "@vibest/state/issues"
import { agentRows, artifactFile, steadyAgents, mayRead, withFeedIssues } from "@vibest/state/panel-data"
import { isInspectorTab } from "@vibest/state/panel-state"
import type { InspectorTab } from "@vibest/state/panel-tabs"
import { openIssueCount, projectRows } from "@vibest/state/project-focus"
import { fullName, hasRepositories, type ProjectGroup, type ProjectMember } from "@vibest/state/project-groups"
import { sameSession, sessionKey, type SessionRef } from "@vibest/state/vibest-model"
import { ScrollHandle } from "gpui-base"
import { type AsyncContext, type Context, type Element, type FocusHandle, type KeyEvent, View } from "gpui-kit"
import { checking, nextCommand, notify, panes, settings, terminals } from "herdr"

import { readWorkContext } from "../../shared/git-read.ts"
import { INLINE_ICON } from "../../shared/icon-button.ts"
import { markPanelClosedNow, setPanelFocus } from "../../shared/panel-focus.ts"
import {
  closeActivePanelTab,
  panelShownAt,
  panelShows,
  readPanel,
  updatePanel,
  showPanelFile,
} from "../../shared/panel-tabs.ts"
import { pinnedTerminals } from "../../shared/pinned-terminals.ts"
import { memberKeyOf, panelProject } from "../../shared/project-selection.ts"
import { focusedVibestSession } from "../../shared/project-tabs-store.ts"
import { ProjectTiles } from "../../shared/project-tile.ts"
import { peekSession } from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { launch, projectSnapshot, projectStoppedSessions, SharedVibestState } from "../../shared/vibest-source.ts"
import { viewState } from "../../shared/view-state.ts"
import { WorkContextState } from "./context.ts"
import type { InspectorUi, ListedSession } from "./inspector-types.ts"
import { IssueState } from "./issue-state.ts"
import { Library } from "./library.ts"
import { OverviewAttention } from "./overview-attention.ts"
import { ProjectReads } from "./project-reads.ts"
import { inspectorView } from "./view.ts"

const CLOCK_MS = 30_000
const WORK_MS = 10_000

export default class Agents extends View {
  now: number
  feed: SharedVibestState
  cx: AsyncContext
  tab: InspectorTab
  library: Library
  work: WorkContextState
  issues: IssueState
  overviewAttention: OverviewAttention
  overviewScroll: ScrollHandle
  tiles: ProjectTiles
  handle: FocusHandle
  reads: ProjectReads
  activeMember: ProjectMember | null
  seenChange: number
  seenMachine: string | null | undefined
  seenShown: number
  width: number
  earlierRaw: readonly ListedSession[]
  earlierFor: string | null
  earlierRead: string | null
  earlierShown: number
  earlierTop: string | null
  openingEarlier: SessionRef | null

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.now = Date.now()
    this.feed = new SharedVibestState()
    this.cx = cx
    this.handle = cx.focus_handle()
    this.tab = "overview"
    this.library = new Library(cx.focus_handle())
    this.work = new WorkContextState(readWorkContext)
    this.issues = new IssueState(cx)
    this.overviewAttention = new OverviewAttention(cx, this.feed)
    this.overviewScroll = ScrollHandle.new()
    this.tiles = new ProjectTiles(cx)
    this.reads = new ProjectReads({
      snapshot: projectSnapshot,
      mayRead: (member) => mayRead(this.feed.state, this.feed.harnesses, member),
    })
    this.activeMember = null
    this.seenChange = 0
    this.seenMachine = undefined
    this.seenShown = 0
    this.width = 0
    this.earlierRaw = []
    this.earlierFor = null
    this.earlierRead = null
    this.earlierShown = 0
    this.earlierTop = null
    this.openingEarlier = null

    if (checking()) return

    cx.spawn(async () => {
      for (;;) {
        if ((await nextCommand()) === "focus") {
          this.handle.focus()
          setPanelFocus("agents", true)
        }
      }
    })

    cx.timer.every(WORK_MS, (ticked) => {
      if (this.tab === "overview" && panelShows("agents")) ticked.notify()
    })

    cx.timer.every(CLOCK_MS, (ticked) => {
      this.now = Date.now()
      ticked.notify()
    })
  }

  close(): void {
    setPanelFocus("agents", false)
    this.overviewAttention.close()
    this.overviewScroll.release()
    this.issues.close()
    this.library.list.close()
    this.handle.release()
  }

  onKeyDown(e: KeyEvent, cx: Context): void {
    if (e.key === "escape" && this.issues.editing) {
      this.issues.editing = null
      this.handle.focus()
      cx.stop_propagation()
      cx.notify()

      return
    }

    if (e.keystroke !== "cmd-w") return

    cx.stop_propagation()

    if (closeActivePanelTab()) {
      markPanelClosedNow()
      this.handle.focus()
      cx.notify()
    }
  }

  readEarlier(group: ProjectGroup, force: boolean): void {
    const members = group.members.filter((m) => mayRead(this.feed.state, this.feed.harnesses, m))

    const liveIds = group.sessions
      .map((s) => sessionKey(s.session))
      .sort()
      .join(",")

    const wanted = `${group.key} ${members.map(memberKeyOf).sort().join(",")} ${liveIds}`

    if (!force && this.earlierRead === wanted) return

    if (this.earlierFor !== group.key) this.earlierRaw = []

    this.earlierFor = group.key
    this.earlierRead = wanted

    this.cx.spawn(async (task) => {
      const lists = await Promise.all(
        members.map((m) =>
          projectStoppedSessions(m.project.project.projectId, m.environmentId).catch((): ListedSession[] => []),
        ),
      )

      if (this.earlierRead === wanted) this.earlierRaw = lists.flat()

      task.notify()
    })
  }

  openEarlier(session: ListedSession): void {
    const ref: SessionRef = { environmentId: session.environmentId, sessionId: session.sessionId }

    this.openingEarlier = ref
    this.cx.spawn(async (task) => {
      const launched = await launch(
        session.projectId,
        { sessionId: session.sessionId, runtime: "hc", focus: false },
        session.environmentId,
      ).catch((): null => null)

      if (launched === null) {
        if (this.openingEarlier !== null && sameSession(this.openingEarlier, ref)) this.openingEarlier = null

        notify({ title: "Couldn't open the agent", level: "error" })
      }

      task.notify()
    })
  }

  render(): Element {
    const state = this.feed.state
    const { chosen, member, key: nextKey, groups, sessions } = panelProject(state)
    const panel = readPanel(nextKey)
    const tab = panel.active
    const previousKey = this.activeMember ? memberKeyOf(this.activeMember) : null
    const inspector = isInspectorTab(tab) ? tab : this.tab
    const shownAt = panelShownAt()
    const opened = this.tab !== inspector || shownAt !== this.seenShown
    this.tab = inspector
    this.seenShown = shownAt

    this.activeMember = member

    const canRead = !checking() && member !== null && mayRead(state, this.feed.harnesses, member)

    if (canRead) {
      const existing = this.reads.bundles.get(nextKey)

      const changed = member.project.changedAt !== this.seenChange || member.machine !== this.seenMachine

      if (!existing || opened || nextKey !== previousKey || changed) this.reads.refresh(nextKey, member, this.cx)

      this.seenChange = member.project.changedAt
      this.seenMachine = member.machine
    }

    const projectId = member?.project.project.projectId
    const bundle = withFeedIssues(this.reads.bundles.get(nextKey) ?? null, projectId, this.feed.issues)

    if (bundle !== null) this.reads.bundles.set(nextKey, bundle)

    const showing = this.tab === "issues" && panelShows("agents")

    const folds = !checking() && showing && bundle ? this.issues.follow(bundle, panel) : panel.flipped

    if (!showing) this.issues.marked = null
    const query = this.tab === "issues" ? this.issues.search.value().trim() : ""
    const { statuses } = this.issues
    const narrowed = this.tab === "issues" && isNarrowed({ query, statuses })
    const flipped = narrowed ? this.issues.searchFolds : new Set(folds)
    const issueFilter = { query, flipped, view: panel.issuesView, statuses }

    if (!checking() && this.openingEarlier !== null) {
      const resumed = sessions.find((s) => sameSession(s.session, this.openingEarlier!) && s.address !== null)

      if (resumed) {
        this.openingEarlier = null
        peekSession(resumed)
      }
    }

    const topKey = chosen?.top ? `${chosen.group.key}:${sessionKey(chosen.top.session)}` : null

    if (topKey !== this.earlierTop) {
      this.earlierTop = topKey
      this.earlierShown = 0
    }

    if (!checking() && this.tab === "agents" && chosen && panelShows("agents")) {
      this.readEarlier(chosen.group, opened)
    }

    const agents =
      this.tab === "agents"
        ? agentRows(
            chosen?.top ?? null,
            steadyAgents(projectRows(chosen?.group), bundle?.issues ?? []),
            pinnedTerminals(terminals()),
            flipped,
          )
        : []

    const earlier =
      this.tab === "agents" && chosen?.top
        ? endedAgentsUnder(
            chosen.group.sessions.map((s) => s.session),
            this.earlierRaw,
            chosen.top.session,
          )
        : []

    if (!checking()) {
      const focused =
        this.handle.is_focused() ||
        this.library.list.focused ||
        this.issues.inputFocused ||
        this.overviewAttention.inputFocused

      if (showing && bundle && member) {
        this.issues.sync(member, bundle, state, canRead, issueFilter, focused)
      }

      setPanelFocus("agents", focused)
      const issues = bundle ? openIssueCount(bundle.issues) : 0

      if (panel.badges.issues !== issues) updatePanel({ badges: { ...panel.badges, issues } }, nextKey)
    }

    const overviewShown = this.tab === "overview" && panelShows("agents")

    if (overviewShown) {
      if (!checking() && chosen) this.tiles.find([chosen.group])

      const focus = focusedVibestSession(groups, sessions, panes())
      const session = focus !== null && focus.group.key === chosen?.group.key ? focus.session : (chosen?.top ?? null)

      const directory =
        session !== null && session.session.environmentId === member?.environmentId
          ? session.session.directory
          : member?.project.project.directory

      this.work.follow(
        member && member.machine !== undefined && directory
          ? { directory, on: member.machine, git: hasRepositories(member) }
          : null,
        this.cx,
      )
    } else if (!checking()) {
      this.overviewAttention.leave()
    }

    this.library.follow(tab === "library" ? bundle?.info?.directory : undefined, member?.machine, flipped, this.cx)

    const theme = themeColors()
    const projectTile = chosen ? this.tiles.tile(chosen.group, null, theme.raised, undefined, INLINE_ICON) : null

    const ui: InspectorUi = {
      tab: this.tab,
      agents,
      earlier,
      earlierShown: this.earlierShown,
      toggleEarlier: (cx) => {
        this.earlierShown = this.earlierShown > 0 ? 0 : EARLIER_PAGE
        cx.notify()
      },
      moreEarlier: (cx) => {
        this.earlierShown += EARLIER_PAGE
        cx.notify()
      },
      openEarlier: (session) => this.openEarlier(session),
      now: this.now,
      flipped,
      library: this.library,
      work: this.work,
      attention: viewState.attention
        .get()
        .filter((item) => item.projectId === projectId && item.environmentId === member?.environmentId),
      groups,
      projectTile,
      overviewAttention: this.overviewAttention,
      overviewScroll: this.overviewScroll,
      overviewVisible: overviewShown,
      issueFilter,
      issues: this.issues,
      toggleIssuesView: (cx) => {
        updatePanel({ issuesView: panel.issuesView === "board" ? "list" : "board" })
        cx.notify()
      },
      handle: this.handle,
      focusPanel: (cx) => {
        this.handle.focus()
        setPanelFocus("agents", true)
        cx.notify()
      },
      onKeyDown: (e, cx) => this.onKeyDown(e, cx),
      width: this.width,
      resize: (width, cx) => {
        const room = width / Number(settings().zoom ?? 1)

        if (room === this.width) return
        this.width = room
        cx.notify()
      },
      toggleGroup: (status, cx) => {
        if (!flipped.delete(status)) flipped.add(status)

        if (!narrowed) updatePanel({ flipped: [...flipped] })

        cx.notify()
      },
      openArtifact: (rel) => {
        const folder = bundle?.info

        if (folder && chosen && member && member.machine !== undefined)
          showPanelFile(
            { ...artifactFile(folder, rel, member.machine, fullName(chosen.group)), shownAt: Date.now() },
            true,
          )
      },
    }

    return inspectorView(theme, chosen, member, bundle, state, this.now, ui)
  }
}
