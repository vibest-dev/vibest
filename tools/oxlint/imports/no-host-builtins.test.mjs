import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("no-host-builtins", () => {
  const found = ["1 vibest(no-host-builtins)"]

  it("refuses host modules and process facts in package source", () => {
    for (const source of [
      `import fs from "node:fs"\nexport const read = fs.readFileSync\n`,
      `import childProcess from "node:child_process"\nexport const run = childProcess.spawnSync\n`,
      `import os from "node:os"\nexport const home = os.homedir\n`,
      `import { NodeServices } from "@effect/platform-node"\nexport const layer = NodeServices.layer\n`,
      `export const load = () => import("node:net")\n`,
      `export const shell = process.platform === "darwin"\n`,
      `export const home = process.env.HOME\n`,
      `export const stop = (pid: number) => process.kill(pid)\n`,
    ])
      expect(oxlintFindings(source, "packages/mcp/src/secrets.ts")).toEqual(found)

    expect(oxlintFindings(`export const home = process.env.HOME\n`, "packages/core/src/a.ts")).toEqual(found)
  })

  it("allows pure modules, platform adapters, vibestd, harness entries and code outside package source", () => {
    const fs = `import fs from "node:fs"\nexport const read = fs.readFileSync\n`

    expect(
      oxlintFindings(`import path from "node:path"\nexport const join = path.join\n`, "packages/mcp/src/a.ts"),
    ).toEqual([])
    expect(
      oxlintFindings(
        `export const pid = (row: { process: { pid: number } }) => row.process.pid\n`,
        "packages/core/src/rows.ts",
      ),
    ).toEqual([])
    expect(oxlintFindings(fs, "packages/core/src/effect/sqlite.bun.ts")).toEqual(["1 vibest(core-no-node)"])
    expect(oxlintFindings(fs, "packages/runtime-rex/src/platform.node.ts")).toEqual([])
    expect(oxlintFindings(fs, "packages/cli/src/vibestd/assets.ts")).toEqual([])
    expect(oxlintFindings(fs, "packages/harness-pi/src/extension.ts")).toEqual([])
    expect(oxlintFindings(fs, "packages/cli/script/build.ts")).toEqual([])
  })
})
