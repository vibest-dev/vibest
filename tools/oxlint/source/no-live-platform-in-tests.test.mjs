import { describe, expect, it } from "vitest"

import { oxlintFindingsOf } from "../findings.mjs"

describe("no-live-platform-in-tests", () => {
  it("refuses live platform services in package tests and fakes, and allows the file system, the contract tests and src", () => {
    const services = `import { BunServices } from "@effect/platform-bun"\nexport const layer = BunServices.layer\n`
    const spawner = `import { NodeChildProcessSpawner } from "@effect/platform-node"\nexport const layer = NodeChildProcessSpawner.layer\n`
    const namespace = `import * as Bun from "@effect/platform-bun"\nexport const layer = Bun.BunServices.layer\n`
    const files = `import { BunFileSystem, BunPath } from "@effect/platform-bun"\nexport const layers = [BunFileSystem.layer, BunPath.layer]\n`
    const found = ["1 vibest(no-live-platform-in-tests)"]

    expect(
      oxlintFindingsOf({
        "packages/core/test/harness.test.ts": services,
        "packages/mcp/test/support.ts": spawner,
        "packages/core/fakes/host.ts": namespace,
        "packages/core/test/git.test.ts": files,
        "packages/herdr-sdk/test/client.test.ts": services,
        "packages/cli/src/vibestd/bun.ts": services,
      }),
    ).toEqual({
      "packages/core/test/harness.test.ts": found,
      "packages/mcp/test/support.ts": found,
      "packages/core/fakes/host.ts": found,
      "packages/core/test/git.test.ts": [],
      "packages/herdr-sdk/test/client.test.ts": [],
      "packages/cli/src/vibestd/bun.ts": [],
    })
  })
})
