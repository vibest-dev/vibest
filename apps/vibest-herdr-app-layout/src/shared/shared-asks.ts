import type { Project } from "@vibest/schema/project"
import type { Waiting } from "@vibest/state/asked"
import type { VibestIssue } from "@vibest/state/project-focus"
import { isDisconnected, type VibestSession, type VibestState } from "@vibest/state/vibest-model"

import { AgentQuestions } from "./agent-questions.ts"
import { filledIn, type ShownUi } from "./attention-card.ts"
import { askKey } from "./attention-selection.ts"
import { KeptDrafts } from "./kept-drafts.ts"
import { KeyedLookup } from "./keyed-lookup.ts"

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
}

export const asks = new SharedAsks()
