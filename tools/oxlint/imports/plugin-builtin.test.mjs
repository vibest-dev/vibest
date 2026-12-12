import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("plugin-builtin", () => {
  const builtin = `import { Plugin } from "@vibest/plugin/builtin"\nexport const v = Plugin\n`

  it("only built-in packages and tests import the built-in plugin context", () => {
    for (const file of ["apps/website/src/a.ts", "packages/cli/src/a.ts", "packages/protocol/src/a.ts"])
      expect(oxlintFindings(builtin, file)).toContain("1 vibest(plugin-builtin)")

    for (const file of [
      "packages/plugin-builtins/src/a.ts",
      "packages/runtime-rex/src/a.ts",
      "packages/cli/test/a.test.ts",
      "e2e/src/fixtures/a.ts",
    ])
      expect(oxlintFindings(builtin, file)).not.toContain("1 vibest(plugin-builtin)")
  })

  it("the public plugin API reaches no built-in source", () => {
    const relative = `import { Plugin } from "../builtin/plugin.ts"\nexport const v = Plugin\n`
    const domain = `import { SessionRefused } from "../domain.ts"\nexport const v = SessionRefused\n`

    expect(oxlintFindings(relative, "packages/plugin/src/public/plugin.ts")).toContain("1 vibest(plugin-builtin)")
    expect(oxlintFindings(domain, "packages/plugin/src/public/plugin.ts")).not.toContain("1 vibest(plugin-builtin)")
    expect(oxlintFindings(relative, "packages/plugin/src/public/adapter.ts")).not.toContain("1 vibest(plugin-builtin)")
  })
})
