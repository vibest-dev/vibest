import { githubRepositories } from "@vibest/state/github-pull"
import { artifactHeading, IssueDetails, type IssueFilter, revealIssue } from "@vibest/state/issues"
import type { ProjectBundle } from "@vibest/state/panel-data"
import type { PanelState } from "@vibest/state/panel-state"
import { ISSUE_ORDER } from "@vibest/state/project-focus"
import type { VibestIssue, VibestIssueStatus } from "@vibest/state/project-focus"
import type { ProjectMember } from "@vibest/state/project-groups"
import type { VibestState } from "@vibest/state/vibest-model"
import { InputState, ScrollHandle } from "gpui-base"
import type { AsyncContext, Context } from "gpui-kit"
import { notify, readTextFile } from "herdr"

import { isMarkdown } from "../../shared/file-editor.ts"
import { panelShownAt, takePanelIssue, updatePanel } from "../../shared/panel-tabs.ts"
import { createIssue, linkedSession, updateIssue } from "../../shared/vibest-source.ts"

export class IssueState {
  readonly search = InputState.new({ placeholder: "Search issues" })
  readonly statusSearch = InputState.new({ placeholder: "Set status" })
  readonly filterSearch = InputState.new({ placeholder: "Filter statuses" })
  readonly rename = InputState.new()
  readonly title = InputState.new({ placeholder: "Title" })
  readonly statuses = new Set<VibestIssueStatus>()
  readonly scroll = ScrollHandle.new()
  readonly columns = new Map(ISSUE_ORDER.map((status) => [status, ScrollHandle.new()]))
  menu = ""
  editing: VibestIssue | null = null
  inputFocused = false
  match = 0
  count = 0
  reveal = false
  projectId = ""
  environmentId = ""
  pullMachine: string | null | undefined
  creating = false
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

        if (input === this.rename) this.editing = null
        blurred.notify()
      })
    }

    this.title.on("submit", () => this.create())
    this.search.on("change", (_, changed) => {
      this.marked = null
      this.searchFolds.clear()
      this.match = 0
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
      submitted.notify()
    })
  }

  close(): void {
    this.search.release()
    this.statusSearch.release()
    this.filterSearch.release()
    this.rename.release()
    this.title.release()
    this.scroll.release()

    for (const scroll of this.columns.values()) scroll.release()
  }

  setMenu(id: string, cx: Context): void {
    this.menu = id
    this.statusSearch.set_value("")
    this.filterSearch.set_value("")
    cx.notify()
  }

  startRename(issue: VibestIssue, cx: Context): void {
    this.setMenu("", cx)
    this.editing = issue
    this.rename.set_value(issue.title)
    this.rename.set_selected_range({ start: 0, end: issue.title.length })
    this.rename.focus()
  }

  create(): void {
    const title = this.title.value().trim()

    if (!title || this.creating) return
    this.creating = true
    const { projectId, environmentId } = this
    this.cx.spawn(async (task) => {
      const issue = await createIssue(projectId, environmentId, title).catch((): null => null)

      this.creating = false

      if (!issue) notify({ title: "Couldn't create the issue", level: "error" })
      else {
        this.pending = issue.issueId
        this.title.set_value("")
        window.close_dialog()
      }

      task.notify()
    })
  }

  follow(bundle: ProjectBundle, panel: PanelState): readonly string[] {
    this.pending = takePanelIssue() ?? this.pending

    if (!this.pending) return panel.flipped
    const found = bundle.issues.find((issue) => issue.issueId === this.pending)

    if (!found) return panel.flipped
    const flipped = revealIssue(panel, found.status)
    updatePanel({ flipped }, bundle.memberKey)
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
  ): void {
    this.pullMachine = githubRepositories(member.project.project.repositories).length ? member.machine : undefined
    this.projectId = member.project.project.projectId

    if (this.memberKey !== bundle.memberKey) {
      this.memberKey = bundle.memberKey
      this.environmentId = bundle.environmentId
      this.menu = ""
      this.editing = null
      this.details = new IssueDetails()
    }

    const details = this.details
    details.show(panelShownAt(), window.is_window_active(), focused)
    details.setSessions(state)

    if (!canRead) return
    const { sessions, files } = details.reads(bundle.issues, filter)

    for (const [key, ref] of sessions) {
      this.cx.spawn(async (task) => {
        const session = await linkedSession(ref).catch((): undefined => undefined)

        if (!session) return
        details.past.set(key, { title: session.title, state: session.state })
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
