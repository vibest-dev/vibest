import { describe, expect, it } from "vitest"

import { sidebarGroupFill, sidebarHover, sidebarSelectedFill, sidebarSelectedInk } from "./sidebar-row.ts"
import type { Theme } from "./theme-colors.ts"
import { hoverFill } from "./tokens.ts"

const palette = (overrides: Partial<Theme>): Theme => ({
  background: "#ffffff",
  surface: "#ffffff",
  canvas: "#fafafa",
  chrome: "#f4f4f4",
  popover: "#ffffff",
  raised: "#ffffff",
  hover: "#1f23280f",
  selected: "#ffffff",
  border: "#00000014",
  input: "#d4d4d8",
  foreground: "#1f2328",
  muted: "#696d71",
  dim: "#696969",
  accent: "#0969da",
  accent_foreground: "#ffffff",
  solid: "#18181b",
  solid_foreground: "#fafafa",
  selection: "#d1d6dd",
  working: "#1447e6",
  blocked: "#ba3e0c",
  done: "#007650",
  idle: "#71717b",
  unknown: "#9f9fa9",
  ansi0: "#000000",
  ansi1: "#cd3131",
  ansi2: "#107c10",
  ansi3: "#949800",
  ansi4: "#0451a5",
  ansi5: "#bc05bc",
  ansi6: "#0598bc",
  ansi7: "#555555",
  ansi8: "#666666",
  ansi9: "#cd3131",
  ansi10: "#14ce14",
  ansi11: "#b5ba00",
  ansi12: "#0451a5",
  ansi13: "#bc05bc",
  ansi14: "#0598bc",
  ansi15: "#a5a5a5",
  ...overrides,
})

describe("sidebar row theme tokens (#1975)", () => {
  it("uses white selected row, black ink, and translucent pale hover in light mode", () => {
    const light = palette({})

    expect(sidebarSelectedFill(light)).toBe("#ffffff")
    expect(sidebarSelectedInk(light)).toBe("#000000")
    expect(sidebarHover(light)).toBe("#ffffffab")
    expect(sidebarGroupFill(light)).toBe("#0000000b")
    expect(hoverFill(light)).toBe("#00000014")
  })

  it("uses 12% white selected fill and theme hover in dark mode", () => {
    const dark = palette({
      background: "#0d1117",
      chrome: "#0c0e11",
      hover: "#ffffff0a",
      selected: "#1e2023",
      border: "#2e3135",
      foreground: "#e6edf3",
    })

    expect(sidebarSelectedFill(dark)).toBe("#ffffff1f")
    expect(sidebarSelectedInk(dark)).toBe("#e6edf3")
    expect(sidebarHover(dark)).toBe("#ffffff0a")
    expect(sidebarGroupFill(dark)).toBe("#ffffff0a")
    expect(hoverFill(dark)).toBe("#2e313580")
  })
})
