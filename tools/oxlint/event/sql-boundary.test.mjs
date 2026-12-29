import { describe, expect, it } from "vitest"

import { oxlintFindingsOf } from "../findings.mjs"

describe("sql-boundary", () => {
  const core = (name) => `packages/core/src/${name}`

  it("sql-boundary: SQL and SqlClient only in database/**, */sql*.ts, */store.ts, */projector.ts, and bus.ts", () => {
    const source = `import { SqlClient } from "effect/sql"\nexport const a = SqlClient\nexport const b = "SELECT id FROM session"\nexport const c = "PRAGMA foreign_keys = ON"\nexport const d = sql\`1\`\n`

    const reported = [
      "1 vibest(sql-boundary)",
      "3 vibest(sql-boundary)",
      "4 vibest(sql-boundary)",
      "5 vibest(sql-boundary)",
    ]

    expect(
      oxlintFindingsOf({
        [core("session/spawn.ts")]: source,
        [core("session/sends.ts")]: source,
        [core("session/sql.ts")]: source,
        [core("session/sql-reads.ts")]: source,
        [core("session/store.ts")]: source,
        [core("session/projector.ts")]: source,
        [core("automation/sql.ts")]: source,
        [core("automation/store.ts")]: source,
        [core("database/database.ts")]: source,
        [core("bus.ts")]: source,
      }),
    ).toEqual({
      [core("session/spawn.ts")]: reported,
      [core("session/sends.ts")]: reported,
      [core("session/sql.ts")]: [],
      [core("session/sql-reads.ts")]: [],
      [core("session/store.ts")]: [],
      [core("session/projector.ts")]: [],
      [core("automation/sql.ts")]: [],
      [core("automation/store.ts")]: [],
      [core("database/database.ts")]: [],
      [core("bus.ts")]: [],
    })
  })
})
