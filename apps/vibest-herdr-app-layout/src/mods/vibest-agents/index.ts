import { type AsyncContext, type Context, type Element, type FocusHandle, type KeyEvent, View } from "gpui-kit"
import { checking, nextCommand } from "herdr"

import { markPanelClosedNow, setPanelFocus } from "../../shared/panel-focus.ts"
import { isPanelTab } from "../../shared/panel-state.ts"
import { closeActivePanelTab, readPanel, updatePanel, showPanelFile } from "../../shared/panel-tabs.ts"
import type { ProjectMember } from "../../shared/project-groups.ts"
import { memberKeyOf, panelProject } from "../../shared/project-selection.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { projectSnapshot, SharedVibestState } from "../../shared/vibest-source.ts"
import type { InspectorUi } from "./inspector-types.ts"
import { Library } from "./library.ts"
import {
  failedBundle,
  type InspectorTab,
  artifactFile,
  loadedBundle,
  mayRead,
  type ProjectBundle,
  withFeedIssues,
} from "./panel-data.ts"
import { inspectorBadges, inspectorView } from "./view.ts"

const CLOCK_MS = 30_000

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
  library: Library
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
    this.tab = "overview"
    this.library = new Library()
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
    this.handle.release()
  }

  onKeyDown(e: KeyEvent, cx: Context): void {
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
    const { chosen, member, key: nextKey } = panelProject(state)
    const panel = readPanel(nextKey)
    const tab = panel.active
    const previousKey = this.activeMember ? memberKeyOf(this.activeMember) : null
    const inspector = isPanelTab(tab) && tab !== "files" && tab !== "changes" ? tab : this.tab
    const opened = this.tab !== inspector
    this.tab = inspector
    const flipped = new Set(panel.flipped)

    this.activeMember = member

    if (!checking() && member !== null) {
      const existing = this.bundles.get(nextKey)

      if (!existing || opened || nextKey !== previousKey || member.project.changedAt !== this.seenChange) {
        this.refreshMember(member)
      }

      this.seenChange = member.project.changedAt
    }

    const loaded = nextKey ? (this.bundles.get(nextKey) ?? null) : null

    const bundle = withFeedIssues(loaded, member?.project.project.projectId, this.feed.issues)

    if (!checking()) {
      setPanelFocus("agents", this.handle.is_focused())
      const badges = inspectorBadges(chosen, bundle)

      if (panel.badges.agents !== badges.agents || panel.badges.issues !== badges.issues)
        updatePanel({ badges }, nextKey)
    }

    this.library.follow(tab === "library" ? bundle?.info?.directory : undefined, member?.machine, this.cx)

    const ui: InspectorUi = {
      tab: this.tab,
      now: this.now,
      flipped,
      library: this.library,
      issuesView: panel.issuesView,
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
        updatePanel({ flipped: [...flipped] })

        cx.notify()
      },
      openArtifact: (rel) => {
        const folder = bundle?.info?.artifacts

        if (folder && bundle?.info && member && member.machine !== undefined)
          showPanelFile({
            ...artifactFile(folder, rel, member.machine),
            project: { directory: bundle.info.directory, label: chosen?.group.label ?? "Project" },
          })
      },
    }

    return inspectorView(themeColors(), chosen, member, bundle, state, this.now, ui)
  }
}
