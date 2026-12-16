import { describe, expect, it } from "vitest"

const committed = import.meta.glob(
  [
    "../../herdr-app-layout/RECIPE.md",
    "../../herdr-app-layout/preview.png",
    "../../herdr-app-layout/layouts/vibest.json",
  ],
  { query: "?raw", import: "default", eager: true },
)

const text = (files: Readonly<Record<string, string>>, end: string): string =>
  String(Object.entries(files).find(([name]) => name.endsWith(end))?.[1] ?? "")

describe("the herdr-app-layout folder herdr.dev lists", () => {
  it("has RECIPE.md, preview.png and the vibest layout", () => {
    for (const file of ["RECIPE.md", "preview.png", "layouts/vibest.json"]) {
      expect(text(committed, `herdr-app-layout/${file}`), file).not.toBe("")
    }
  })
})
