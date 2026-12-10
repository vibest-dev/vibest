import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

describe("machine-transport", () => {
  const scopedFindings = (source, file) => oxlintFindings(source, file, { scoped: true })
  const refused = ["1 vibest(machine-transport)"]
  const pipe = `import { PIPE_BASE } from "@vibest/client/pipe"\nexport const v = PIPE_BASE\n`
  const link = `import { Link } from "@vibest/core/machine/link"\nexport const v = Link\n`
  const linkType = `import type { Link } from "@vibest/core/machine/link"\nexport type V = Link.Link\n`
  const relative = `import { Link } from "../machine/link.ts"\nexport const v = Link\n`

  it("the server's machine folder holds the transport; the rest of the server does not import it", () => {
    for (const source of [pipe, link, linkType])
      expect(scopedFindings(source, "packages/server/src/machine/line.ts")).toEqual([])

    for (const source of [pipe, link, linkType])
      expect(scopedFindings(source, "packages/server/src/handlers/session.ts")).toEqual(refused)
  })

  it("core's machine domain uses Link; core's other domains do not", () => {
    expect(
      scopedFindings(
        `import { Link } from "./link.ts"\nexport const v = Link\n`,
        "packages/core/src/machine/machines.ts",
      ),
    ).toEqual([])
    expect(scopedFindings(relative, "packages/core/src/dispatch/route.ts")).toEqual(refused)
    expect(
      scopedFindings(`export type V = typeof import("../machine/link.ts")\n`, "packages/core/src/session/a.ts"),
    ).toEqual(refused)
  })

  it("other packages are not this rule's concern", () => {
    expect(scopedFindings(link, "packages/platform-bun/src/bun.ts")).toEqual([])
  })
})
