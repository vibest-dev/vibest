import { describe, expect, it } from "vitest"

import { oxlintBatch } from "../findings.mjs"

describe("package-imports", () => {
  const batch = oxlintBatch()

  const relativeAndDynamic = batch.file(
    `import * as a from "./a.ts"
import * as b from "../../server/src/server.ts"
export * from "../../../packages/core/src/bus.ts"
export type C = import("../../server/src/server.ts").C
export type D = typeof import("@vibest/client/client")
export const e = [a, b, import("@vibest/protocol/rpc"), import("@vibest/schema/id")]
export { f } from "@vibest/server/server"
`,
    "packages/core/src/x.ts",
  )

  it("checks dynamic imports, type queries, re-exports and relative paths that leave the package", () => {
    expect(relativeAndDynamic()).toEqual([
      "2 vibest(package-imports)",
      "4 vibest(package-imports)",
      "5 vibest(package-imports)",
      "6 vibest(package-imports)",
      "7 vibest(package-imports)",
    ])
  })

  const tk = `import { testLayer } from "@vibest/cli/fakes/fakes"\nexport const v = testLayer\n`

  const forbiddenCliFakes = [
    "packages/core/src/a.ts",
    "packages/server/src/a.ts",
    "packages/cli/src/a.ts",
    "packages/cli/src/vibestd/a.ts",
    "packages/unknown-pkg/src/a.ts",
    "packages/foo/src/test/helper.ts",
    "tools/verify/src/a.ts",
  ]

  const allowedCliFakes = [
    "packages/core/test/a.test.ts",
    "packages/server/test/a.test.ts",
    "packages/cli/test/a.test.ts",
  ]

  const cliFakes = batch.files(Object.fromEntries([...forbiddenCliFakes, ...allowedCliFakes].map((file) => [file, tk])))

  it("forbids cli's fakes in every packages/*/src/** and allows them in **/test/** and **/*.test.ts", () => {
    expect(cliFakes()).toEqual(
      Object.fromEntries([
        ...forbiddenCliFakes.map((file) => [file, ["1 vibest(package-imports)"]]),
        ...allowedCliFakes.map((file) => [file, []]),
      ]),
    )
  })

  const namedFake = `import { fakeGitLayer } from "@vibest/core/fakes/fake-git"\nexport const v = fakeGitLayer\n`
  const relativeFake = `import { fakeGitLayer } from "../fakes/fake-git.ts"\nexport const v = fakeGitLayer\n`

  const packageFakes = batch.files({
    "packages/server/src/a.ts": namedFake,
    "packages/core/src/a.ts": relativeFake,
    "packages/server/test/a.test.ts": namedFake,
    "packages/cli/fakes/a.ts": namedFake,
    "packages/server/fakes/a.ts": namedFake,
    "packages/core/test/a.test.ts": relativeFake,
  })

  it("forbids a package's fakes/ in every packages/*/src/** and allows them in tests and other fakes", () => {
    expect(packageFakes()).toEqual({
      "packages/server/src/a.ts": ["1 vibest(package-imports)"],
      "packages/core/src/a.ts": ["1 vibest(package-imports)"],
      "packages/server/test/a.test.ts": [],
      "packages/cli/fakes/a.ts": [],
      "packages/server/fakes/a.ts": [],
      "packages/core/test/a.test.ts": [],
    })
  })

  const fakesBoundary = batch.files({
    "packages/core/fakes/server.ts": `import { serve } from "@vibest/server/serve"\nexport const v = serve\n`,
    "packages/core/fakes/cli.ts": `import { testLayer } from "@vibest/cli/fakes/fakes"\nexport const v = testLayer\n`,
    "packages/core/fakes/util.ts": `import { interruptOnceReady } from "@vibest/util/fakes/interrupt-at"\nexport const v = interruptOnceReady\n`,
  })

  it("holds a package's fakes/ to the packages its src may import", () => {
    expect(fakesBoundary()).toEqual({
      "packages/core/fakes/server.ts": ["1 vibest(package-imports)"],
      "packages/core/fakes/cli.ts": ["1 vibest(package-imports)"],
      "packages/core/fakes/util.ts": [],
    })
  })
})
