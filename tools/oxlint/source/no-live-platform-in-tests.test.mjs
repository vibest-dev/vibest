import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("no-live-platform-in-tests", () => {
  it("refuses live platform services in package tests and fakes, and allows the file system, the contract tests and src", () => {
    const services = `import { BunServices } from "@effect/platform-bun"\nexport const layer = BunServices.layer\n`
    const spawner = `import { NodeChildProcessSpawner } from "@effect/platform-node"\nexport const layer = NodeChildProcessSpawner.layer\n`
    const namespace = `import * as Bun from "@effect/platform-bun"\nexport const layer = Bun.BunServices.layer\n`
    const files = `import { BunFileSystem, BunPath } from "@effect/platform-bun"\nexport const layers = [BunFileSystem.layer, BunPath.layer]\n`
    const found = ["1 vibest(no-live-platform-in-tests)"]

    expect(oxlintFindings(services, "packages/core/test/harness.test.ts")).toEqual(found)
    expect(oxlintFindings(spawner, "packages/mcp/test/support.ts")).toEqual(found)
    expect(oxlintFindings(namespace, "packages/core/fakes/host.ts")).toEqual(found)
    expect(oxlintFindings(files, "packages/core/test/git.test.ts")).toEqual([])
    expect(oxlintFindings(services, "packages/herdr-sdk/test/client.test.ts")).toEqual([])
    expect(oxlintFindings(services, "packages/cli/src/vibestd/bun.ts")).toEqual([])
  })
})
