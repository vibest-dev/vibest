import type { WorkContext } from "@vibest/state/branch"
import type { AsyncContext } from "gpui-kit"

const REFRESH_MS = 10_000

export interface WorkPlace {
  readonly directory: string
  readonly on: string | null
  readonly git: boolean
}

const folderOf = ({ directory, on }: WorkPlace): string => `${on ?? ""}\0${directory}`

export class WorkContextState {
  where: WorkPlace | null = null
  failed = false
  at = 0
  loading = false
  private readonly answers = new Map<string, WorkContext>()

  constructor(readonly read: (directory: string, on: string | null) => Promise<WorkContext>) {}

  get context(): WorkContext | null {
    return this.where?.git ? (this.answers.get(folderOf(this.where)) ?? null) : null
  }

  follow(where: WorkPlace | null, cx: AsyncContext): void {
    const moved =
      where?.directory !== this.where?.directory || where?.on !== this.where?.on || where?.git !== this.where?.git

    if (moved) {
      this.where = where
      this.failed = false
      this.at = 0
    }

    const shown = this.where

    if (shown === null || !shown.git || this.loading || Date.now() - this.at < REFRESH_MS) return

    this.loading = true
    this.at = Date.now()
    cx.spawn(async (task) => {
      try {
        this.answers.set(folderOf(shown), await this.read(shown.directory, shown.on))

        if (this.where === shown) this.failed = false
      } catch {
        if (this.where === shown) this.failed = true
      }

      this.loading = false
      task.notify()
    })
  }
}
