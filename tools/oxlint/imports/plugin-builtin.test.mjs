import { describe, expect, it } from "vitest"

import { oxlintBatch } from "../findings.mjs"

describe("plugin-builtin", () => {
  const batch = oxlintBatch()
  const builtin = `import { Plugin } from "@vibest/plugin/builtin"\nexport const v = Plugin\n`

  const refusedFiles = ["apps/website/src/a.ts", "packages/cli/src/a.ts", "packages/protocol/src/a.ts"]

  const allowedFiles = [
    "packages/plugin-builtins/src/a.ts",
    "packages/runtime-rex/src/a.ts",
    "packages/cli/test/a.test.ts",
    "e2e/src/fixtures/a.ts",
  ]

  const builtinImports = batch.files(
    Object.fromEntries([...refusedFiles, ...allowedFiles].map((file) => [file, builtin])),
  )

  it("only built-in packages and tests import the built-in plugin context", () => {
    const findings = builtinImports()

    for (const file of refusedFiles) expect(findings[file]).toContain("1 vibest(plugin-builtin)")

    for (const file of allowedFiles) expect(findings[file]).not.toContain("1 vibest(plugin-builtin)")
  })

  const relative = `import { Plugin } from "../builtin/plugin.ts"\nexport const v = Plugin\n`
  const domain = `import { SessionRefused } from "../domain.ts"\nexport const v = SessionRefused\n`
  const publicRelative = batch.file(relative, "packages/plugin/src/public/plugin.ts")
  const publicDomain = batch.file(domain, "packages/plugin/src/public/plugin.ts")
  const adapterRelative = batch.file(relative, "packages/plugin/src/public/adapter.ts")

  it("the public plugin API reaches no built-in source", () => {
    expect(publicRelative()).toContain("1 vibest(plugin-builtin)")
    expect(publicDomain()).not.toContain("1 vibest(plugin-builtin)")
    expect(adapterRelative()).not.toContain("1 vibest(plugin-builtin)")
  })
})
