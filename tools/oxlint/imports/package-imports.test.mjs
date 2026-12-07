import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("package-imports", () => {
  it("checks dynamic imports, type queries, re-exports and relative paths that leave the package", () => {
    const source = `import * as a from "./a.ts"
import * as b from "../../server/src/server.ts"
export * from "../../../packages/core/src/bus.ts"
export type C = import("../../server/src/server.ts").C
export type D = typeof import("@vibest/client/client")
export const e = [a, b, import("@vibest/protocol/rpc"), import("@vibest/schema/id")]
export { f } from "@vibest/server/server"
`

    expect(oxlintFindings(source, "packages/core/src/x.ts")).toEqual([
      "2 vibest(package-imports)",
      "4 vibest(package-imports)",
      "5 vibest(package-imports)",
      "6 vibest(package-imports)",
      "7 vibest(package-imports)",
    ])
  })

  it("forbids @vibest/testkit in every packages/*/src/** and allows it in **/test/** and **/*.test.ts", () => {
    const tk = `import { tempDirectory } from "@vibest/testkit/fakes"\nexport const v = tempDirectory\n`

    for (const file of [
      "packages/core/src/a.ts",
      "packages/server/src/a.ts",
      "packages/cli/src/a.ts",
      "packages/platform-bun/src/a.ts",
      "packages/unknown-pkg/src/a.ts",
      "packages/foo/src/test/helper.ts",
      "tools/verify/src/a.ts",
    ])
      expect(oxlintFindings(tk, file)).toEqual(["1 vibest(package-imports)"])

    for (const file of [
      "packages/core/test/a.test.ts",
      "packages/server/test/a.test.ts",
      "packages/cli/test/a.test.ts",
      "packages/platform-bun/test/a.test.ts",
      "packages/testkit/src/a.ts",
    ])
      expect(oxlintFindings(tk, file)).toEqual([])
  })

  it("forbids a package's fakes/ in every packages/*/src/** and allows them in tests, testkit and other fakes", () => {
    const named = `import { fakeGitLayer } from "@vibest/core/fakes/fake-git"\nexport const v = fakeGitLayer\n`
    const relative = `import { fakeGitLayer } from "../fakes/fake-git.ts"\nexport const v = fakeGitLayer\n`

    expect(oxlintFindings(named, "packages/server/src/a.ts")).toEqual(["1 vibest(package-imports)"])
    expect(oxlintFindings(relative, "packages/core/src/a.ts")).toEqual(["1 vibest(package-imports)"])

    for (const file of ["packages/server/test/a.test.ts", "packages/testkit/src/a.ts", "packages/server/fakes/a.ts"])
      expect(oxlintFindings(named, file)).toEqual([])

    expect(oxlintFindings(relative, "packages/core/test/a.test.ts")).toEqual([])
  })

  it("holds a package's fakes/ to the packages its src may import", () => {
    const server = `import { serve } from "@vibest/server/serve"\nexport const v = serve\n`
    const utilFake = `import { fakeHandle } from "@vibest/util/fakes/fake-handle"\nexport const v = fakeHandle\n`
    const testkit = `import { memoryBus } from "@vibest/testkit/bun"\nexport const v = memoryBus\n`

    expect(oxlintFindings(server, "packages/core/fakes/a.ts")).toEqual(["1 vibest(package-imports)"])
    expect(oxlintFindings(testkit, "packages/core/fakes/a.ts")).toEqual(["1 vibest(package-imports)"])
    expect(oxlintFindings(utilFake, "packages/core/fakes/a.ts")).toEqual([])
  })
})
