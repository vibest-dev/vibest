import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("sql-boundary", () => {
  const core = (name) => `packages/core/src/${name}`

  it("sql-boundary: SQL and SqlClient only in database/**, */sql*.ts, */store.ts, */projector.ts, bus.ts, and import/**", () => {
    const source = `import { SqlClient } from "effect/sql"\nexport const a = SqlClient\nexport const b = "SELECT id FROM session"\nexport const c = "PRAGMA foreign_keys = ON"\nexport const d = sql\`1\`\n`
    expect(oxlintFindings(source, core("session/spawn.ts"))).toEqual([
      "1 vibest(sql-boundary)",
      "3 vibest(sql-boundary)",
      "4 vibest(sql-boundary)",
      "5 vibest(sql-boundary)",
    ])
    expect(oxlintFindings(source, core("session/sends.ts"))).toEqual([
      "1 vibest(sql-boundary)",
      "3 vibest(sql-boundary)",
      "4 vibest(sql-boundary)",
      "5 vibest(sql-boundary)",
    ])
    expect(oxlintFindings(source, core("session/sql.ts"))).toEqual([])
    expect(oxlintFindings(source, core("session/sql-reads.ts"))).toEqual([])
    expect(oxlintFindings(source, core("session/store.ts"))).toEqual([])
    expect(oxlintFindings(source, core("session/projector.ts"))).toEqual([])
    expect(oxlintFindings(source, core("automation/sql.ts"))).toEqual([])
    expect(oxlintFindings(source, core("automation/store.ts"))).toEqual([])
    expect(oxlintFindings(source, core("database/database.ts"))).toEqual([])
    expect(oxlintFindings(source, core("bus.ts"))).toEqual([])
  })
})
