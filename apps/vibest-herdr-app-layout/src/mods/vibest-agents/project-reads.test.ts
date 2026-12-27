import { MINI, projectOf } from "@vibest/state/fakes/vibest-mock"
import type { ProjectMember } from "@vibest/state/project-groups"
import { expect, it } from "vitest"

import { ProjectReads, type ReadsHost } from "./project-reads.ts"

interface FakeContext {
  readonly spawn: (task: (cx: FakeContext) => Promise<void>) => void
  readonly notify: () => void
}

const cx: FakeContext = { spawn: (task) => void task(cx), notify: () => undefined }

const memberOn = (machine: string | undefined): ProjectMember => ({
  environmentId: MINI,
  label: "mini",
  machine,
  project: projectOf({ projectId: "prj_1", environmentId: MINI }),
})

it("reads again with the machine that came back while a read was under way, and keeps the notes while it is away", async () => {
  const machines: ProjectMember["machine"][] = []
  const answers: Array<() => void> = []

  const host: ReadsHost = {
    mayRead: () => true,
    snapshot: async (_projectId, _environmentId, machine) => {
      machines.push(machine)
      await new Promise<void>((resolve) => void answers.push(resolve))

      return { issues: [], info: null, notes: machine === undefined ? undefined : "# Notes" }
    },
  }

  const reads = new ProjectReads(host)
  const refresh = (machine: string | undefined) => reads.refresh("mini", memberOn(machine), cx as never)
  const shown = () => reads.bundles.get("mini")

  refresh(undefined)
  refresh("mini-hc")
  answers.shift()!()
  await expect.poll(() => machines).toEqual([undefined, "mini-hc"])
  expect(shown()?.notes).toBeUndefined()

  answers.shift()!()
  await expect.poll(() => shown()?.notes).toBe("# Notes")

  refresh(undefined)
  answers.shift()!()
  await expect.poll(() => shown()?.loading).toBe(false)
  expect(shown()?.notes).toBe("# Notes")
})
