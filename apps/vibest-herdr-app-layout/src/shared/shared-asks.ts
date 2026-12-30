import { surfaceOf } from "@vibest/a2ui/surface"
import type { Project } from "@vibest/schema/project"
import type { Waiting } from "@vibest/state/asked"
import { issueUpdate } from "@vibest/state/attention"
import type { VibestAttention, VibestIssue } from "@vibest/state/project-focus"
import {
  type IssueUpdate,
  isDisconnected,
  sessionKey,
  type VibestSession,
  type VibestState,
} from "@vibest/state/vibest-model"
import type { AsyncContext } from "gpui-kit"
import { checking } from "herdr"

import { AgentQuestions } from "./agent-questions.ts"
import { filledIn, mountUi, type ShownUi } from "./attention-card.ts"
import { askKey } from "./attention-selection.ts"
import { KeptDrafts } from "./kept-drafts.ts"
import { KeyedLookup, type LookupEntry } from "./keyed-lookup.ts"
import { attentionUi, issueOf, linkedSession, projectFolder } from "./vibest-source.ts"

export type AskContext = Pick<VibestSession["session"], "title" | "harness" | "task" | "directory">

export interface OwnDraft {
  text: string
  error: string | null
}

class SharedAsks {
  readonly uis = new Map<string, ShownUi>()
  readonly ownDrafts = new Map<string, OwnDraft>()
  readonly busy = new Set<string>()
  readonly questions = new AgentQuestions(() => this.redraw())
  readonly issues = new KeyedLookup<VibestIssue>()
  readonly askers = new KeyedLookup<AskContext>()
  readonly folders = new KeyedLookup<Project.Folder>()
  private readonly folderRequests = new Map<string, Promise<Project.Folder | null>>()
  private readonly drafts = new KeptDrafts((key) => this.filled(key))
  private waiters: (() => void)[] = []

  changed(): Promise<void> {
    return new Promise((resolve) => this.waiters.push(resolve))
  }

  redraw(): void {
    const { waiters } = this

    this.waiters = []

    for (const wake of waiters) wake()
  }

  filled(key: string): boolean {
    return (
      Boolean(this.questions.drafts.get(key)?.filled) ||
      filledIn(this.uis.get(key)) ||
      (this.ownDrafts.get(key)?.text.trim() ?? "") !== ""
    )
  }

  sending(key: string): boolean {
    return this.busy.has(key) || this.questions.drafts.get(key)?.status === "sending"
  }

  isClosed(state: VibestState, item: Waiting): boolean {
    const key = askKey(item)

    if (this.sending(key)) return false

    if ("agent" in item)
      return (
        this.questions.drafts.get(key)?.status === "closed" ||
        this.questions.status(state, item.agent.session) === "ready"
      )

    return !state.note && !isDisconnected(state, item.environmentId)
  }

  unlisted(open: readonly Waiting[]): Waiting[] {
    const unlisted = this.drafts.unlisted(open)

    for (const drafts of [this.questions.drafts, this.uis, this.ownDrafts]) {
      for (const key of drafts.keys()) if (!this.drafts.has(key)) drafts.delete(key)
    }

    return unlisted
  }

  forget(key: string): void {
    this.drafts.forget(key)
  }

  readFolder(
    cx: AsyncContext,
    environmentId: string,
    projectId: string,
    known?: { readonly folder: Project.Folder | null; readonly memberKey: string | null },
  ): LookupEntry<Project.Folder> {
    const key = `${environmentId}:${projectId}`

    if (known?.folder && known.memberKey === key) return { loading: false, value: known.folder }

    if (checking()) return { loading: false, value: null }

    return this.folders.read(key, (finish) => {
      const pending = projectFolder(projectId, environmentId).catch((): null => null)

      this.folderRequests.set(key, pending)
      cx.spawn(
        async () => {
          const folder = await pending

          if (this.folderRequests.get(key) === pending) this.folderRequests.delete(key)

          finish(folder)
          this.redraw()
        },
        { owner: null },
      )
    })
  }

  retryFolder(environmentId: string, projectId: string): void {
    const key = `${environmentId}:${projectId}`
    const known = this.folders.peek(key)

    if (known !== undefined && !known.loading && known.value === null) this.folders.forget(key)
  }

  async loadFolder(
    cx: AsyncContext,
    environmentId: string,
    projectId: string,
    known?: { readonly folder: Project.Folder | null; readonly memberKey: string | null },
  ): Promise<Project.Folder | null> {
    const key = `${environmentId}:${projectId}`

    if (known?.folder && known.memberKey === key) return known.folder

    if (checking()) return null

    this.retryFolder(environmentId, projectId)
    const entry = this.readFolder(cx, environmentId, projectId, known)

    if (!entry.loading) return entry.value

    return (await this.folderRequests.get(key)) ?? this.folders.peek(key)?.value ?? null
  }

  readUi(cx: AsyncContext, item: VibestAttention): ShownUi | null {
    if (item.ui?.type !== "a2ui" || checking()) return null

    const key = askKey(item)
    const known = this.uis.get(key)

    if (known) return known

    const loading: ShownUi = { state: "loading" }

    this.uis.set(key, loading)
    cx.spawn(
      async () => {
        const result = await attentionUi(item.projectId, item.environmentId, item.attentionId).then(
          (answer): ShownUi => {
            if (answer === null) return { state: "failed", why: "No response from vibest." }

            const surface = surfaceOf(answer.messages)

            return surface === null ? { state: "summary" } : mountUi(surface)
          },
          (cause: unknown): ShownUi => ({
            state: "failed",
            why: cause instanceof Error ? cause.message : String(cause),
          }),
        )

        if (this.uis.get(key) !== loading) return

        this.uis.set(key, result)
        this.redraw()
      },
      { owner: null },
    )

    return loading
  }

  readAsker(cx: AsyncContext, { environmentId, sessionId }: VibestAttention, disconnected: boolean): AskContext | null {
    if (sessionId === null || checking()) return null

    const ref = { environmentId, sessionId }
    const key = sessionKey(ref)

    if (disconnected) {
      const known = this.askers.peek(key)

      return known && !known.loading ? known.value : null
    }

    const entry = this.askers.read(key, (finish) => {
      cx.spawn(
        async () => {
          finish(await linkedSession(ref).catch((): null => null))
          this.redraw()
        },
        { owner: null },
      )
    })

    return entry.loading ? null : entry.value
  }

  readIssue(
    cx: AsyncContext,
    item: VibestAttention,
    disconnected: boolean,
    feedIssues: readonly IssueUpdate[],
    projectIssuesList: readonly VibestIssue[],
  ): VibestIssue | null {
    if (item.issueId === null || checking()) return null

    const update = issueUpdate(feedIssues, item)

    if (update !== null) return update

    const inProject = projectIssuesList.find(
      (issue) => issue.issueId === item.issueId && issue.projectId === item.projectId,
    )

    if (inProject !== undefined) return inProject

    const key = `${item.environmentId}:${item.issueId}`

    if (disconnected) {
      const known = this.issues.peek(key)

      return known && !known.loading ? known.value : null
    }

    const entry = this.issues.read(key, (finish) => {
      cx.spawn(
        async () => {
          finish(await issueOf(item.projectId, item.environmentId, item.issueId!).catch((): null => null))
          this.redraw()
        },
        { owner: null },
      )
    })

    return entry.loading ? null : entry.value
  }
}

export const asks = new SharedAsks()
