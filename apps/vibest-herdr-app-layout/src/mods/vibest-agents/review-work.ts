import type { VibestSession } from "@vibest/state/vibest-model"

import type { ReviewWorkSummary } from "../../shared/git-read.ts"

export type ReadReviewWork = (cwd: string, on: string | null) => Promise<ReviewWorkSummary>

const MAX_FOLDERS = 64

export type ReviewSpawner = {
  spawn(run: (task: { notify(): void }) => Promise<void>): void
}

interface Target {
  readonly folder: string
  readonly on: string | null
  readonly stamp: string
}

const folderKey = (folder: string, on: string | null): string => `${on ?? ""}:${folder}`

export const workStamp = (session: VibestSession): string =>
  `${session.session.activeAt ?? 0}:${session.session.execution?.executionId ?? ""}:${session.branch}`

export class ReviewWork {
  private readonly reading = new Map<string, string>()
  private readonly saidMap = new Map<string, { readonly stamp: string; readonly summary: ReviewWorkSummary | null }>()

  constructor(private readonly read: ReadReviewWork) {}

  leave(): void {
    this.reading.clear()
  }

  sync(
    shown: readonly VibestSession[],
    machineOf: (session: VibestSession) => string | null | undefined,
    cx: ReviewSpawner,
  ): void {
    const wanted = new Map<string, Target>()

    for (const session of shown) {
      const on = machineOf(session)
      const folder = session.session.directory

      if (on === undefined || !folder) continue
      const key = folderKey(folder, on)
      const stamp = workStamp(session)
      const existing = wanted.get(key)

      if (!existing || stamp > existing.stamp) wanted.set(key, { folder, on, stamp })
    }

    for (const [key, stamp] of this.reading) {
      if (wanted.get(key)?.stamp !== stamp) this.reading.delete(key)
    }

    for (const [key, target] of wanted) {
      if (this.saidMap.get(key)?.stamp === target.stamp || this.reading.get(key) === target.stamp) continue

      this.reading.set(key, target.stamp)
      cx.spawn(async (task) => {
        const summary = await this.read(target.folder, target.on).catch((): null => null)

        if (this.reading.get(key) === target.stamp) {
          this.reading.delete(key)
          this.saidMap.set(key, { stamp: target.stamp, summary })
          task.notify()
        }
      })
    }

    if (this.saidMap.size > MAX_FOLDERS) {
      for (const key of this.saidMap.keys()) {
        if (!wanted.has(key)) this.saidMap.delete(key)
      }
    }
  }

  said(session: VibestSession, on: string | null | undefined): ReviewWorkSummary | null {
    if (on === undefined || !session.session.directory) return null

    return this.saidMap.get(folderKey(session.session.directory, on))?.summary ?? null
  }
}
