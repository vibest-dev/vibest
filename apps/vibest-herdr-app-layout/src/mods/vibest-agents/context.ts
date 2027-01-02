import type { WorkContext } from "@vibest/state/branch"
import { baseName, type BranchPull } from "@vibest/state/finish"
import { githubRepositories } from "@vibest/state/github-pull"
import type { AsyncContext } from "gpui-kit"

const REFRESH_MS = 10_000
const PULL_MS = 60_000

export interface WorkPlace {
  readonly directory: string
  readonly on: string | null
  readonly git: boolean
  readonly repository?: string | null
}

export const repositoryOf = (
  repositories: readonly { path: string; identity: string | null }[],
  directory: string,
): string | null => {
  const onGitHub = githubRepositories(repositories)
  const holding = onGitHub.find(({ path }) => directory === path || directory.startsWith(`${path}/`))

  return (holding ?? (repositories.length === 1 ? onGitHub[0] : undefined))?.name ?? null
}

const folderOf = ({ directory, on }: WorkPlace): string => `${on ?? ""}\0${directory}`

type Named = readonly { readonly modelId: string; readonly name: string }[]

export class WorkContextState {
  private readonly models = new Map<string, Named>()
  where: WorkPlace | null = null
  failed = false
  at = 0
  loading = false
  private readonly answers = new Map<string, WorkContext>()

  private readonly pulls = new Map<string, BranchPull | null>()
  private readonly asked = new Map<string, number>()

  constructor(
    readonly read: (directory: string, on: string | null) => Promise<WorkContext>,
    private readonly readModels?: (harness: string, environmentId: string) => Promise<Named>,
    private readonly readPull?: (
      directory: string,
      on: string | null,
      repository: string,
      branch: string,
    ) => Promise<BranchPull | null>,
  ) {}

  modelName(
    session: { readonly harness: string; readonly environmentId: string; readonly model: string | null },
    cx: AsyncContext,
  ): string {
    const { harness, environmentId, model } = session

    if (model === null) return ""

    const key = `${environmentId}\0${harness}`
    const known = this.models.get(key)

    if (known === undefined && this.readModels) {
      this.models.set(key, [])
      cx.spawn(async (task) => {
        try {
          this.models.set(key, await this.readModels!(harness, environmentId))
          task.notify()
        } catch {}
      })
    }

    return known?.find((each) => each.modelId === model)?.name ?? model
  }

  private get branch(): { key: string; repository: string; name: string } | null {
    const repository = this.where?.repository
    const context = this.context
    const name = context?.branch

    if (!this.where || !repository || !context || !name) return null

    if (context.base !== null && baseName(context.base) === name) return null

    return { key: `${folderOf(this.where)}\0${repository}\0${name}`, repository, name }
  }

  get pull(): BranchPull | null {
    const branch = this.branch

    return branch === null ? null : (this.pulls.get(branch.key) ?? null)
  }

  private followPull(cx: AsyncContext): void {
    const branch = this.branch
    const where = this.where

    if (!this.readPull || !where || !branch || Date.now() - (this.asked.get(branch.key) ?? 0) < PULL_MS) return

    this.asked.set(branch.key, Date.now())
    cx.spawn(async (task) => {
      try {
        const pull = await this.readPull!(where.directory, where.on, branch.repository, branch.name)
        this.pulls.set(branch.key, pull)
        task.notify()
      } catch {}
    })
  }

  get context(): WorkContext | null {
    return this.where?.git ? (this.answers.get(folderOf(this.where)) ?? null) : null
  }

  follow(where: WorkPlace | null, cx: AsyncContext): void {
    const moved =
      where?.directory !== this.where?.directory ||
      where?.on !== this.where?.on ||
      where?.git !== this.where?.git ||
      where?.repository !== this.where?.repository

    if (moved) {
      this.where = where
      this.failed = false
      this.at = 0
    }

    this.followPull(cx)

    const shown = this.where

    if (shown === null || !shown.git || this.loading || Date.now() - this.at < REFRESH_MS) return

    this.loading = true
    this.at = Date.now()
    cx.spawn(async (task) => {
      try {
        this.answers.set(folderOf(shown), await this.read(shown.directory, shown.on))

        if (this.where && folderOf(this.where) === folderOf(shown)) this.failed = false
      } catch {
        if (this.where && folderOf(this.where) === folderOf(shown)) this.failed = true
      }

      this.loading = false
      task.notify()
    })
  }
}
