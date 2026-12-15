import { describe, expect, it } from "vitest"

const committed = import.meta.glob(
  [
    "../../herdr-app-layout/RECIPE.md",
    "../../herdr-app-layout/preview.png",
    "../../herdr-app-layout/layouts/vibest.json",
    "../../herdr-app-layout/mods/vibest-sidebar/main.js",
  ],
  { query: "?raw", import: "default", eager: true },
)

const source = import.meta.glob(["./src/mods/vibest-sidebar/update-mods.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
})

const text = (files: Readonly<Record<string, string>>, end: string): string =>
  String(Object.entries(files).find(([name]) => name.endsWith(end))?.[1] ?? "")

describe("the herdr-app-layout folder herdr.dev lists", () => {
  it("has RECIPE.md, preview.png and the vibest layout", () => {
    for (const file of ["RECIPE.md", "preview.png", "layouts/vibest.json"]) {
      expect(text(committed, `herdr-app-layout/${file}`), file).not.toBe("")
    }
  })

  it("carries the current Update mods script, so a copy added from herdr.dev can update itself (pnpm --filter vibest-herdr-app-layout folder refreshes it)", () => {
    const updater = text(source, "update-mods.ts")
    const start = updater.indexOf("INSTALL_SCRIPT = `") + "INSTALL_SCRIPT = `".length
    const script = updater.slice(start, updater.indexOf("`", start))
    const sidebar = text(committed, "mods/vibest-sidebar/main.js")

    expect(script).toContain("curl")
    expect(sidebar).toContain(script)
    expect(sidebar).toContain("vibest-herdr-app-layout-")
  })
})
