import { InputState, ScrollHandle } from "gpui-base"
import type { AsyncContext, Context } from "gpui-kit"
import { notify, readTextFile } from "herdr"

import { isMarkdown } from "../../shared/file-editor.ts"
import type { ProjectMember } from "../../shared/project-groups.ts"
import { sessionKey, type VibestSession } from "../../shared/vibest-model.ts"
import { projectSessions, updateIssue, type VibestIssue, type VibestIssueStatus } from "../../shared/vibest-source.ts"
import { artifactHeading, type PastSession } from "./issue-data.ts"
import { artifactFile, artifactRelPath, ISSUE_ORDER, type ProjectBundle } from "./panel-data.ts"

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
  live = new Map<string, VibestSession>()
  past = new Map<string, PastSession | null>()
  headings = new Map<string, string>()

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

  sync(member: ProjectMember, bundle: ProjectBundle, sessions: readonly VibestSession[], canRead: boolean): void {
    if (this.memberKey !== bundle.memberKey) {
      this.memberKey = bundle.memberKey
      this.environmentId = bundle.environmentId
      this.menu = ""
      this.editing = null
      this.past = new Map()
      this.headings = new Map()
    }

    this.live = new Map(sessions.map((s) => [sessionKey(s.session), s]))

    if (!canRead) return

    const { past, headings } = this
    const files: { rel: string; path: string; on: string | null }[] = []
    let missing = false

    for (const issue of bundle.issues) {
      for (const ref of issue.sessions) {
        const key = sessionKey(ref)

        if (this.live.has(key) || past.has(key)) continue
        past.set(key, null)
        missing = true
      }

      if (!bundle.info || member.machine === undefined) continue

      for (const ref of issue.artifacts) {
        const rel = artifactRelPath(ref)

        if (!rel || !isMarkdown(rel) || headings.has(rel)) continue
        headings.set(rel, "")
        files.push({ rel, ...artifactFile(bundle.info.artifacts, rel, member.machine) })
      }
    }

    if (missing)
      this.cx.spawn(async (task) => {
        const list = await projectSessions(member.project.project.projectId, member.environmentId).catch(
          (): never[] => [],
        )

        for (const s of list) {
          const key = sessionKey(s)

          if (past.has(key)) past.set(key, { title: s.title, state: s.state })
        }

        task.notify()
      })

    if (files.length)
      this.cx.spawn(async (task) => {
        await Promise.all(
          files.map(async ({ rel, path, on }) => {
            const text = await readTextFile(path, { on }).catch((): null => null)

            if (text) headings.set(rel, artifactHeading(text))
          }),
        )
        task.notify()
      })
  }
}
