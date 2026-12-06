import { InputState } from "gpui-base"
import { type AsyncContext, type Context, type Element, type FocusHandle, type KeyEvent, View } from "gpui-kit"
import { checking, nextCommand, panes } from "herdr"

import { markPanelClosedNow, setPanelFocus } from "../../shared/panel-focus.ts"
import { closeActivePanelTab, inspectorTab, publishBadges, showPanelFile } from "../../shared/panel-tabs.ts"
import { type MachineMember, projectGroups } from "../../shared/project-groups.ts"
import { focusedProjectTarget, readProjectTabs } from "../../shared/project-tabs-store.ts"
import { selected } from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { LOCAL, type VibestProject } from "../../shared/vibest-model.ts"
import {
  everywhere,
  projectSnapshot,
  replyAttention,
  resolveAttention,
  type ProjectSnapshot,
  VibestFeed,
} from "../../shared/vibest-source.ts"
import { activeProjectMember, type InspectorTab } from "./panel-data.ts"
import { type InspectorUi, inspectorBadges, inspectorView, type ProjectBundle, shownGroup } from "./view.ts"

const CLOCK_MS = 30_000

const memberKeyOf = (member: MachineMember): string => `${member.machine}:${member.project.id}`

const emptyBundle = (member: MachineMember): ProjectBundle => ({
  memberKey: memberKeyOf(member),
  directory: member.project.directory,
  machine: member.machine,
  loading: true,
  issues: [],
  issuesNote: "",
  attention: [],
  info: null,
  notes: null,
  docsError: "",
  loadedAt: 0,
})

export default class Agents extends View {
  now: number
  feed: VibestFeed
  cx: AsyncContext
  tab: InspectorTab
  flipped: Set<string>
  replyingId: string | null
  replySending: boolean
  replyError: string
  replyInput: InputState
  handle: FocusHandle
  inputFocused = false
  bundles: Map<string, ProjectBundle>
  inFlight: Set<string>
  again: Set<string>
  activeMember: MachineMember | null
  seenProject: VibestProject | null

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.now = Date.now()
    this.feed = new VibestFeed()
    this.cx = cx
    this.handle = cx.focus_handle()
    this.inputFocused = false
    this.tab = inspectorTab()
    this.flipped = new Set()
    this.replyingId = null
    this.replySending = false
    this.replyError = ""
    this.bundles = new Map()
    this.inFlight = new Set()
    this.again = new Set()
    this.activeMember = null
    this.seenProject = null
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

    this.feed.start(cx)

    cx.timer.every(CLOCK_MS, (ticked) => {
      this.now = Date.now()
      ticked.notify()
    })
  }

  refreshMember(member: MachineMember): void {
    const key = memberKeyOf(member)

    if (this.inFlight.has(key)) {
      this.again.add(key)

      return
    }

    this.inFlight.add(key)

    const existing = this.bundles.get(key) ?? emptyBundle(member)

    this.bundles.set(key, { ...existing, loading: true })

    this.cx.spawn(async (task) => {
      const snap = await projectSnapshot(member.project.directory, member.machine).catch(
        (err: Error): ProjectSnapshot => ({
          issues: [],
          attention: [],
          info: existing.info,
          notes: existing.notes,
          error: err.message,
        }),
      )

      const { issues, attention, info, notes } = snap
      const issuesNote = snap.error
      const docsError = snap.error

      this.bundles.set(key, {
        memberKey: key,
        directory: member.project.directory,
        machine: member.machine,
        loading: false,
        issues,
        issuesNote,
        attention,
        info,
        notes,
        docsError,
        loadedAt: Date.now(),
      })

      this.inFlight.delete(key)

      if (this.again.delete(key)) this.refreshMember(member)

      task.notify()
    })
  }

  submitReply(id: string, cx: Context): void {
    const member = this.activeMember
    const message = this.replyInput.value().trim()

    if (!member || this.replySending) return

    if (message === "") {
      this.replyError = "Enter a reply message."
      cx.notify()

      return
    }

    this.replySending = true
    this.replyError = ""
    cx.notify()

    this.cx.spawn(async (task) => {
      try {
        await replyAttention(member.project.directory, id, message, member.machine)
        this.replyingId = null
        this.replyInput.set_value("")
        this.replyError = ""
        this.refreshMember(member)
      } catch (err) {
        this.replyError = err instanceof Error ? err.message : String(err)
      } finally {
        this.replySending = false
        task.notify()
      }
    })
  }

  dismissAttention(id: string, cx: Context): void {
    const member = this.activeMember

    if (!member || this.replySending) return

    this.replySending = true
    cx.notify()

    this.cx.spawn(async (task) => {
      try {
        await resolveAttention(member.project.directory, id, member.machine)

        if (this.replyingId === id) {
          this.replyingId = null
          this.replyInput.set_value("")
          this.replyError = ""
        }

        this.refreshMember(member)
      } catch (err) {
        this.replyError = err instanceof Error ? err.message : String(err)
      } finally {
        this.replySending = false
        task.notify()
      }
    })
  }

  close(): void {
    this.inputFocused = false
    setPanelFocus("agents", false)
    this.replyInput.release()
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

  followTabs(member: MachineMember | null): void {
    const tab = inspectorTab()
    const opened = tab !== this.tab && tab !== "agents"

    this.tab = tab

    if (member !== null && !checking() && opened) this.refreshMember(member)
  }

  render(): Element {
    const state = everywhere(this.feed.state)
    const groups = projectGroups(state)
    const chosen = shownGroup(groups, selected(groups))
    const focusedTarget = checking() ? null : focusedProjectTarget(readProjectTabs(), groups, state.sessions, panes())

    const fallbackMachine = focusedTarget
      ? focusedTarget.kind === "session"
        ? focusedTarget.session.machine
        : focusedTarget.entry.machine
      : null

    const member = activeProjectMember(chosen?.group, chosen?.top ?? null, fallbackMachine)
    const previousKey = this.activeMember ? memberKeyOf(this.activeMember) : null
    const nextKey = member ? memberKeyOf(member) : null

    this.activeMember = member

    if (!checking() && member !== null && nextKey !== null) {
      const existing = this.bundles.get(nextKey)

      if (nextKey !== previousKey && this.replyingId !== null) {
        this.replyingId = null
        this.replyError = ""
      }

      if (!existing || nextKey !== previousKey || member.project !== this.seenProject) {
        this.refreshMember(member)
      }

      this.seenProject = member.project
    }

    this.followTabs(member)

    const bundle = nextKey ? (this.bundles.get(nextKey) ?? null) : null

    if (!checking()) {
      setPanelFocus("agents", this.handle.is_focused() || this.inputFocused)
      publishBadges(inspectorBadges(chosen, bundle))
    }

    const ui: InspectorUi = {
      tab: this.tab,
      flipped: this.flipped,
      replyingId: this.replyingId,
      replySending: this.replySending,
      replyError: this.replyError,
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
        this.replyError = ""
        this.replyInput.set_value("")

        if (this.replyingId !== null) this.replyInput.focus()

        cx.notify()
      },
      submitReply: (id, cx) => this.submitReply(id, cx),
      dismissAttention: (id, cx) => this.dismissAttention(id, cx),
      openArtifact: (relPath) => {
        if (member === null || bundle?.info == null) return

        showPanelFile({
          path: `${bundle.info.artifacts}/${relPath}`,
          on: member.machine === LOCAL ? null : member.machine,
        })
      },
    }

    return inspectorView(themeColors(), chosen, member, bundle, state, this.now, ui)
  }
}
