import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("projector-writes", () => {
  const core = (name) => `packages/core/src/${name}`

  it("projector-writes: statements and builder calls only in the writers", () => {
    const source = `export const a = "INSERT INTO t VALUES (1)"\nexport const b = sql.insert("session")\nexport const c = "UPDATE t SET a = 1"\nexport const d = this.sql.update("t")\n`
    expect(oxlintFindings(source, core("a.ts"))).toEqual([
      "1 vibest(projector-writes)",
      "2 vibest(projector-writes)",
      "3 vibest(projector-writes)",
      "4 vibest(projector-writes)",
    ])
    expect(oxlintFindings(source, core("session/projector.ts"))).toEqual([])
    expect(oxlintFindings(source, core("automation/sql.ts"))).toEqual([])
    expect(oxlintFindings(source, core("workflow/sql.ts"))).toEqual([])
    expect(oxlintFindings(source, core("automation/store.ts"))).toEqual([
      "1 vibest(projector-writes)",
      "2 vibest(projector-writes)",
      "3 vibest(projector-writes)",
      "4 vibest(projector-writes)",
    ])
  })

  it("projector-writes: database.ts may hold only its one opening write", () => {
    const opening = "export const a = `UPDATE kv SET value = value WHERE key = ''`\n"
    expect(oxlintFindings(opening, core("database/database.ts"))).toEqual([])
    expect(oxlintFindings(opening + opening.replace("const a", "const b"), core("database/database.ts"))).toEqual([
      "2 vibest(projector-writes)",
    ])
    expect(oxlintFindings(`export const a = "DELETE FROM kv"\n`, core("database/database.ts"))).toEqual([
      "1 vibest(projector-writes)",
    ])
  })
})
