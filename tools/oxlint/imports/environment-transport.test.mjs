import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("environment-transport", () => {
  const scopedFindings = (source, file) => oxlintFindings(source, file, { scoped: true })
  const refused = ["1 vibest(environment-transport)"]
  const pipe = `import { PIPE_BASE } from "@vibest/client/pipe"\nexport const v = PIPE_BASE\n`
  const link = `import { Link } from "@vibest/core/environment/link"\nexport const v = Link\n`
  const linkType = `import type { Link } from "@vibest/core/environment/link"\nexport type V = Link.Link\n`
  const relative = `import { Link } from "../environment/link.ts"\nexport const v = Link\n`

  it("the server's environment folder holds the transport; the rest of the server does not import it", () => {
    for (const source of [pipe, link, linkType])
      expect(scopedFindings(source, "packages/server/src/environment/line.ts")).toEqual([])

    for (const source of [pipe, link, linkType])
      expect(scopedFindings(source, "packages/server/src/handlers/session.ts")).toEqual(refused)
  })

  it("core's environment domain uses Link; core's other domains do not", () => {
    expect(
      scopedFindings(
        `import { Link } from "./link.ts"\nexport const v = Link\n`,
        "packages/core/src/environment/environments.ts",
      ),
    ).toEqual([])
    expect(scopedFindings(relative, "packages/core/src/dispatch/route.ts")).toEqual(refused)
    expect(
      scopedFindings(`export type V = typeof import("../environment/link.ts")\n`, "packages/core/src/session/a.ts"),
    ).toEqual(refused)
  })

  it("other packages are not this rule's concern", () => {
    expect(scopedFindings(link, "packages/platform-bun/src/bun.ts")).toEqual([])
  })
})
