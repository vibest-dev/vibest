import type { ContentMatches } from "@vibest/state/content-search"
import type { TreeRoot } from "@vibest/state/file-meta"
import type { Context } from "gpui-kit"

import { searchContents } from "../../shared/git-read.ts"

const PAUSE_MS = 150

export class ContentSearch {
  found: ContentMatches | null = null
  failed = ""
  private wanted = ""
  private asked = 0
  private job: object | null = null

  want(cx: Context, words: string, where: TreeRoot, changes: number, roots?: readonly string[]): void {
    const { cwd, on } = where
    const wanted = words.trim() && cwd ? JSON.stringify([words, where.key]) : ""

    if (wanted === this.wanted && (this.job !== null || changes === this.asked)) return

    if (wanted !== this.wanted) {
      this.found = null
      this.failed = ""
    }

    this.wanted = wanted
    this.asked = changes
    this.job = null

    if (wanted === "" || cwd === null) return

    const job = {}
    this.job = job

    cx.spawn(async (spawned) => {
      await spawned.sleep(PAUSE_MS)

      if (this.job !== job) return

      let found: ContentMatches | null = null
      let failed = ""

      try {
        found = await searchContents(cwd, on, words, roots)
      } catch (error) {
        failed = error instanceof Error && error.message ? error.message : "Cannot search this folder"
      }

      if (this.job !== job) return

      this.found = found
      this.failed = failed
      this.job = null
      spawned.notify()
    })
  }
}
