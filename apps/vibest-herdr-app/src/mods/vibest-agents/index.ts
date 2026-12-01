import { InputState } from "gpui-base"
import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { checking, panes } from "herdr"

import { inspectorTab, publishBadges, refreshAsked, showPanelTab } from "../../shared/panel-tabs.ts"
import { type MachineMember, projectGroups } from "../../shared/project-groups.ts"
import { focusedProjectTarget, readProjectTabs } from "../../shared/project-tabs-store.ts"
import { selected } from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import {
  everywhere,
  isNotFoundError,
  listProjectArtifacts,
  projectAttention,
  projectInfo,
  projectTasks,
  readProjectFile,
  replyAttention,
  resolveAttention,
  VibestFeed,
  type VibestProjectInfo,
} from "../../shared/vibest-source.ts"
import { activeProjectMember, type InspectorTab, NOTES_DOC_ID } from "./panel-data.ts"
import { type InspectorUi, inspectorBadges, inspectorView, type ProjectBundle, shownGroup } from "./view.ts"

const CLOCK_MS = 30_000
const REFRESH_MS = 12_000

const memberKeyOf = (member: MachineMember): string => `${member.machine}:${member.project.id}`

const docAbsolutePath = (info: VibestProjectInfo, docId: string): string =>
  docId === NOTES_DOC_ID ? info.notes : `${info.artifacts}/${docId}`

const emptyBundle = (member: MachineMember): ProjectBundle => ({
  memberKey: memberKeyOf(member),
  directory: member.project.directory,
  machine: member.machine,
  loading: true,
  tasks: [],
  tasksNote: "",
  attention: [],
  info: null,
  artifacts: [],
  docs: {},
  docsLoading: new Set(),
  docsError: "",
  loadedAt: 0,
})

export default class Agents extends View {
  now: number
  feed: VibestFeed
  cx: AsyncContext
  tab: InspectorTab
  refreshSeen: string
  completedOpen: boolean
  replyingId: string | null
  replySending: boolean
  replyError: string
  replyInput: InputState
  bundles: Map<string, ProjectBundle>
  inFlight: Set<string>
  selectedDocs: Map<string, string>
  activeMember: MachineMember | null

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.now = Date.now()
    this.feed = new VibestFeed()
    this.cx = cx
    this.tab = inspectorTab()
    this.refreshSeen = refreshAsked()
    this.completedOpen = false
    this.replyingId = null
    this.replySending = false
    this.replyError = ""
    this.bundles = new Map()
    this.inFlight = new Set()
    this.selectedDocs = new Map()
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
      if (this.activeMember !== null) this.refreshMember(this.activeMember, false)
    })
  }

  selectedDocFor(memberKey: string): string {
    return this.selectedDocs.get(memberKey) ?? NOTES_DOC_ID
  }

  loadDoc(member: MachineMember, docId: string): void {
    const key = memberKeyOf(member)
    const current = this.bundles.get(key)

    if (!current?.info) return

    if (current.docsLoading.has(docId)) return

    const nextLoading = new Set(current.docsLoading)

    nextLoading.add(docId)
    this.bundles.set(key, { ...current, docsLoading: nextLoading })

    const absPath = docAbsolutePath(current.info, docId)

    this.cx.spawn(async (task) => {
      const content = await readProjectFile(absPath, member.machine).catch((): null => null)
      const latest = this.bundles.get(key)

      if (!latest) return

      const afterLoading = new Set(latest.docsLoading)

      afterLoading.delete(docId)
      this.bundles.set(key, {
        ...latest,
        docs: { ...latest.docs, [docId]: content },
        docsLoading: afterLoading,
      })
      task.notify()
    })
  }

  refreshMember(member: MachineMember, forceDoc: boolean): void {
    const key = memberKeyOf(member)

    if (this.inFlight.has(key)) return

    this.inFlight.add(key)

    const existing = this.bundles.get(key) ?? emptyBundle(member)

    this.bundles.set(key, { ...existing, loading: true })

    this.cx.spawn(async (task) => {
      let tasks = existing.tasks
      let tasksNote = ""
      let attention = existing.attention
      let info = existing.info
      let artifacts = existing.artifacts
      let docsError = ""

      try {
        tasks = await projectTasks(member.project.directory, member.machine)
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err))

        tasks = []
        tasksNote = isNotFoundError(error) ? `Tasks require a newer vibestd on ${member.machine}.` : error.message
      }

      try {
        attention = await projectAttention(member.project.directory, member.machine)
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err))

        attention = []

        if (tasksNote === "" && !isNotFoundError(error)) tasksNote = error.message
      }

      try {
        info = await projectInfo(member.project.directory, member.machine)
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err))

        docsError = error.message
      }

      if (info) {
        artifacts = await listProjectArtifacts(info.artifacts, member.machine).catch((): string[] => [])
      }

      const docId = this.selectedDocFor(key)
      let docs = this.bundles.get(key)?.docs ?? existing.docs

      if (info && (forceDoc || this.tab === "notes" || !(docId in docs))) {
        const content = await readProjectFile(docAbsolutePath(info, docId), member.machine).catch((): null => null)

        docs = { ...docs, [docId]: content }
      }

      const latestLoading = this.bundles.get(key)?.docsLoading ?? new Set<string>()

      this.bundles.set(key, {
        memberKey: key,
        directory: member.project.directory,
        machine: member.machine,
        loading: false,
        tasks,
        tasksNote,
        attention,
        info,
        artifacts,
        docs,
        docsLoading: latestLoading,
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
        this.refreshMember(member, false)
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

        this.refreshMember(member, false)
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
    const asked = refreshAsked()
    const again = asked !== this.refreshSeen
    const opened = tab !== this.tab && tab !== "agents"

    this.tab = tab
    this.refreshSeen = asked

    if (member !== null && !checking() && (again || opened)) this.refreshMember(member, again || tab === "notes")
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
        this.refreshMember(member, this.tab === "notes")
      }
    }

    this.followTabs(member)

    const bundle = nextKey ? (this.bundles.get(nextKey) ?? null) : null

    if (!checking()) publishBadges(inspectorBadges(chosen, bundle))
    const selectedDoc = nextKey ? this.selectedDocFor(nextKey) : NOTES_DOC_ID

    const ui: InspectorUi = {
      tab: this.tab,
      completedOpen: this.completedOpen,
      replyingId: this.replyingId,
      replySending: this.replySending,
      replyError: this.replyError,
      replyInput: this.replyInput,
      selectedDoc,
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
      selectDoc: (docId, cx) => {
        if (member === null || nextKey === null) return

        this.selectedDocs.set(nextKey, docId)
        this.loadDoc(member, docId)
        cx.notify()
      },
      openArtifact: (relPath, cx) => {
        if (member === null || nextKey === null) return

        showPanelTab("notes")
        this.selectedDocs.set(nextKey, relPath)
        this.loadDoc(member, relPath)
        cx.notify()
      },
    }

    return inspectorView(themeColors(), chosen, member, bundle, state, this.now, ui)
  }
}
