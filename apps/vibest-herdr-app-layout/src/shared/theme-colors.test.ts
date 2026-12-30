import { describe, expect, it } from "vitest"

import {
  agentStatusColor,
  alertColors,
  controlBorderColor,
  destructiveColor,
  destructiveFill,
  dialogFooterBg,
  pressedColor,
  pullToneColor,
  successIconColor,
  tintBg,
  warningIconColor,
} from "./chosen-color.ts"
import type { Theme } from "./theme-colors.ts"

const sample = (background: `#${string}`): Theme => ({
  background,
  surface: background,
  canvas: background,
  chrome: background,
  popover: background,
  raised: background,
  hover: "#0000000a",
  selected: "#0000000f",
  border: "#00000014",
  input: "#0000001a",
  foreground: "#262626",
  muted: "#686868",
  dim: "#737373",
  accent: "#0969da",
  accent_foreground: "#ffffff",
  solid: "#262626",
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
})

const raw = import.meta.glob(["./theme-colors.ts", "../../types/herdr-app-0.1.21/herdr.d.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
})

const source = (name: string): string => String(Object.entries(raw).find(([path]) => path.endsWith(name))?.[1] ?? "")

const documented = (): string[] => {
  const doc = source("herdr.d.ts")
  const start = doc.indexOf("Every theme color by name:")
  const text = doc.slice(start, doc.indexOf("Light and dark", start)).replaceAll(/\([^)]*\)|\*/g, " ")
  const names = text.slice(text.indexOf(":") + 1).match(/[a-z_]+[0-9]*/g) ?? []
  const ansi = Array.from({ length: 16 }, (_, i) => `ansi${i}`)

  return [...names.filter((name) => !["and", "ansi0", "ansi15"].includes(name)), ...ansi].sort()
}

describe("theme colors", () => {
  it("types exactly the colors herdr.d.ts documents for theme(), so a mod naming any other color fails typecheck", () => {
    const listed = source("theme-colors.ts")
    const block = listed.slice(listed.indexOf("THEME_COLORS = ["), listed.indexOf("] as const"))
    const typed = [...block.matchAll(/"([a-z_0-9]+)"/g)].map((m) => m[1]!).sort()

    expect(typed).toEqual(documented())
  })

  it("derives destructive red, status tints, agent error red, and pull state tones from DESIGN.md", () => {
    const light = sample("#ffffff")
    const dark = sample("#141414")

    expect(destructiveColor(light)).toBe("#c10007")
    expect(destructiveColor(dark)).toBe("#ff6467")
    expect(tintBg(light, "#2f9e6a")).toBe("#2f9e6a14")
    expect(tintBg(dark, "#4cb782")).toBe("#4cb78229")
    expect(agentStatusColor(light, "error")).toBe("#c10007")
    expect(agentStatusColor(dark, "error")).toBe("#ff6467")
    expect(agentStatusColor(light, "blocked")).toBe(light.blocked)
    expect(pullToneColor(light, "open")).toBe(light.done)
    expect(pullToneColor(light, "closed")).toBe("#c10007")
    expect(pullToneColor(dark, "closed")).toBe("#ff6467")
    expect(pullToneColor(light, "merged")).toBe(light.ansi5)
    expect(pullToneColor(light, "draft")).toBe(light.muted)
    expect(destructiveFill(light)).toBe("#fb2c36")
    expect(destructiveFill(dark)).toBe("#fb414a")
    expect(warningIconColor()).toBe("#fe9a00")
    expect(successIconColor()).toBe("#00bc7d")
    expect(pressedColor(light)).toBe("#00000010")
    expect(pressedColor(dark)).toBe("#ffffff0d")
    expect(controlBorderColor(light)).toBe("#8f8f8f")
    expect(controlBorderColor(dark)).toBe("#737373")
    expect(dialogFooterBg(light)).toBe("#00000007")
    expect(dialogFooterBg(dark)).toBe("#ffffff07")
    expect(alertColors(light, "default")).toEqual({ border: light.border, bg: "#00000000" })
    expect(alertColors(dark, "default")).toEqual({ border: dark.border, bg: "#ffffff06" })
    expect(alertColors(light, "warning")).toEqual({ border: "#fe9a0052", bg: "#fe9a000a" })
    expect(alertColors(light, "error")).toEqual({ border: "#fb2c3652", bg: "#fb2c360a" })
    expect(alertColors(dark, "error")).toEqual({ border: "#fb414a52", bg: "#fb414a0a" })
  })
})
