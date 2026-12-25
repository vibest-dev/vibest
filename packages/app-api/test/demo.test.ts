import { compile } from "@vibest/a2ui/compile"
import { ManagedRuntime } from "effect"
import { describe, expect, it } from "vitest"

import { promiseApi } from "../src/api.ts"
import { BACKUP_ASK, SPEC_ASK } from "../src/demo-asks.ts"
import { DEMO, DEMO_MACHINE, makeDemo } from "../src/demo.ts"

describe("demo client", () => {
  it("answers inventory without a browser location", async () => {
    const runtime = ManagedRuntime.make(makeDemo().layer({ expired: () => undefined }))
    const api = promiseApi(runtime)

    const inventory = await api.inventory()
    const lists = await api.lists(inventory.environmentId, true)

    await runtime.dispose()

    expect(inventory.environmentId).toBe(DEMO_MACHINE)
    expect(lists.projects.map((project) => project.projectId).sort()).toEqual(
      [DEMO.vibest, DEMO.website, DEMO.shop].sort(),
    )
  })

  it("shows the forms that vibestd compiles from their sources", () => {
    for (const { source, messages } of [SPEC_ASK, BACKUP_ASK]) expect(compile(source)).toEqual({ messages })
  })
})
