import { describe, expect, it } from "vitest"

import { oxlintBatch } from "../findings.mjs"

describe("no-host-builtins", () => {
  const found = ["1 vibest(no-host-builtins)"]
  const batch = oxlintBatch()

  const refusedInMcp = [
    `import fs from "node:fs"\nexport const read = fs.readFileSync\n`,
    `import childProcess from "node:child_process"\nexport const run = childProcess.spawnSync\n`,
    `import os from "node:os"\nexport const home = os.homedir\n`,
    `import { NodeServices } from "@effect/platform-node"\nexport const layer = NodeServices.layer\n`,
    `export const load = () => import("node:net")\n`,
    `export const shell = process.platform === "darwin"\n`,
    `export const home = process.env.HOME\n`,
    `export const stop = (pid: number) => process.kill(pid)\n`,
  ].map((source) => batch.file(source, "packages/mcp/src/secrets.ts"))

  const coreEnv = batch.file(`export const home = process.env.HOME\n`, "packages/core/src/a.ts")

  it("refuses host modules and process facts in package source", () => {
    for (const findings of refusedInMcp) expect(findings()).toEqual(found)

    expect(coreEnv()).toEqual(found)
  })

  const fs = `import fs from "node:fs"\nexport const read = fs.readFileSync\n`

  const allowed = batch.files({
    "packages/mcp/src/a.ts": `import path from "node:path"\nexport const join = path.join\n`,
    "packages/core/src/rows.ts": `export const pid = (row: { process: { pid: number } }) => row.process.pid\n`,
    "packages/core/src/effect/sqlite.bun.ts": fs,
    "packages/runtime-rex/src/platform.node.ts": fs,
    "packages/cli/src/vibestd/assets.ts": fs,
    "packages/harness-pi/src/extension.ts": fs,
    "packages/cli/script/build.ts": fs,
  })

  it("allows pure modules, platform adapters, vibestd, harness entries and code outside package source", () => {
    expect(allowed()).toEqual({
      "packages/mcp/src/a.ts": [],
      "packages/core/src/rows.ts": [],
      "packages/core/src/effect/sqlite.bun.ts": ["1 vibest(core-no-node)"],
      "packages/runtime-rex/src/platform.node.ts": [],
      "packages/cli/src/vibestd/assets.ts": [],
      "packages/harness-pi/src/extension.ts": [],
      "packages/cli/script/build.ts": [],
    })
  })
})
