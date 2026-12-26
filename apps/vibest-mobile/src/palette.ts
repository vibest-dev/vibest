import type { Palette } from "./theme-types.ts"

export { type } from "./palette-material.ts"

const light: Palette = {
  background: "#f4f4f5",
  card: "#ffffff",
  raised: "#ffffff",
  foreground: "#262626",
  mutedForeground: "#5f5f66",
  faint: "#8e8d94",
  separator: "rgba(0,0,0,0.1)",
  fill: "rgba(0,0,0,0.05)",
  pressed: "rgba(0,0,0,0.1)",
  bar: "#ffffff",
  tint: "#262626",
  onTint: "#fafafa",
  tintFill: "rgba(0,0,0,0.08)",
  onTintFill: "#262626",
}

const dark: Palette = {
  background: "#111111",
  card: "#1b1b1b",
  raised: "#262626",
  foreground: "#f5f5f5",
  mutedForeground: "#a3a3a3",
  faint: "#76767c",
  separator: "rgba(255,255,255,0.1)",
  fill: "rgba(255,255,255,0.07)",
  pressed: "rgba(255,255,255,0.12)",
  bar: "#161616",
  tint: "#f5f5f5",
  onTint: "#262626",
  tintFill: "rgba(255,255,255,0.12)",
  onTintFill: "#f5f5f5",
}

export const palette = (isDark: boolean): Palette => (isDark ? dark : light)
