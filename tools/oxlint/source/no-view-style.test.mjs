import { describe, expect, it } from "vitest"

import { oxlintBatch } from "../findings.mjs"

const view = "apps/vibest-web/src/routes/home.tsx"

describe("no-view-style", () => {
  const found = ["1 vibest(no-view-style)"]
  const batch = oxlintBatch()

  const refusedInView = [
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
    `import "@vibest/ui/styles.css"\n`,
  ].map((source) => batch.file(source, view))

  const mainUtils = batch.file(`import "@vibest/ui/lib/utils"\n`, "apps/vibest-web/src/main.tsx")

  it("refuses styling imports and style attributes in app views", () => {
    for (const findings of refusedInView) expect(findings()).toEqual(found)

    expect(mainUtils()).toEqual(found)
  })

  const allowed = batch.files({
    "apps/vibest-web/src/main.tsx": `import "@vibest/ui/styles.css"\n`,
    [view]: `import { Button, Stack } from "@vibest/ui"\nexport const A = () => <Stack gap="sm"><Button variant="outline">Go</Button></Stack>\n`,
    "packages/ui/src/vibest/a.tsx": `export const A = () => <div className="p-4" />\n`,
    "packages/ui/src/a.ts": `import { cva } from "class-variance-authority"\nexport { cva }\n`,
  })

  it("allows the @vibest/ui entry, the stylesheet in main.tsx, other props and code outside app views", () => {
    expect(allowed()).toEqual({
      "apps/vibest-web/src/main.tsx": [],
      [view]: [],
      "packages/ui/src/vibest/a.tsx": [],
      "packages/ui/src/a.ts": [],
    })
  })
})
