import { isNarrowed } from "@vibest/state/issues"
import { agentRows, artifactFile, steadyAgents, mayRead, withFeedIssues } from "@vibest/state/panel-data"
import { isInspectorTab } from "@vibest/state/panel-state"
import type { InspectorTab } from "@vibest/state/panel-tabs"
import { openIssueCount, projectRows } from "@vibest/state/project-focus"
import { fullName, hasRepositories, type ProjectMember } from "@vibest/state/project-groups"
import { type AsyncContext, type Context, type Element, type FocusHandle, type KeyEvent, View } from "gpui-kit"
import { checking, nextCommand, panes, settings, terminals } from "herdr"

import { readWorkContext } from "../../shared/git-read.ts"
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
  handle: FocusHandle
  reads: ProjectReads
  activeMember: ProjectMember | null
  seenChange: number
  seenMachine: string | null | undefined
  seenShown: number
  width: number

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.now = Date.now()
    this.feed = new SharedVibestState()
    this.cx = cx
    this.handle = cx.focus_handle()
    this.tab = "overview"
    this.library = new Library(cx.focus_handle())
    this.work = new WorkContextState(readWorkContext)
    this.issues = new IssueState(cx)
    this.reads = new ProjectReads({
      snapshot: projectSnapshot,
      mayRead: (member) => mayRead(this.feed.state, this.feed.harnesses, member),
    })
    this.activeMember = null
    this.seenChange = 0
    this.seenMachine = undefined
    this.seenShown = 0
    this.width = 0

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

    return inspectorView(themeColors(), chosen, member, bundle, state, this.now, ui)
  }
}
