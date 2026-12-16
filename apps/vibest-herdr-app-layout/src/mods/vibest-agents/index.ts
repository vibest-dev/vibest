import { type AsyncContext, type Context, type Element, type FocusHandle, type KeyEvent, View } from "gpui-kit"
import { checking, nextCommand, panes } from "herdr"

import { markPanelClosedNow, setPanelFocus } from "../../shared/panel-focus.ts"
import { closeActivePanelTab, inspectorTab, panelShows, publishBadges, showPanelFile } from "../../shared/panel-tabs.ts"
import { type ProjectMember, projectGroups } from "../../shared/project-groups.ts"
import { focusedVibestSession } from "../../shared/project-tabs-store.ts"
import { pagePlace, selected, viewMode } from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { projectSnapshot, SharedVibestState } from "../../shared/vibest-source.ts"
import { viewState } from "../../shared/view-state.ts"
import type { InspectorUi } from "./inspector-types.ts"
import { IssueState } from "./issue-state.ts"
import {
  activeProjectMember,
  failedBundle,
  type InspectorTab,
  type IssuesView,
  artifactFile,
  loadedBundle,
  mayRead,
  type ProjectBundle,
  withFeedIssues,
} from "./panel-data.ts"
import { inspectorBadges, inspectorView, shownGroup } from "./view.ts"

const CLOCK_MS = 30_000

const memberKeyOf = (member: ProjectMember): string => `${member.environmentId}:${member.project.project.projectId}`

const emptyBundle = (member: ProjectMember): ProjectBundle => ({
  memberKey: memberKeyOf(member),
  directory: member.project.project.directory,
  environmentId: member.environmentId,
  loading: true,
  issues: [],
  loadFailed: false,
  attention: [],
  info: null,
  notes: null,
  loadedAt: 0,
})

export default class Agents extends View {
  now: number
  startedAt: number
  feed: SharedVibestState
  cx: AsyncContext
  tab: InspectorTab
  flipped: Set<string>
  issuesView: IssuesView
  issues: IssueState
  handle: FocusHandle
  bundles: Map<string, ProjectBundle>
  inFlight: Set<string>
  again: Set<string>
  activeMember: ProjectMember | null
  seenChange: number

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.now = Date.now()
    this.startedAt = this.now
    this.feed = new SharedVibestState()
    this.cx = cx
    this.handle = cx.focus_handle()
    this.tab = inspectorTab()
    this.flipped = new Set()
    this.issuesView = viewState.issuesView.get()
    this.issues = new IssueState(cx)
    this.bundles = new Map()
    this.inFlight = new Set()
    this.again = new Set()
    this.activeMember = null
    this.seenChange = 0

    if (checking()) return

    cx.spawn(async () => {
      for (;;) {
        if ((await nextCommand()) === "focus") {
          this.handle.focus()
          setPanelFocus("agents", true)
        }
      }
    })

    cx.timer.every(CLOCK_MS, (ticked) => {
      this.now = Date.now()
      ticked.notify()
    })
  }

  refreshMember(member: ProjectMember): void {
    const key = memberKeyOf(member)

    if (!mayRead(this.feed.state, this.feed.lease, member, this.startedAt, Date.now())) return

    if (this.inFlight.has(key)) {
      this.again.add(key)

      return
    }

    this.inFlight.add(key)

    const existing = this.bundles.get(key) ?? emptyBundle(member)

    this.bundles.set(key, { ...existing, loading: true })

    this.cx.spawn(async (task) => {
      const next = await projectSnapshot(member.project.project.projectId, member.environmentId, member.machine).then(
        (snap) => loadedBundle(existing, snap, Date.now()),
        () => failedBundle(existing),
      )

      this.bundles.set(key, next)

      this.inFlight.delete(key)

      if (this.again.delete(key)) this.refreshMember(member)

      task.notify()
    })
  }

  close(): void {
    setPanelFocus("agents", false)
    this.issues.close()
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

  followTabs(member: ProjectMember | null): void {
    const tab = inspectorTab()
    const opened = tab !== this.tab

    this.tab = tab

    if (member !== null && !checking() && opened) this.refreshMember(member)
  }

  render(): Element {
    const state = this.feed.state
    const groups = projectGroups(state)
    const chosen = viewMode() === "space" ? null : shownGroup(groups, selected(groups))
    const focusedTarget = checking() ? null : focusedVibestSession(groups, state.sessions, panes())

    const fallbackEnvironmentId =
      pagePlace(() => groups)?.environmentId ?? focusedTarget?.session.session.environmentId ?? null

    const member = activeProjectMember(chosen?.group, chosen?.top ?? null, fallbackEnvironmentId)
    const previousKey = this.activeMember ? memberKeyOf(this.activeMember) : null
    const nextKey = member ? memberKeyOf(member) : null

    this.activeMember = member

    if (!checking() && member !== null && nextKey !== null) {
      const existing = this.bundles.get(nextKey)

      if (!existing || nextKey !== previousKey || member.project.changedAt !== this.seenChange) {
        this.refreshMember(member)
      }

      this.seenChange = member.project.changedAt
    }

    this.followTabs(member)

    const loaded = nextKey ? (this.bundles.get(nextKey) ?? null) : null

    const bundle = withFeedIssues(loaded, member?.project.project.projectId, this.feed.issues)

    const query = this.tab === "issues" ? this.issues.search.value().trim() : ""
    const flipped = query ? this.issues.searchFolds : this.flipped
    const issueFilter = { query, flipped, view: this.issuesView, statuses: this.issues.statuses }

    if (!checking()) {
      const focused = this.handle.is_focused() || this.issues.inputFocused
      const showing = this.tab === "issues" && panelShows("agents")

      if (showing && bundle && member) {
        const canRead = mayRead(state, this.feed.lease, member, this.startedAt, Date.now())
        this.issues.sync(member, bundle, state, canRead, issueFilter, focused)
      }

      setPanelFocus("agents", focused)
      publishBadges(inspectorBadges(chosen, bundle))
    }

    const ui: InspectorUi = {
      tab: this.tab,
      now: this.now,
      flipped,
      issueFilter,
      issues: this.issues,
      toggleIssuesView: (cx) => {
        this.issuesView = this.issuesView === "board" ? "list" : "board"
        viewState.issuesView.set(this.issuesView)
        cx.notify()
      },
      handle: this.handle,
      focusPanel: (cx) => {
        this.handle.focus()
        setPanelFocus("agents", true)
        cx.notify()
      },
      onKeyDown: (e, cx) => this.onKeyDown(e, cx),
      toggleGroup: (status, cx) => {
        if (!flipped.delete(status)) flipped.add(status)

        cx.notify()
      },
      openArtifact: (rel) => {
        const folder = bundle?.info?.artifacts

        if (folder && chosen && member && member.machine !== undefined)
          showPanelFile(artifactFile(folder, rel, member.machine, chosen.group.label))
      },
    }

    return inspectorView(themeColors(), chosen, member, bundle, state, this.now, ui)
  }
}
