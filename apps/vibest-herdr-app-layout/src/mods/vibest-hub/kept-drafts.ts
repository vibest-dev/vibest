import type { Waiting } from "@vibest/state/asked"

import { askKey } from "./attention-selection.ts"

export class KeptDrafts {
  private open: ReadonlySet<string> = new Set()
  private readonly last = new Map<string, Waiting>()

  constructor(private readonly filled: (key: string) => boolean) {}

  unlisted(items: readonly Waiting[]): Waiting[] {
    this.open = new Set(items.map(askKey))

    for (const item of items) this.last.set(askKey(item), item)

    for (const key of this.last.keys()) {
      if (!this.open.has(key) && !this.filled(key)) this.last.delete(key)
    }

    return [...this.last].flatMap(([key, item]) => (this.open.has(key) ? [] : [item]))
  }

  has(key: string): boolean {
    return this.last.has(key)
  }

  forget(key: string): void {
    if (!this.open.has(key)) this.last.delete(key)
  }
}
