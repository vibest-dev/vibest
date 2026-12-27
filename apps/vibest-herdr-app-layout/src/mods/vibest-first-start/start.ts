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

export interface Folder {
  readonly projectId: string | null
  readonly directory: string
  readonly git: boolean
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
