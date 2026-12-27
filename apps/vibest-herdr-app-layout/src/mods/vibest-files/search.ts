import type { ContentMatches } from "@vibest/state/content-search"
import type { TreeRoot } from "@vibest/state/file-meta"

const PAUSE_MS = 150

interface Job {
  readonly cwd: string
  readonly on: string | null
  readonly words: string
  readonly roots: readonly string[] | undefined
}

export type Find = (
  cwd: string,
  on: string | null,
  words: string,
  roots: readonly string[] | undefined,
) => Promise<ContentMatches>

export interface Waiting {
  sleep(ms: number): Promise<void>
  notify(): void
}

export interface Spawner {
  spawn(body: (cx: Waiting) => Promise<void>): void
}

export class ContentSearch {
  found: ContentMatches | null = null
  failed = ""
  private wanted = ""
  private asked = 0
  private job: Job | null = null
  private running = false
  private readonly find: Find

  constructor(find: Find) {
    this.find = find
  }

  want(cx: Spawner, words: string, where: TreeRoot, changes: number, roots?: readonly string[]): void {
    const { cwd, on } = where
    const wanted = words.trim() && cwd ? JSON.stringify([words, where.key]) : ""

    if (wanted === this.wanted && (this.job !== null || changes === this.asked)) return

    if (wanted !== this.wanted) {
      this.found = null
      this.failed = ""
    }

    this.wanted = wanted
    this.asked = changes
    this.job = wanted === "" || cwd === null ? null : { cwd, on, words, roots }

    if (this.job === null || this.running) return

    this.running = true
    cx.spawn((spawned) => this.run(spawned))
  }

  private async run(cx: Waiting): Promise<void> {
    while (this.job !== null) {
      const job = this.job

      await cx.sleep(PAUSE_MS)

      if (this.job !== job) continue

      let found: ContentMatches | null = null
      let failed = ""

      try {
        found = await this.find(job.cwd, job.on, job.words, job.roots)
      } catch (error) {
        failed = error instanceof Error && error.message ? error.message : "Cannot search this folder"
      }

      if (this.job !== job) continue

      this.found = found
      this.failed = failed
      this.job = null
      cx.notify()
    }

    this.running = false
  }
}
