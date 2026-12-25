import { PlatformColor } from "react-native"

import type { Palette, TypeScale } from "./theme-types.ts"

const MONO = "ui-monospace"

export const palette = (dark: boolean): Palette => ({
  background: PlatformColor("systemGroupedBackground"),
  card: PlatformColor("secondarySystemGroupedBackground"),
  raised: PlatformColor(dark ? "tertiarySystemBackground" : "systemBackground"),
  foreground: PlatformColor("label"),
  mutedForeground: PlatformColor("secondaryLabel"),
  faint: PlatformColor("tertiaryLabel"),
  separator: PlatformColor("separator"),
  fill: PlatformColor("tertiarySystemFill"),
  pressed: PlatformColor("systemFill"),
  bar: PlatformColor("systemBackground"),
  tint: PlatformColor("label"),
  onTint: PlatformColor("systemBackground"),
  tintFill: PlatformColor("secondarySystemFill"),
  onTintFill: PlatformColor("label"),
})

export const type: TypeScale = {
  largeTitle: { fontSize: 34, lineHeight: 41, fontWeight: "700", letterSpacing: 0.4 },
  title: { fontSize: 22, lineHeight: 28, fontWeight: "700", letterSpacing: -0.26 },
  title3: { fontSize: 20, lineHeight: 25, fontWeight: "600", letterSpacing: -0.45 },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: "600", letterSpacing: -0.43 },
  body: { fontSize: 17, lineHeight: 22, letterSpacing: -0.43 },
  callout: { fontSize: 16, lineHeight: 21, letterSpacing: -0.31 },
  subhead: { fontSize: 15, lineHeight: 20, letterSpacing: -0.23 },
  footnote: { fontSize: 13, lineHeight: 18, letterSpacing: -0.08 },
  caption: { fontSize: 12, lineHeight: 16 },
  mono: { fontSize: 13, lineHeight: 19, fontFamily: MONO },
}
