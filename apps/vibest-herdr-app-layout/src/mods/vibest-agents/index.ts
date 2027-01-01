import { EARLIER_PAGE, endedAgentsUnder } from "@vibest/state/earlier"
import { githubRepositories } from "@vibest/state/github-pull"
import { isNarrowed, issuesViewFor, wholeColumns } from "@vibest/state/issues"
import { agentRows, artifactFile, steadyAgents, mayRead, withFeedIssues } from "@vibest/state/panel-data"
import { issueFile, type PanelFile } from "@vibest/state/panel-file"
import { isInspectorTab, listOpen, listShown, visibleDoc } from "@vibest/state/panel-state"
import type { InspectorTab } from "@vibest/state/panel-tabs"
import { openIssueCount, projectRows, type VibestIssue } from "@vibest/state/project-focus"
import {
  activeProjectMember,
  fullName,
  hasRepositories,
  type ProjectGroup,
  type ProjectMember,
} from "@vibest/state/project-groups"
import { EMPTY_READY, readyToReview, seenStamp, sessionNeeds } from "@vibest/state/review"
import {
  isDisconnected,
  sameSession,
  sessionKey,
  type SessionRef,
  type VibestSession,
} from "@vibest/state/vibest-model"
import { ScrollHandle } from "gpui-base"
import {
  type AsyncContext,
  type Context,
  type Element,
  type FocusHandle,
  type KeyEvent,
  type MouseButtonEvent,
  View,
} from "gpui-kit"
import { checking, exec, nextCommand, notify, panes, settings, terminals } from "herdr"

import { AttentionView } from "../../shared/attention-view.ts"
import { RecentListOpen } from "../../shared/beside.ts"
import { iconPlace } from "../../shared/card.ts"
import { readReviewWork, readWorkContext } from "../../shared/git-read.ts"
import type { GitHubPlace } from "../../shared/github.ts"
import { markPanelClosedNow, setPanelFocus } from "../../shared/panel-focus.ts"
import {
  closeActivePanelTab,
  openPanelIssue,
  panelShownAt,
  panelShows,
  readPanel,
  showPanelChanges,
  showPanelFile,
  updatePanel,
} from "../../shared/panel-tabs.ts"
import { pinnedTerminals } from "../../shared/pinned-terminals.ts"
import { memberKeyOf, panelProject } from "../../shared/project-selection.ts"
import { focusedVibestSession } from "../../shared/project-tabs-store.ts"
import { ProjectTiles } from "../../shared/project-tile.ts"
import { peekSession } from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { PANEL_INSET, SECTION_GAP } from "../../shared/tokens.ts"
import { TILE_SM } from "../../shared/tool-tile.ts"
import {
  launch,
  markSeen,
  projectSnapshot,
  projectStoppedSessions,
  SharedVibestState,
} from "../../shared/vibest-source.ts"
import { viewState } from "../../shared/view-state.ts"
import { WorkContextState } from "./context.ts"
import type { InspectorUi, ListedSession } from "./inspector-types.ts"
import { IssueState } from "./issue-state.ts"
import { Library } from "./library.ts"
import { ProjectReads } from "./project-reads.ts"
import { githubPullReader, pullsDemand, ReviewPulls } from "./review-pulls.ts"
import { ReviewWork } from "./review-work.ts"
import { inspectorView } from "./view.ts"

const CLOCK_MS = 30_000
const WORK_MS = 10_000
const ISSUE_COLUMN_MIN = 240

export default class Agents extends View {
  now: number
  feed: SharedVibestState
  cx: AsyncContext
  tab: InspectorTab
  library: Library
  work: WorkContextState
  issues: IssueState
  attentionView: AttentionView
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
  reviewWork: ReviewWork
  reviewPulls: ReviewPulls
  recentOpen: RecentListOpen
  activeListTab: "issues" | "library" | null
  markedSeen: Map<string, string>
  unfoldedReady: Set<string>
  hoveredReady: string | null

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.now = Date.now()
    this.feed = new SharedVibestState()
    this.cx = cx
    this.handle = cx.focus_handle()
    this.tab = "overview"
    this.library = new Library(cx.focus_handle())
    this.library.init(cx, (focused) =>
      setPanelFocus("agents", focused || this.handle.is_focused() || this.library.focused),
    )
    this.work = new WorkContextState(readWorkContext)
    this.issues = new IssueState(cx)
    this.attentionView = new AttentionView(cx, this.feed, {
      isPage: false,
      onFocusChange: (focused) => setPanelFocus("agents", focused || this.handle.is_focused()),
      onFocusContainer: () => this.handle.focus(),
    })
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
    this.reviewWork = new ReviewWork(readReviewWork)
    this.reviewPulls = new ReviewPulls(githubPullReader(exec))
    this.recentOpen = new RecentListOpen()
    this.activeListTab = null
    this.markedSeen = new Map()
    this.unfoldedReady = new Set()
    this.hoveredReady = null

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
    this.attentionView.close()
    this.overviewScroll.release()
    this.issues.close()
    this.library.close()
    this.handle.release()
  }

  onKeyDown(e: KeyEvent, cx: Context): void {
    this.recentOpen.clearPress()

    if (e.key === "escape" && this.issues.editing) {
      this.issues.editing = null
      this.issues.editingOnPage = false
      this.handle.focus()
      cx.stop_propagation()
      cx.notify()

      return
    }

    if (this.tab === "attention" && this.attentionView.onKeyDown(e, cx)) return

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

  openListItem(tab: "issues" | "library", file: PanelFile, keep: boolean): void {
    if (keep) this.recentOpen.clear()
    else this.recentOpen.record(tab, file)

    showPanelFile(file, keep)
  }

  onMouseDown(e: MouseButtonEvent, cx: Context): boolean {
    const kept = this.recentOpen.take(this.activeListTab, e.position)

    if (kept !== null) {
      showPanelFile(kept, true)
      cx.notify()

      return true
    }

    this.recentOpen.notePress(e.position)
    this.handle.focus()
    setPanelFocus("agents", true)
    cx.notify()

    return false
  }

  render(): Element {
    const state = this.feed.state
    const { chosen, member, key: nextKey, groups, sessions } = panelProject(state)
    const panel = readPanel(nextKey, member)
    const tab = panel.active
    const keptIssue = visibleDoc(panel)?.issue ?? null
    const openIssue = listOpen(panel, "issues")?.issue ?? null
    const openLibraryDoc = listOpen(panel, "library")
    const previousKey = this.activeMember ? memberKeyOf(this.activeMember) : null
    const inspector = isInspectorTab(tab) ? tab : this.tab
    const shownAt = panelShownAt()
    const opened = this.tab !== inspector || shownAt !== this.seenShown
    this.tab = inspector
    this.seenShown = shownAt
    this.activeListTab = keptIssue === null && (this.tab === "issues" || this.tab === "library") ? this.tab : null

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

    const showingIssues = (keptIssue !== null || this.tab === "issues") && panelShows("agents")

    const folds = !checking() && showingIssues && bundle ? this.issues.follow(bundle, panel) : panel.flipped

    if (!showingIssues) this.issues.marked = null
    const query = this.tab === "issues" ? this.issues.search.value().trim() : ""
    const { statuses } = this.issues
    const narrowed = this.tab === "issues" && isNarrowed({ query, statuses })
    const flipped = narrowed ? this.issues.searchFolds : new Set(folds)

    const issueColumns =
      openIssue !== null || this.width <= 0
        ? 1
        : wholeColumns(this.width - 2 * PANEL_INSET, ISSUE_COLUMN_MIN, SECTION_GAP)

    const issueFilter = {
      query,
      flipped,
      view: issuesViewFor(issueColumns, this.issues.hereView, panel.issuesView),
      statuses,
      more: this.issues.more,
    }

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
        this.handle.is_focused() || this.library.focused || this.issues.inputFocused || this.attentionView.focused

      if (showingIssues && bundle && member) {
        this.issues.sync(member, bundle, state, canRead, issueFilter, focused, keptIssue ?? openIssue)
      }

      setPanelFocus("agents", focused)
      const issues = bundle ? openIssueCount(bundle.issues) : 0

      if (panel.badges.issues !== issues) updatePanel({ badges: { ...panel.badges, issues } }, nextKey)
    }

    const attentionOpen = panel.open.includes("attention")
    const attentionShown = keptIssue === null && this.tab === "attention" && panelShows("agents")
    const overviewShown = keptIssue === null && this.tab === "overview" && panelShows("agents")

    if (!checking()) {
      if (chosen && !attentionOpen) this.attentionView.clearProjectScope(chosen.group.key)

      if (!attentionShown) this.attentionView.leave()

      if ((overviewShown || attentionShown) && chosen) this.tiles.find([chosen.group])
    }

    if (overviewShown) {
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
      this.reviewWork.leave()
    }

    this.pruneMarkedSeen(sessions)

    const ready =
      overviewShown && chosen && bundle && !bundle.loading
        ? readyToReview(chosen.group.sessions, bundle.issues, this.feed.replies, (s) => this.isMarkedSeen(s))
        : EMPTY_READY

    const changesMemberOf = (s: VibestSession): ProjectMember | null => {
      const place = activeProjectMember(chosen?.group, s)

      if (
        !place ||
        !hasRepositories(place) ||
        isDisconnected(state, place.environmentId) ||
        place.machine === undefined
      )
        return null

      return place
    }

    const activeIssueRef = keptIssue ?? openIssue

    const activeIssue =
      showingIssues && bundle && activeIssueRef
        ? (bundle.issues.find((each) => each.issueId === activeIssueRef.issueId) ?? null)
        : null

    const demand =
      !checking() && chosen
        ? pullsDemand({
            overviewShown,
            showingIssues,
            projectKey: nextKey,
            ready,
            activeIssue,
            bundleLoadedAt: bundle?.loadedAt ?? 0,
          })
        : null

    const repos =
      (overviewShown || demand !== null) && member ? githubRepositories(member.project.project.repositories) : []

    const pullMachine =
      repos.length > 0 && member && !isDisconnected(state, member.environmentId) ? member.machine : undefined

    const ghPlace: GitHubPlace | null =
      demand !== null && member && pullMachine !== undefined && repos.length > 0
        ? {
            on: pullMachine,
            cwd: member.project.project.directory,
            owners: sessions
              .filter((s) => s.session.environmentId === member.environmentId)
              .map((s) => ({
                sessionId: s.session.sessionId,
                directory: s.session.directory,
                title: s.session.title,
              })),
            repositories: repos,
          }
        : null

    if (!checking()) {
      if (overviewShown && chosen) {
        const shownReady = ready.agents.flatMap((agent) =>
          this.unfoldedReady.has(sessionKey(agent.session.session))
            ? [agent.session, ...agent.children.map((child) => child.session)]
            : [agent.session],
        )

        this.reviewWork.sync(shownReady, (s) => changesMemberOf(s)?.machine, this.cx)
      }

      this.reviewPulls.follow(nextKey, demand, ghPlace, this.cx)
    }

    const onDocFocus = (focused: boolean): void => {
      setPanelFocus("agents", focused || this.handle.is_focused() || this.library.focused)
    }

    const openArtifact = (rel: string): void => {
      const folder = bundle?.info

      if (folder && chosen && member && member.machine !== undefined)
        showPanelFile(
          { ...artifactFile(folder, rel, member.machine, fullName(chosen.group)), shownAt: Date.now() },
          false,
        )
    }

    this.library.follow(
      keptIssue === null && tab === "library" ? bundle?.info?.directory : undefined,
      member?.machine,
      flipped,
      openLibraryDoc,
      nextKey,
      this.cx,
      onDocFocus,
    )

    const theme = themeColors()
    const projectTile = chosen ? iconPlace(this.tiles.tile(chosen.group, null, theme.raised, undefined, TILE_SM)) : null

    const changesTargetOf = (s: VibestSession) => {
      const place = changesMemberOf(s)

      return chosen && place
        ? {
            projectKey: chosen.group.key,
            environmentId: place.environmentId,
            projectId: place.project.project.projectId,
            directory: s.session.directory,
          }
        : null
    }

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
      changesTargetOf,
      now: this.now,
      flipped,
      library: this.library,
      work: this.work,
      attention: viewState.attention
        .get()
        .filter((item) => item.projectId === projectId && item.environmentId === member?.environmentId),
      groups,
      projectTile,
      attentionView: this.attentionView,
      overviewScroll: this.overviewScroll,
      overviewVisible: overviewShown,
      attentionVisible: attentionShown,
      savedAttentionQuestion: panel.openQuestion ?? null,
      panelKey: nextKey,
      ready: {
        ready,
        knownPulls: this.reviewPulls.rows(nextKey),
        pullMachine,
        now: this.now,
        hovered: this.hoveredReady,
        unfolded: this.unfoldedReady,
        workOf: (s) => this.reviewWork.said(s, changesMemberOf(s)?.machine),
        hasChanges: (s) => changesTargetOf(s) !== null,
        openChanges: (s) => {
          const target = changesTargetOf(s)

          if (target) showPanelChanges(target)
        },
        hover: (key, cx) => {
          if (key === this.hoveredReady) return
          this.hoveredReady = key
          cx.notify()
        },
        toggleHelpers: (key, cx) => {
          if (!this.unfoldedReady.delete(key)) this.unfoldedReady.add(key)
          cx.notify()
        },
        dismiss: (list, cx) => this.dismissReady(list, cx),
        openIssue: (issue: VibestIssue) => {
          if (member) openPanelIssue(member.environmentId, issue)
        },
        openArtifact,
      },
      issueFilter,
      issues: this.issues,
      openIssue,
      keptIssue,
      issuesListShown: listShown(panel, "issues"),
      openLibraryDoc,
      libraryListShown: listShown(panel, "library"),
      onDocFocus,
      openListIssue: (issue, keep) => {
        if (member) this.openListItem("issues", issueFile(member.environmentId, issue), keep)
      },
      openListDoc: (file, keep) => this.openListItem("library", file, keep),
      onMouseDown: (e, cx) => this.onMouseDown(e, cx),
      toggleIssuesView: (columns, cx) => {
        const next = issueFilter.view === "board" ? "list" : "board"

        if (columns < 3) this.issues.hereView = next
        else updatePanel({ issuesView: next })

        cx.notify()
      },
      issueColumns,
      handle: this.handle,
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
      openArtifact,
    }

    return inspectorView(theme, chosen, member, bundle, state, this.now, ui)
  }

  private pruneMarkedSeen(sessions: readonly VibestSession[]): void {
    if (this.markedSeen.size === 0) return

    const byKey = new Map(sessions.map((s) => [sessionKey(s.session), s]))

    for (const [key, stamp] of this.markedSeen) {
      const live = byKey.get(key)

      if (!live || sessionNeeds(live) !== "look" || seenStamp(live) !== stamp) this.markedSeen.delete(key)
    }
  }

  private isMarkedSeen(session: VibestSession): boolean {
    return this.markedSeen.get(sessionKey(session.session)) === seenStamp(session)
  }

  private dismissReady(sessions: readonly VibestSession[], cx: Context): void {
    for (const s of sessions) {
      if (sessionNeeds(s) !== "look") continue

      const key = sessionKey(s.session)
      const stamp = seenStamp(s)

      if (this.markedSeen.get(key) === stamp) continue

      this.markedSeen.set(key, stamp)

      if (s.session.needs !== "look") continue

      this.cx.spawn(async (task) => {
        try {
          await markSeen(s.session)
        } catch {
          if (this.markedSeen.get(key) === stamp) this.markedSeen.delete(key)
          notify({ title: "Couldn't mark as seen", level: "error" })
          task.notify()
        }
      })
    }

    cx.notify()
  }
}
