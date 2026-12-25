import { changeTotals, parseStatus, type WorkContext } from "@vibest/state/branch"
import type { ChangedFile } from "@vibest/state/changed-files"
import { BASE_REFS, compareBase } from "@vibest/state/git-refs"
import type { AsyncContext } from "gpui-kit"

import { git, readChanged } from "../../shared/git-read.ts"

const REFRESH_MS = 10_000

export interface WorkPlace {
  readonly directory: string
  readonly on: string | null
  readonly git: boolean
}

const read = async ({ directory: cwd, on }: WorkPlace): Promise<WorkContext> => {
  const [status, changed, refs] = await Promise.all([
    git(cwd, on, ["status", "--porcelain=v2", "--branch"]),
    readChanged(cwd, on, ["HEAD"], true).catch((): ChangedFile[] => []),
    git(cwd, on, ["for-each-ref", "--format=%(refname)%09%(symref)", ...BASE_REFS]),
  ])

  const base = compareBase(refs)

  const commits =
    base === null ? 0 : Number(await git(cwd, on, ["rev-list", "--count", `${base}..HEAD`, "--"]).catch(() => "0"))

  return { ...parseStatus(status), ...changeTotals(changed), base, commits: commits || 0 }
}

export class WorkContextState {
  where: WorkPlace | null = null
  context: WorkContext | null = null
  failed = false
  at = 0
  loading = false

  follow(where: WorkPlace | null, cx: AsyncContext): void {
    const moved =
      where?.directory !== this.where?.directory || where?.on !== this.where?.on || where?.git !== this.where?.git

    if (moved) {
      this.where = where
      this.context = null
      this.failed = false
      this.at = 0
    }

    const shown = this.where

    if (shown === null || !shown.git || this.loading || Date.now() - this.at < REFRESH_MS) return

    this.loading = true
    this.at = Date.now()
    cx.spawn(async (task) => {
      try {
        const context = await read(shown)

        if (this.where === shown) {
          this.context = context
          this.failed = false
        }
      } catch {
        if (this.where === shown) this.failed = true
      }

      this.loading = false
      task.notify()
    })
  }
}
