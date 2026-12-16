import { InputState, ScrollHandle } from "gpui-base"
import type { AsyncContext, Context } from "gpui-kit"
import { notify, readTextFile } from "herdr"

import { isMarkdown } from "../../shared/file-editor.ts"
import type { ProjectMember } from "../../shared/project-groups.ts"
import { sessionKey, type VibestSession } from "../../shared/vibest-model.ts"
import {
  environmentSessions,
  updateIssue,
  type VibestIssue,
  type VibestIssueStatus,
} from "../../shared/vibest-source.ts"
import { artifactHeading, IssueDetails, type IssueFilter } from "./issue-data.ts"
import { artifactFile, ISSUE_ORDER, type ProjectBundle } from "./panel-data.ts"

export class IssueState {
  readonly search = InputState.new({ placeholder: "Search issues" })
  readonly statusSearch = InputState.new({ placeholder: "Filter statuses" })
  readonly rename = InputState.new()
  readonly statuses = new Set<VibestIssueStatus>()
  readonly scroll = ScrollHandle.new()
  readonly columns = new Map(ISSUE_ORDER.map((status) => [status, ScrollHandle.new()]))
  menu = ""
  editing: VibestIssue | null = null
  inputFocused = false
  match = 0
  count = 0
  reveal = false
  environmentId = ""
  memberKey = ""
  details = new IssueDetails()
  readonly searchFolds = new Set<string>()

  constructor(readonly cx: AsyncContext) {
    for (const input of [this.search, this.rename, this.statusSearch]) {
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

    this.search.on("change", (_, changed) => {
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
    this.rename.release()
    this.scroll.release()

    for (const scroll of this.columns.values()) scroll.release()
  }

  setMenu(id: string, cx: Context): void {
    this.menu = id
    this.statusSearch.set_value("")
    cx.notify()
  }

  startRename(issue: VibestIssue, cx: Context): void {
    this.setMenu("", cx)
    this.editing = issue
    this.rename.set_value(issue.title)
    this.rename.set_selected_range({ start: 0, end: issue.title.length })
    this.rename.focus()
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
    sessions: readonly VibestSession[],
    canRead: boolean,
    filter: IssueFilter,
  ): void {
    if (this.memberKey !== bundle.memberKey) {
      this.memberKey = bundle.memberKey
      this.environmentId = bundle.environmentId
      this.menu = ""
      this.editing = null
      this.details = new IssueDetails()
    }

    const details = this.details
    details.live = new Map(sessions.map((s) => [sessionKey(s.session), s]))

    if (!canRead) return
    const { environments, files } = details.reads(bundle.issues, bundle.loadedAt, filter)

    for (const owner of environments) {
      this.cx.spawn(async (task) => {
        const list = await environmentSessions(owner, true).catch((): never[] => [])

        for (const s of list) {
          const key = sessionKey(s)

          if (details.past.has(key)) details.past.set(key, { title: s.title, state: s.state })
        }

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
            const file = artifactFile(folder, rel, on)
            const text = await readTextFile(file.path, { on }).catch((): null => null)

            if (text !== null) details.headings.set(rel, artifactHeading(text))
          }),
        )
        task.notify()
      })
  }
}
