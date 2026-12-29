import type { Waiting } from "@vibest/state/asked"
import { isDisconnected, type VibestSession, type VibestState } from "@vibest/state/vibest-model"

import { AgentQuestions, applyAgentDraft, extractAgentDraft } from "./agent-questions.ts"
import { applyAskDraft, extractAskDraft, filledIn, type ShownUi } from "./attention-card.ts"
import { type SharedDraft, withDraft } from "./attention-drafts.ts"
import { askKey } from "./attention-selection.ts"
import { KeptDrafts } from "./kept-drafts.ts"
import type { QuestionAnswer } from "./question-answer.ts"
import { viewState } from "./view-state.ts"

export type AskContext = Pick<VibestSession["session"], "title" | "harness" | "task">

export interface AskIssue {
  readonly number: number
  readonly title: string
  readonly status: string
}

export interface AskedIssue {
  readonly key: string
  value: AskIssue | null | "loading"
}

export interface Asker {
  readonly key: string
  session: AskContext | null
}

class SharedAsks {
  readonly uis = new Map<string, ShownUi>()
  readonly busy = new Set<string>()
  readonly questions = new AgentQuestions(() => this.redraw())
  issue: AskedIssue | null = null
  asker: Asker | null = null
  private readonly drafts = new KeptDrafts((key) => this.filled(key))
  private readonly synced = new Map<string, string>()
  private waiters: (() => void)[] = []

  changed(): Promise<void> {
    return new Promise((resolve) => this.waiters.push(resolve))
  }

  redraw(): void {
    const { waiters } = this

    this.waiters = []

    for (const wake of waiters) wake()
  }

  private saveDraft(key: string, next: SharedDraft | null): void {
    const encoded = next === null ? "" : JSON.stringify(next)

    if (this.synced.get(key) === encoded) return

    this.synced.set(key, encoded)
    viewState.attentionDrafts.setIfChanged(withDraft(viewState.attentionDrafts.get(), key, next))
  }

  syncAskDraft(key: string): void {
    this.saveDraft(key, extractAskDraft(this.uis.get(key)))
  }

  syncAgentDraft(key: string): void {
    this.saveDraft(key, extractAgentDraft(this.questions.drafts.get(key)))
  }

  hydrateAsk(key: string, shown: ShownUi | null | undefined): void {
    if (!shown || shown.state !== "drawn") return

    const saved = viewState.attentionDrafts.get()[key] ?? null
    const askDraft = saved && saved.kind === "ask" ? saved : null
    const encoded = askDraft ? JSON.stringify(askDraft) : ""

    if (this.synced.get(key) === encoded) return

    this.synced.set(key, encoded)
    applyAskDraft(shown, askDraft)
  }

  hydrateAgent(key: string, draft: QuestionAnswer | undefined): void {
    if (!draft) return

    const saved = viewState.attentionDrafts.get()[key] ?? null
    const agentDraft = saved && saved.kind === "agent" ? saved : null
    const encoded = agentDraft ? JSON.stringify(agentDraft) : ""

    if (this.synced.get(key) === encoded) return

    this.synced.set(key, encoded)
    applyAgentDraft(draft, agentDraft)
  }

  clearDraft(key: string): void {
    this.saveDraft(key, null)
  }

  filled(key: string): boolean {
    return (
      Boolean(this.questions.drafts.get(key)?.filled) ||
      filledIn(this.uis.get(key)) ||
      key in viewState.attentionDrafts.get()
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

    for (const drafts of [this.questions.drafts, this.uis]) {
      for (const key of drafts.keys()) if (!this.drafts.has(key)) drafts.delete(key)
    }

    return unlisted
  }

  forget(key: string): void {
    this.drafts.forget(key)
    this.clearDraft(key)
  }
}

export const asks = new SharedAsks()
