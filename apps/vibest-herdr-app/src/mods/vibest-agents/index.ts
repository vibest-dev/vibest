import { InputState } from "gpui-base"
import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { checking, panes } from "herdr"

import { inspectorTab, panelShows, publishBadges, showPanelFile } from "../../shared/panel-tabs.ts"
import { type MachineMember, projectGroups } from "../../shared/project-groups.ts"
import { focusedProjectTarget, readProjectTabs } from "../../shared/project-tabs-store.ts"
import { selected } from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { LOCAL } from "../../shared/vibest-model.ts"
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
const REFRESH_MS = 12_000
const IDLE_MS = 120_000

const memberKeyOf = (member: MachineMember): string => `${member.machine}:${member.project.id}`

const emptyBundle = (member: MachineMember): ProjectBundle => ({
  memberKey: memberKeyOf(member),
  directory: member.project.directory,
  machine: member.machine,
  loading: true,
  tasks: [],
  tasksNote: "",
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
  completedOpen: boolean
  replyingId: string | null
  replySending: boolean
  replyError: string
  replyInput: InputState
  bundles: Map<string, ProjectBundle>
  inFlight: Set<string>
  activeMember: MachineMember | null

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.now = Date.now()
    this.feed = new VibestFeed()
    this.cx = cx
    this.tab = inspectorTab()
    this.completedOpen = false
    this.replyingId = null
    this.replySending = false
    this.replyError = ""
    this.bundles = new Map()
    this.inFlight = new Set()
    this.activeMember = null
    this.replyInput = InputState.new({ placeholder: "Type reply and press Enter…" })
    this.replyInput.on("submit", (_e, submitted) => {
      if (this.replyingId !== null) this.submitReply(this.replyingId, submitted)
    })

    if (checking()) return

    this.feed.start(cx)

    cx.timer.every(CLOCK_MS, (ticked) => {
      this.now = Date.now()
      ticked.notify()
    })

    cx.timer.every(REFRESH_MS, () => {
      const member = this.activeMember

      if (member === null) return

      const watching = this.tab !== "agents" && panelShows("agents")
      const loadedAt = this.bundles.get(memberKeyOf(member))?.loadedAt ?? 0

      if (watching || Date.now() - loadedAt > IDLE_MS) this.refreshMember(member)
    })
  }

  refreshMember(member: MachineMember): void {
    const key = memberKeyOf(member)

    if (this.inFlight.has(key)) return

    this.inFlight.add(key)

    const existing = this.bundles.get(key) ?? emptyBundle(member)

    this.bundles.set(key, { ...existing, loading: true })

    this.cx.spawn(async (task) => {
      const snap = await projectSnapshot(member.project.directory, member.machine).catch(
        (err: Error): ProjectSnapshot => ({
          tasks: [],
          attention: [],
          info: existing.info,
          notes: existing.notes,
          error: err.message,
        }),
      )

      const { tasks, attention, info, notes } = snap
      const tasksNote = snap.error
      const docsError = snap.error

      this.bundles.set(key, {
        memberKey: key,
        directory: member.project.directory,
        machine: member.machine,
        loading: false,
        tasks,
        tasksNote,
        attention,
        info,
        notes,
        docsError,
        loadedAt: Date.now(),
      })

      this.inFlight.delete(key)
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

      if (!existing || nextKey !== previousKey) {
        this.refreshMember(member)
      }
    }

    this.followTabs(member)

    const bundle = nextKey ? (this.bundles.get(nextKey) ?? null) : null

    if (!checking()) publishBadges(inspectorBadges(chosen, bundle))

    const ui: InspectorUi = {
      tab: this.tab,
      completedOpen: this.completedOpen,
      replyingId: this.replyingId,
      replySending: this.replySending,
      replyError: this.replyError,
      replyInput: this.replyInput,
      toggleCompleted: (cx) => {
        this.completedOpen = !this.completedOpen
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
