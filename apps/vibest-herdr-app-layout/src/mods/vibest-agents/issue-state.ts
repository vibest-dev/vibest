import { githubRepositories } from "@vibest/state/github-pull"
import { artifactHeading, bringColumn, IssueDetails, type IssueFilter, revealIssue } from "@vibest/state/issues"
import type { ProjectBundle } from "@vibest/state/panel-data"
import type { FileIssue } from "@vibest/state/panel-file"
import type { IssuesView, PanelState } from "@vibest/state/panel-state"
import { ISSUE_ORDER } from "@vibest/state/project-focus"
import type { VibestIssue, VibestIssueStatus } from "@vibest/state/project-focus"
import type { ProjectMember } from "@vibest/state/project-groups"
import { isDisconnected, type VibestState } from "@vibest/state/vibest-model"
import { InputState, ScrollHandle } from "gpui-base"
import type { AsyncContext, Context } from "gpui-kit"
import { notify, readTextFile } from "herdr"

import { LIST_DEFAULT } from "../../shared/beside.ts"
import { isMarkdown } from "../../shared/file-editor.ts"
import { openPanelIssue, panelShownAt, takePanelIssue, updatePanel } from "../../shared/panel-tabs.ts"
import { linkedSession, updateIssue } from "../../shared/vibest-source.ts"

export class IssueState {
  readonly search = InputState.new({ placeholder: "Search issues" })
  readonly statusSearch = InputState.new({ placeholder: "Set status" })
  readonly filterSearch = InputState.new({ placeholder: "Filter statuses" })
  readonly rename = InputState.new()
  readonly statuses = new Set<VibestIssueStatus>()
  readonly scroll = ScrollHandle.new()
  readonly columns = new Map(ISSUE_ORDER.map((status) => [status, ScrollHandle.new()]))
  menu = ""
  editing: VibestIssue | null = null
  editingOnPage = false
  endedOpen = new Set<string>()
  listWidth = LIST_DEFAULT
  first = 0
  hereView: IssuesView | null = null
  readonly more = new Map<VibestIssueStatus, number>()
  hoveredIssueId: string | null = null
  inputFocused = false
  match = 0
  count = 0
  reveal = false
  away = false
  projectId = ""
  environmentId = ""
  pullMachine: string | null | undefined
  pending: string | null = null
  marked: string | null = null
  memberKey = ""
  details = new IssueDetails()
  readonly searchFolds = new Set<string>()

  constructor(readonly cx: AsyncContext) {
    for (const input of [this.search, this.rename, this.statusSearch, this.filterSearch]) {
      input.on("focus", (_, focused) => {
        this.inputFocused = true
        focused.notify()
      })
      input.on("blur", (_, blurred) => {
        this.inputFocused = false

        if (input === this.rename) {
          this.editing = null
          this.editingOnPage = false
        }

        blurred.notify()
      })
    }

    this.search.on("change", (_, changed) => {
      this.marked = null
      this.searchFolds.clear()
      this.match = 0
      this.first = 0
      this.reveal = true
      changed.notify()
    })
    this.search.on("submit", (event, submitted) => {
      if (!this.count) return
      this.match = (this.match + (event.shift ? -1 : 1) + this.count) % this.count
      this.reveal = true
      submitted.notify()
    })
    this.statusSearch.on("change", (_, changed) => changed.notify())
    this.filterSearch.on("change", (_, changed) => changed.notify())
    this.rename.on("submit", (_, submitted) => {
      const title = this.rename.value().trim()

      if (!this.editing || !title) return

      if (title !== this.editing.title) this.save(this.editing, { title })
      this.editing = null
      this.editingOnPage = false
      submitted.notify()
    })
  }

  close(): void {
    this.search.release()
    this.statusSearch.release()
    this.filterSearch.release()
    this.rename.release()
    this.scroll.release()

    for (const scroll of this.columns.values()) scroll.release()
  }

  setMenu(id: string, cx: Context): void {
    this.menu = id
    this.statusSearch.set_value("")
    this.filterSearch.set_value("")
    cx.notify()
  }

  setHovered(issueId: string | null, cx: Context): void {
    if (this.hoveredIssueId === issueId) return
    this.hoveredIssueId = issueId
    cx.notify()
  }

  showMore(status: VibestIssueStatus, cx: Context): void {
    this.more.set(status, (this.more.get(status) ?? 0) + 1)
    cx.notify()
  }

  bring(at: number, columns: number, cx: Context): void {
    this.first = bringColumn(this.first, at, columns)
    cx.notify()
  }

  startRename(issue: VibestIssue, cx: Context, onPage = false): void {
    this.setMenu("", cx)
    this.editing = issue
    this.editingOnPage = onPage
    this.rename.set_value(issue.title)
    this.rename.set_selected_range({ start: 0, end: issue.title.length })
    this.rename.focus()
  }

  follow(bundle: ProjectBundle, panel: PanelState): readonly string[] {
    this.pending = takePanelIssue() ?? this.pending

    if (!this.pending) return panel.flipped
    const found = bundle.issues.find((issue) => issue.issueId === this.pending)

    if (!found) return panel.flipped
    const flipped = revealIssue(panel, found.status)
    updatePanel({ flipped }, bundle.memberKey)
    openPanelIssue(bundle.environmentId, found, false, bundle.memberKey)
    this.search.set_value("")
    this.statuses.clear()
    this.marked = this.pending
    this.pending = null
    this.reveal = true

    return flipped
  }

  save(issue: VibestIssue, payload: { title: string } | { status: VibestIssueStatus }): void {
    const environmentId = this.environmentId
    this.cx.spawn(async () => {
      await updateIssue(issue, environmentId, payload).catch(() => {
        notify({ title: "Couldn't update I-" + issue.number, level: "error" })
      })
    })
  }

  sync(
    member: ProjectMember,
    bundle: ProjectBundle,
    state: VibestState,
    canRead: boolean,
    filter: IssueFilter,
    focused: boolean,
    openRef: FileIssue | null = null,
  ): void {
    this.pullMachine = githubRepositories(member.project.project.repositories).length ? member.machine : undefined
    this.projectId = member.project.project.projectId
    this.away = isDisconnected(state, member.environmentId)

    if (this.memberKey !== bundle.memberKey) {
      this.memberKey = bundle.memberKey
      this.environmentId = bundle.environmentId
      this.menu = ""
      this.editing = null
      this.editingOnPage = false
      this.endedOpen.clear()
      this.more.clear()
      this.first = 0
      this.hoveredIssueId = null
      this.details = new IssueDetails()
    }

    const details = this.details
    details.show(panelShownAt(), window.is_window_active(), focused)
    details.setSessions(state)

    if (!canRead) return
    const { sessions, files } = details.reads(bundle.issues, filter)

    if (openRef !== null) {
      const shown = bundle.issues.find((each) => each.issueId === openRef.issueId)

      if (shown) {
        const extra = details.reads([shown], { query: " ", statuses: new Set(), view: "list", flipped: new Set() })

        for (const [key, ref] of extra.sessions) sessions.set(key, ref)

        for (const rel of extra.files) files.add(rel)
      }
    }

    for (const [key, ref] of sessions) {
      this.cx.spawn(async (task) => {
        const session = await linkedSession(ref).catch((): undefined => undefined)

        if (!session) return
        details.past.set(key, {
          title: session.title,
          state: session.state,
          harness: session.harness,
          activeAt: session.activeAt ?? session.createdAt,
        })
        task.notify()
      })
    }

    const folder = bundle.info?.artifacts
    const on = member.machine
    const docs = [...files].filter(isMarkdown)

    if (folder && on !== undefined && docs.length)
      this.cx.spawn(async (task) => {
        await Promise.all(
          docs.map(async (rel) => {
            const text = await readTextFile(`${folder}/${rel}`, { on }).catch((): null => null)

            if (text !== null) details.headings.set(rel, artifactHeading(text))
          }),
        )
        task.notify()
      })
  }
}
