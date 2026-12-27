import { failedBundle, loadedBundle, type ProjectBundle } from "@vibest/state/panel-data"
import type { ProjectMember } from "@vibest/state/project-groups"
import type { AsyncContext } from "gpui-kit"

type Snapshot = Parameters<typeof loadedBundle>[1]

export interface ReadsHost {
  readonly snapshot: (projectId: string, environmentId: string, machine: ProjectMember["machine"]) => Promise<Snapshot>
  readonly mayRead: (member: ProjectMember) => boolean
}

const emptyBundle = (memberKey: string, member: ProjectMember): ProjectBundle => ({
  memberKey,
  directory: member.project.project.directory,
  environmentId: member.environmentId,
  loading: true,
  issues: [],
  loadFailed: false,
  info: null,
  notes: undefined,
  loadedAt: 0,
})

export class ProjectReads {
  readonly bundles = new Map<string, ProjectBundle>()
  private readonly inFlight = new Set<string>()
  private readonly again = new Map<string, ProjectMember>()

  constructor(readonly host: ReadsHost) {}

  refresh(key: string, member: ProjectMember, cx: AsyncContext): void {
    if (this.inFlight.has(key)) {
      this.again.set(key, member)

      return
    }

    this.inFlight.add(key)

    this.bundles.set(key, { ...(this.bundles.get(key) ?? emptyBundle(key, member)), loading: true, loadFailed: false })

    cx.spawn(async (task) => {
      const next = await this.host
        .snapshot(member.project.project.projectId, member.environmentId, member.machine)
        .then(
          (snap) => loadedBundle(this.bundles.get(key)!, snap, Date.now()),
          () => failedBundle(this.bundles.get(key)!),
        )

      this.bundles.set(key, next)

      this.inFlight.delete(key)

      const newest = this.again.get(key)

      this.again.delete(key)

      if (newest !== undefined && this.host.mayRead(newest)) this.refresh(key, newest, cx)

      task.notify()
    })
  }
}
