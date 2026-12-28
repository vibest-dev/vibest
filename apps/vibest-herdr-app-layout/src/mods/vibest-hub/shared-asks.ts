import type { Waiting } from "@vibest/state/asked"
import { isDisconnected, type VibestSession, type VibestState } from "@vibest/state/vibest-model"

import { AgentQuestions } from "./agent-questions.ts"
import { filledIn, type ShownUi } from "./attention-card.ts"
import { askKey } from "./attention-selection.ts"
import { KeptDrafts } from "./kept-drafts.ts"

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
    return this.questions.drafts.get(key)?.filled || filledIn(this.uis.get(key))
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
  }
}

export const asks = new SharedAsks()
