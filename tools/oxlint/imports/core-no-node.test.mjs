import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("core-no-node", () => {
  const scopedFindings = (source, file) => oxlintFindings(source, file, { scoped: true })

  it("core source refuses a node or bun import in every form", () => {
    const banned = ["1 vibest(core-no-node)"]
    const bare = ["1 unicorn(prefer-node-protocol)", "1 vibest(core-no-node)"]

    const cases = [
      [`import fs from "node:fs"\nexport const v = fs\n`, "packages/core/src/a.ts", banned],
      [`import fs from "fs"\nexport const v = fs\n`, "packages/core/src/a.ts", bare],
      [`import fs from "fs/promises"\nexport const v = fs\n`, "packages/core/src/a.ts", bare],
      [
        `declare const require: (id: string) => unknown\nexport const fs = require("node:fs/promises")\n`,
        "packages/core/src/a.ts",
        ["2 vibest(core-no-node)"],
      ],
      [`export type { Dirent } from "fs"\n`, "packages/core/src/a.ts", bare],
      ["export const load = () => import(`node:fs`)\n", "packages/core/src/a.ts", banned],
      [`export type Fs = typeof import("node:fs")\n`, "packages/core/src/a.ts", banned],
      [`import sqlite from "bun:sqlite"\nexport const v = sqlite\n`, "packages/core/src/x.bun.ts", banned],
    ]

    for (const [source, file, expected] of cases) expect(scopedFindings(source, file)).toEqual(expected)

    expect(
      scopedFindings(`import fs from "node:fs"\nexport const v = fs\n`, "packages/cli/src/vibestd/helper.ts"),
    ).toEqual([])
    expect(scopedFindings(`import fs from "node:fs"\nexport const v = fs\n`, "packages/server/src/a.ts")).toEqual([
      "1 vibest(no-host-builtins)",
    ])
  })
})
