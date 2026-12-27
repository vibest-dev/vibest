import type { ProjectGroup } from "@vibest/state/project-groups"
import type { VibestHarness } from "@vibest/state/vibest-model"

export interface Offered {
  readonly noneInstalled: boolean
  readonly rows: readonly VibestHarness[]
}

export const offeredHarnesses = (harnesses: readonly VibestHarness[]): Offered => {
  const found = harnesses.filter((harness) => harness.availability !== "missing")

  return found.length === 0
    ? { noneInstalled: harnesses.length > 0, rows: harnesses }
    : { noneInstalled: false, rows: found }
}

export const nothingLeftToSay = (groups: readonly ProjectGroup[], starting: boolean): boolean =>
  !starting && groups.some((group) => group.tops.length > 0)

export interface Folder {
  readonly projectId: string | null
  readonly directory: string
  readonly git: boolean
}

export const projectFirst = (
  groups: readonly ProjectGroup[],
  environmentId: string | null,
  projectId: string,
): ProjectGroup | undefined => {
  for (const group of groups) {
    const member = group.members.find(
      (m) => m.environmentId === environmentId && m.project.project.projectId === projectId,
    )

    if (member) return { ...group, members: [member, ...group.members.filter((m) => m !== member)] }
  }

  return undefined
}

const APPEAR_MS = 30_000

interface Waiting<Found> {
  readonly find: () => Found | undefined
  readonly found: (value: Found) => void
  readonly fail: (error: Error) => void
}

export class Awaited<Found> {
  private waiting: Waiting<Found> | null = null

  constructor(readonly after: (ms: number, then: () => void) => void) {}

  wait(find: () => Found | undefined): Promise<Found> {
    const listed = find()

    if (listed !== undefined) return Promise.resolve(listed)

    return new Promise((found, fail) => {
      const waiting = { find, found, fail }

      this.waiting = waiting
      this.after(APPEAR_MS, () => {
        if (this.waiting === waiting) this.fail()
      })
    })
  }

  follow(connected: boolean): void {
    if (this.waiting === null) return

    if (!connected) return this.fail()

    const value = this.waiting.find()

    if (value === undefined) return

    this.waiting.found(value)
    this.waiting = null
  }

  private fail(): void {
    this.waiting?.fail(new Error("the project did not appear"))
    this.waiting = null
  }
}

export interface StartHost<Group> {
  readonly addProject: (directory: string) => Promise<string | null>
  readonly listed: (projectId: string) => Promise<Group>
  readonly open: (group: Group, harness: string) => Promise<void>
}

export const startFirst = async <Group>(folder: Folder, harness: string, host: StartHost<Group>): Promise<void> => {
  const projectId = folder.projectId ?? (await host.addProject(folder.directory))

  if (projectId === null) throw new Error("vibestd added no project")

  await host.open(await host.listed(projectId), harness)
}
