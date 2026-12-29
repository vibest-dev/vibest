import { describe, expect, it } from "vitest"

import { oxlintBatch } from "../findings.mjs"

describe("environment-transport", () => {
  const batch = oxlintBatch({ scoped: true })
  const refused = ["1 vibest(environment-transport)"]
  const pipe = `import { PIPE_BASE } from "@vibest/client/pipe"\nexport const v = PIPE_BASE\n`
  const link = `import { Link } from "@vibest/core/environment/link"\nexport const v = Link\n`
  const linkType = `import type { Link } from "@vibest/core/environment/link"\nexport type V = Link.Link\n`
  const relative = `import { Link } from "../environment/link.ts"\nexport const v = Link\n`

  const serverEnvironment = [pipe, link, linkType].map((source) =>
    batch.file(source, "packages/server/src/environment/line.ts"),
  )

  const serverHandlers = [pipe, link, linkType].map((source) =>
    batch.file(source, "packages/server/src/handlers/session.ts"),
  )

  it("the server's environment folder holds the transport; the rest of the server does not import it", () => {
    for (const findings of serverEnvironment) expect(findings()).toEqual([])

    for (const findings of serverHandlers) expect(findings()).toEqual(refused)
  })

  const coreEnvironment = batch.file(
    `import { Link } from "./link.ts"\nexport const v = Link\n`,
    "packages/core/src/environment/environments.ts",
  )

  const coreDispatch = batch.file(relative, "packages/core/src/dispatch/route.ts")

  const coreSessionType = batch.file(
    `export type V = typeof import("../environment/link.ts")\n`,
    "packages/core/src/session/a.ts",
  )

  it("core's environment domain uses Link; core's other domains do not", () => {
    expect(coreEnvironment()).toEqual([])
    expect(coreDispatch()).toEqual(refused)
    expect(coreSessionType()).toEqual(refused)
  })

  const otherPackage = batch.file(link, "packages/cli/src/vibestd/bun.ts")

  it("other packages are not this rule's concern", () => {
    expect(otherPackage()).toEqual([])
  })
})
