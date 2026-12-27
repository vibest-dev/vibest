import {
  agentRows,
  artifactFile,
  steadyAgents,
  failedBundle,
  loadedBundle,
  mayRead,
  type ProjectBundle,
  withFeedIssues,
} from "@vibest/state/panel-data"
import { isInspectorTab } from "@vibest/state/panel-state"
import type { InspectorTab } from "@vibest/state/panel-tabs"
import { openIssueCount, projectRows } from "@vibest/state/project-focus"
import { hasRepositories, type ProjectMember } from "@vibest/state/project-groups"
import { type AsyncContext, type Context, type Element, type FocusHandle, type KeyEvent, View } from "gpui-kit"
import { checking, nextCommand, panes, terminals } from "herdr"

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
import { themeColors } from "../../shared/theme-colors.ts"
import { projectSnapshot, SharedVibestState } from "../../shared/vibest-source.ts"
import { viewState } from "../../shared/view-state.ts"
import { WorkContextState } from "./context.ts"
import type { InspectorUi } from "./inspector-types.ts"
import { IssueState } from "./issue-state.ts"
import { Library } from "./library.ts"
import { inspectorView } from "./view.ts"

const CLOCK_MS = 30_000
const WORK_MS = 10_000

const emptyBundle = (member: ProjectMember): ProjectBundle => ({
  memberKey: memberKeyOf(member),
  directory: member.project.project.directory,
  environmentId: member.environmentId,
  loading: true,
  issues: [],
  loadFailed: false,
  info: null,
  notes: null,
  loadedAt: 0,
})

export default class Agents extends View {
  now: number
  feed: SharedVibestState
  cx: AsyncContext
  tab: InspectorTab
  library: Library
  work: WorkContextState
  issues: IssueState
  handle: FocusHandle
  bundles: Map<string, ProjectBundle>
  inFlight: Set<string>
  again: Set<string>
  activeMember: ProjectMember | null
  seenChange: number
  seenMachine: string | null | undefined
  seenShown: number

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.now = Date.now()
    this.feed = new SharedVibestState()
    this.cx = cx
    this.handle = cx.focus_handle()
    this.tab = "overview"
    this.library = new Library(cx.focus_handle())
    this.work = new WorkContextState()
    this.issues = new IssueState(cx)
    this.bundles = new Map()
    this.inFlight = new Set()
    this.again = new Set()
    this.activeMember = null
    this.seenChange = 0
    this.seenMachine = undefined
    this.seenShown = 0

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

  refreshMember(member: ProjectMember): void {
    const key = memberKeyOf(member)

    if (this.inFlight.has(key)) {
      this.again.add(key)

      return
    }

    this.inFlight.add(key)

    this.bundles.set(key, { ...(this.bundles.get(key) ?? emptyBundle(member)), loading: true, loadFailed: false })

    this.cx.spawn(async (task) => {
      const next = await projectSnapshot(member.project.project.projectId, member.environmentId, member.machine).then(
        (snap) => loadedBundle(this.bundles.get(key)!, snap, Date.now()),
        () => failedBundle(this.bundles.get(key)!),
      )

      this.bundles.set(key, next)

      this.inFlight.delete(key)

      if (this.again.delete(key) && mayRead(this.feed.state, this.feed.harnesses, member)) this.refreshMember(member)

      task.notify()
    })
  }

  close(): void {
    setPanelFocus("agents", false)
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
      const existing = this.bundles.get(nextKey)

      const changed = member.project.changedAt !== this.seenChange || member.machine !== this.seenMachine

      if (!existing || opened || nextKey !== previousKey || changed) this.refreshMember(member)

      this.seenChange = member.project.changedAt
      this.seenMachine = member.machine
    }

    const projectId = member?.project.project.projectId
    const bundle = withFeedIssues(this.bundles.get(nextKey) ?? null, projectId, this.feed.issues)

    if (bundle !== null) this.bundles.set(nextKey, bundle)

    const showing = this.tab === "issues" && panelShows("agents")

    const folds = !checking() && showing && bundle ? this.issues.follow(bundle, panel) : panel.flipped

    if (!showing) this.issues.marked = null
    const query = this.tab === "issues" ? this.issues.search.value().trim() : ""
    const flipped = query ? this.issues.searchFolds : new Set(folds)
    const issueFilter = { query, flipped, view: panel.issuesView, statuses: this.issues.statuses }

    const agents =
      this.tab === "agents"
        ? agentRows(
            chosen?.top ?? null,
            steadyAgents(projectRows(chosen?.group), bundle?.issues ?? []),
            pinnedTerminals(terminals()),
            flipped,
          )
        : []

    if (!checking()) {
      const focused = this.handle.is_focused() || this.library.list.focused || this.issues.inputFocused

      if (showing && bundle && member) {
        this.issues.sync(member, bundle, state, canRead, issueFilter, focused)
      }

      setPanelFocus("agents", focused)
      const issues = bundle ? openIssueCount(bundle.issues) : 0

      if (panel.badges.issues !== issues) updatePanel({ badges: { ...panel.badges, issues } }, nextKey)
    }

    if (this.tab === "overview" && panelShows("agents")) {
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
    }

    this.library.follow(tab === "library" ? bundle?.info?.directory : undefined, member?.machine, flipped, this.cx)

    const ui: InspectorUi = {
      tab: this.tab,
      agents,
      now: this.now,
      flipped,
      library: this.library,
      work: this.work,
      attention: viewState.attention
        .get()
        .filter((item) => item.projectId === projectId && item.environmentId === member?.environmentId),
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
      toggleGroup: (status, cx) => {
        if (!flipped.delete(status)) flipped.add(status)

        if (!query) updatePanel({ flipped: [...flipped] })

        cx.notify()
      },
      openArtifact: (rel) => {
        const folder = bundle?.info

        if (folder && chosen && member && member.machine !== undefined)
          showPanelFile({ ...artifactFile(folder, rel, member.machine, chosen.group.label), shownAt: Date.now() }, true)
      },
    }

    return inspectorView(themeColors(), chosen, member, bundle, state, this.now, ui)
  }
}
