import { describe, expect, it } from "vitest"

import { oxlintFindings } from "../findings.mjs"

const view = "apps/vibest-web/src/routes/home.tsx"

describe("no-view-style", () => {
  const found = ["1 vibest(no-view-style)"]

  it("refuses styling imports and style attributes in app views", () => {
    for (const source of [
      `import { Button } from "@base-ui/react/button"\nexport { Button }\n`,
      `import { Dialog } from "@base-ui/react"\nexport { Dialog }\n`,
      `import { twMerge } from "tailwind-merge"\nexport { twMerge }\n`,
      `import { cva } from "class-variance-authority"\nexport { cva }\n`,
      `import { Button } from "@vibest/ui/src/components/button.tsx"\nexport { Button }\n`,
      `import { cn } from "@vibest/ui/lib/utils"\nexport { cn }\n`,
      `export { Button } from "@vibest/ui/components/button"\n`,
      `export * from "@base-ui/react/menu"\n`,
      `export const load = () => import("@vibest/ui/components/button")\n`,
      `export const A = () => <div className="p-4" />\n`,
      `export const A = () => <div style={{ padding: 4 }} />\n`,
    ])
      expect(oxlintFindings(source, view)).toEqual(found)

    expect(oxlintFindings(`import "@vibest/ui/styles.css"\n`, view)).toEqual(found)
    expect(oxlintFindings(`import "@vibest/ui/lib/utils"\n`, "apps/vibest-web/src/main.tsx")).toEqual(found)
  })

  it("allows the @vibest/ui entry, the stylesheet in main.tsx, other props and code outside app views", () => {
    expect(oxlintFindings(`import "@vibest/ui/styles.css"\n`, "apps/vibest-web/src/main.tsx")).toEqual([])
    expect(
      oxlintFindings(
        `import { Button, Stack } from "@vibest/ui"\nexport const A = () => <Stack gap="sm"><Button variant="outline">Go</Button></Stack>\n`,
        view,
      ),
    ).toEqual([])
    expect(oxlintFindings(`export const A = () => <div className="p-4" />\n`, "packages/ui/src/vibest/a.tsx")).toEqual(
      [],
    )
    expect(
      oxlintFindings(`import { cva } from "class-variance-authority"\nexport { cva }\n`, "packages/ui/src/a.ts"),
    ).toEqual([])
  })
})
