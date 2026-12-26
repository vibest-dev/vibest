import type { Palette, TypeScale } from "./theme-types.ts"

export const type: TypeScale = {
  largeTitle: { fontSize: 28, lineHeight: 36, fontWeight: "500" },
  title: { fontSize: 22, lineHeight: 28, fontWeight: "500" },
  title3: { fontSize: 18, lineHeight: 24, fontWeight: "500" },
  headline: { fontSize: 16, lineHeight: 24, fontWeight: "500", letterSpacing: 0.1 },
  body: { fontSize: 16, lineHeight: 24, letterSpacing: 0.2 },
  callout: { fontSize: 16, lineHeight: 24, letterSpacing: 0.2 },
  subhead: { fontSize: 14, lineHeight: 20, letterSpacing: 0.2 },
  footnote: { fontSize: 13, lineHeight: 18, letterSpacing: 0.2 },
  caption: { fontSize: 12, lineHeight: 16, letterSpacing: 0.4 },
  mono: { fontSize: 13, lineHeight: 19, fontFamily: "monospace" },
}

const light: Palette = {
  background: "#f4f4f5",
  card: "#ffffff",
  raised: "#ffffff",
  foreground: "#262626",
  mutedForeground: "#5f5f66",
  faint: "#76767c",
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
  faint: "#8c8c92",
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
