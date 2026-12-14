import { InputState } from "gpui-base"
import { type AsyncContext, type Context, type Element, type FocusHandle, type KeyEvent, View } from "gpui-kit"
import { checking, nextCommand, panes } from "herdr"

import { markPanelClosedNow, setPanelFocus } from "../../shared/panel-focus.ts"
import { closeActivePanelTab, inspectorTab, publishBadges, showPanelFile } from "../../shared/panel-tabs.ts"
import { type ProjectMember, projectGroups } from "../../shared/project-groups.ts"
import { focusedVibestSession } from "../../shared/project-tabs-store.ts"
import { selected, startRequest, stoppedRef } from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import {
  attentionUi,
  projectSnapshot,
  replyAttention,
  resolveAttention,
  SharedVibestState,
  type VibestAttention,
} from "../../shared/vibest-source.ts"
import { viewState } from "../../shared/view-state.ts"
import { mountUi, releaseUi } from "./attention-card.ts"
import { type Surface, surfaceOf } from "./attention-ui.ts"
import type { InspectorUi, ShownUi } from "./inspector-types.ts"
import {
  activeProjectMember,
  type BundleFailure,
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
  failure: null,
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
  replyingId: string | null
  replySending: boolean
  replyInput: InputState
  handle: FocusHandle
  inputFocused = false
  bundles: Map<string, ProjectBundle>
  inFlight: Set<string>
  again: Set<string>
  activeMember: ProjectMember | null
  seenChange: number
  uis: Map<string, ShownUi>

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.now = Date.now()
    this.startedAt = this.now
    this.feed = new SharedVibestState()
    this.cx = cx
    this.handle = cx.focus_handle()
    this.inputFocused = false
    this.tab = inspectorTab()
    this.flipped = new Set()
    this.issuesView = viewState.issuesView.get()
    this.replyingId = null
    this.replySending = false
    this.bundles = new Map()
    this.inFlight = new Set()
    this.again = new Set()
    this.activeMember = null
    this.seenChange = 0
    this.uis = new Map()
    this.replyInput = InputState.new({ placeholder: "Type reply and press Enter…" })
    this.replyInput.on("focus", (_e, focused) => {
      this.inputFocused = true
      setPanelFocus("agents", true)
      focused.notify()
    })
    this.replyInput.on("blur", (_e, blurred) => {
      this.inputFocused = false
      setPanelFocus("agents", this.handle.is_focused())
      blurred.notify()
    })
    this.replyInput.on("submit", (_e, submitted) => {
      if (this.replyingId !== null) this.submitReply(this.replyingId, submitted)
    })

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
        () => failedBundle(existing, "load"),
      )

      this.bundles.set(key, next)
      this.forgetUis(key, next.attention)

      this.inFlight.delete(key)

      if (this.again.delete(key)) this.refreshMember(member)

      task.notify()
    })
  }

  failed(member: ProjectMember, failure: BundleFailure): void {
    const key = memberKeyOf(member)

    this.bundles.set(key, failedBundle(this.bundles.get(key) ?? emptyBundle(member), failure))
  }

  uiOf(item: VibestAttention, memberKey: string): ShownUi | null {
    if (item.ui?.type !== "a2ui" || checking()) return null

    const key = `${memberKey}:${item.attentionId}`
    const known = this.uis.get(key)

    if (known) return known

    const member = this.activeMember
    const loading: ShownUi = { state: "loading", memberKey }

    this.uis.set(key, loading)

    this.cx.spawn(async (task) => {
      const surface = await attentionUi(member.project.project.projectId, member.environmentId, item.attentionId).then(
        (answer): Surface | null => (answer === null ? null : surfaceOf(answer.messages)),
        (): Surface | null => null,
      )

      if (this.uis.get(key) !== loading) return

      this.uis.set(key, surface === null ? { state: "summary", memberKey } : mountUi(memberKey, surface))
      task.notify()
    })

    return loading
  }

  forgetUis(memberKey: string, open: readonly VibestAttention[]): void {
    const kept = new Set(open.map((item) => `${memberKey}:${item.attentionId}`))

    for (const [id, shown] of this.uis) {
      if (shown.memberKey !== memberKey || kept.has(id)) continue

      releaseUi(shown)
      this.uis.delete(id)
    }
  }

  submitReply(id: string, cx: Context): void {
    const message = this.replyInput.value().trim()

    if (message !== "") this.answer(id, message, cx)
  }

  answer(id: string, message: string, cx: Context): void {
    const member = this.activeMember

    if (!member || this.replySending) return

    this.replySending = true
    cx.notify()

    this.cx.spawn(async (task) => {
      await replyAttention(member.project.project.projectId, member.environmentId, id, message).then(
        () => {
          if (this.activeMember && memberKeyOf(this.activeMember) === memberKeyOf(member) && this.replyingId === id) {
            this.replyingId = null
            this.replyInput.set_value("")
          }

          const key = `${memberKeyOf(member)}:${id}`
          const shown = this.uis.get(key)

          if (shown?.state === "drawn") this.uis.set(key, { ...shown, answered: true })

          this.refreshMember(member)
        },
        () => this.failed(member, "reply"),
      )
      this.replySending = false
      task.notify()
    })
  }

  dismissAttention(id: string, cx: Context): void {
    const member = this.activeMember

    if (!member || this.replySending) return

    this.replySending = true
    cx.notify()

    this.cx.spawn(async (task) => {
      await resolveAttention(member.project.project.projectId, member.environmentId, id).then(
        () => {
          if (this.activeMember && memberKeyOf(this.activeMember) === memberKeyOf(member) && this.replyingId === id) {
            this.replyingId = null
            this.replyInput.set_value("")
          }

          this.refreshMember(member)
        },
        () => this.failed(member, "dismiss"),
      )
      this.replySending = false
      task.notify()
    })
  }

  close(): void {
    this.inputFocused = false
    setPanelFocus("agents", false)
    this.replyInput.release()
    this.handle.release()

    for (const shown of this.uis.values()) releaseUi(shown)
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

  followTabs(member: ProjectMember | null): void {
    const tab = inspectorTab()
    const opened = tab !== this.tab

    this.tab = tab

    if (member !== null && !checking() && opened) this.refreshMember(member)
  }

  render(): Element {
    const state = this.feed.state
    const groups = projectGroups(state)
    const chosen = shownGroup(groups, selected(groups))
    const focusedTarget = checking() ? null : focusedVibestSession(groups, state.sessions, panes())
    const start = checking() ? null : startRequest()
    const stopped = checking() ? null : stoppedRef()

    const fallbackEnvironmentId =
      (chosen && stopped?.projectKey === chosen.group.key ? stopped.environmentId : null) ??
      (chosen && start?.key === chosen.group.key ? start.environmentId : null) ??
      focusedTarget?.session.session.environmentId ??
      null

    const member = activeProjectMember(chosen?.group, chosen?.top ?? null, fallbackEnvironmentId)
    const previousKey = this.activeMember ? memberKeyOf(this.activeMember) : null
    const nextKey = member ? memberKeyOf(member) : null

    this.activeMember = member

    if (!checking() && member !== null && nextKey !== null) {
      const existing = this.bundles.get(nextKey)

      if (nextKey !== previousKey && this.replyingId !== null) {
        this.replyingId = null
      }

      if (!existing || nextKey !== previousKey || member.project.changedAt !== this.seenChange) {
        this.refreshMember(member)
      }

      this.seenChange = member.project.changedAt
    }

    this.followTabs(member)

    const loaded = nextKey ? (this.bundles.get(nextKey) ?? null) : null

    const bundle = withFeedIssues(loaded, member?.project.project.projectId, this.feed.issues)

    if (!checking()) {
      setPanelFocus("agents", this.handle.is_focused() || this.inputFocused)

      if (chosen !== null) publishBadges(chosen.group.key, inspectorBadges(chosen, bundle))
    }

    const ui: InspectorUi = {
      tab: this.tab,
      now: this.now,
      flipped: this.flipped,
      issuesView: this.issuesView,
      toggleIssuesView: (cx) => {
        this.issuesView = this.issuesView === "board" ? "list" : "board"
        viewState.issuesView.set(this.issuesView)
        cx.notify()
      },
      replyingId: this.replyingId,
      replySending: this.replySending,
      replyInput: this.replyInput,
      handle: this.handle,
      focusPanel: (cx) => {
        this.handle.focus()
        setPanelFocus("agents", true)
        cx.notify()
      },
      onKeyDown: (e, cx) => this.onKeyDown(e, cx),
      toggleGroup: (status, cx) => {
        if (!this.flipped.delete(status)) this.flipped.add(status)

        cx.notify()
      },
      toggleReply: (id, cx) => {
        this.replyingId = this.replyingId === id ? null : id
        this.replyInput.set_value("")

        if (this.replyingId !== null) this.replyInput.focus()

        cx.notify()
      },
      submitReply: (id, cx) => this.submitReply(id, cx),
      dismissAttention: (id, cx) => this.dismissAttention(id, cx),
      uiOf: (item) => (nextKey === null ? null : this.uiOf(item, nextKey)),
      answer: (id, message, cx) => this.answer(id, message, cx),
      openArtifact: (rel) => {
        const folder = bundle?.info?.artifacts

        if (folder && member && member.machine !== undefined) showPanelFile(artifactFile(folder, rel, member.machine))
      },
    }

    return inspectorView(themeColors(), chosen, member, bundle, state, this.now, ui)
  }
}
