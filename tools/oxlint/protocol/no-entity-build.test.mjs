import { describe, expect, it } from "vitest"

import { oxlintBatch } from "../findings.mjs"

const rule = (code) => code === "vibest(no-entity-build)"

const source = `import { Project } from "@vibest/schema/project"
import type { SessionInfo } from "@vibest/protocol/schemas"
import type { Local } from "./local.ts"
export const a: Project.Info = { projectId: "p", directory: "/", archivedAt: null, repositories: [] }
export const b = { projectId: "p" } satisfies Project.Info
export const c = (row: Local): SessionInfo => ({ sessionId: row.id })
export function d(row: Local): Project.Info | null {
  return { projectId: row.id }
}
export const e = (info: Project.Info) => ({ ...info, machine: "m" })
export const f = (info: Local) => ({ ...info, machine: "m" })
export const g = (info: Project.Info) => ({ ...info })
export const h: Local = { projectId: "p" }
export const i = (p: Project.Info) => [p].map((q) => ({ ...q, extra: 1 }))
`

describe("no-entity-build", () => {
  const batch = oxlintBatch({ keep: rule })

  const reported = batch.files({
    "packages/server/src/x.ts": source,
    "apps/app/src/x.ts": source,
  })

  it("reports an object built as a schema or protocol type outside core, and a spread of one that adds keys", () => {
    const findings = reported()

    expect(findings["packages/server/src/x.ts"]).toEqual([
      "10 vibest(no-entity-build)",
      "4 vibest(no-entity-build)",
      "5 vibest(no-entity-build)",
      "6 vibest(no-entity-build)",
      "8 vibest(no-entity-build)",
    ])
    expect(findings["apps/app/src/x.ts"]).toHaveLength(5)
  })

  const allowedFiles = [
    "packages/core/src/x.ts",
    "packages/schema/src/x.ts",
    "packages/server/src/x.test.ts",
    "packages/server/src/handlers/caller.ts",
  ]

  const allowed = batch.files(Object.fromEntries(allowedFiles.map((file) => [file, source])))

  it("leaves core, schema, tests and the actor producer alone", () => {
    expect(allowed()).toEqual(Object.fromEntries(allowedFiles.map((file) => [file, []])))
  })
})
