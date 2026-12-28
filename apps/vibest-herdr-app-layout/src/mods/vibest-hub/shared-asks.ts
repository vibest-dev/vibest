import type { Waiting } from "@vibest/state/asked"

import { AgentQuestions } from "./agent-questions.ts"
import { filledIn, type ShownUi } from "./attention-card.ts"
import { KeptDrafts } from "./kept-drafts.ts"

export interface AskView {
  redraw(): void
}

class SharedAsks {
  readonly uis = new Map<string, ShownUi>()
  readonly busy = new Set<string>()
  readonly views = new Set<AskView>()
  readonly questions = new AgentQuestions(() => this.redraw())
  private readonly kept = new KeptDrafts((key) => this.filled(key))

  redraw(): void {
    for (const view of this.views) view.redraw()
  }

  filled(key: string): boolean {
    return this.questions.drafts.get(key)?.filled || filledIn(this.uis.get(key))
  }

  sending(key: string): boolean {
    return this.busy.has(key) || this.questions.drafts.get(key)?.status === "sending"
  }

  closed(open: readonly Waiting[]): Waiting[] {
    const closed = this.kept.closed(open)

    for (const drafts of [this.questions.drafts, this.uis]) {
      for (const key of drafts.keys()) if (!this.kept.has(key)) drafts.delete(key)
    }

    return closed
  }

  forget(key: string): void {
    this.kept.forget(key)
  }
}

export const asks = new SharedAsks()
