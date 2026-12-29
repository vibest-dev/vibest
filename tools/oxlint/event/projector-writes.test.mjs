import { describe, expect, it } from "vitest"

import { oxlintBatch } from "../findings.mjs"

describe("projector-writes", () => {
  const core = (name) => `packages/core/src/${name}`
  const batch = oxlintBatch()

  const writeSource = `export const a = "INSERT INTO t VALUES (1)"\nexport const b = sql.insert("session")\nexport const c = "UPDATE t SET a = 1"\nexport const d = this.sql.update("t")\n`

  const writers = batch.files({
    [core("a.ts")]: writeSource,
    [core("session/projector.ts")]: writeSource,
    [core("automation/sql.ts")]: writeSource,
    [core("workflow/sql.ts")]: writeSource,
    [core("automation/store.ts")]: writeSource,
  })

  it("projector-writes: statements and builder calls only in the writers", () => {
    const reported = [
      "1 vibest(projector-writes)",
      "2 vibest(projector-writes)",
      "3 vibest(projector-writes)",
      "4 vibest(projector-writes)",
    ]

    expect(writers()).toEqual({
      [core("a.ts")]: reported,
      [core("session/projector.ts")]: [],
      [core("automation/sql.ts")]: [],
      [core("workflow/sql.ts")]: [],
      [core("automation/store.ts")]: reported,
    })
  })

  const opening = "export const a = `UPDATE kv SET value = value WHERE key = ''`\n"
  const databaseOne = batch.file(opening, core("database/database.ts"))
  const databaseTwo = batch.file(opening + opening.replace("const a", "const b"), core("database/database.ts"))
  const databaseDelete = batch.file(`export const a = "DELETE FROM kv"\n`, core("database/database.ts"))

  it("projector-writes: database.ts may hold only its one opening write", () => {
    expect(databaseOne()).toEqual([])
    expect(databaseTwo()).toEqual(["2 vibest(projector-writes)"])
    expect(databaseDelete()).toEqual(["1 vibest(projector-writes)"])
  })
})
