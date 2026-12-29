import { PlatformColor } from "react-native"

import type { Palette, TypeScale } from "./theme-types.ts"
import { sizes } from "./type-sizes.ts"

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
  title: { ...sizes.title, letterSpacing: -0.45 },
  text: { ...sizes.text, letterSpacing: -0.43 },
  label: { ...sizes.label, letterSpacing: -0.43 },
  prose: { ...sizes.prose, letterSpacing: -0.43 },
  code: { ...sizes.code, fontFamily: "ui-monospace" },
  small: { ...sizes.small, letterSpacing: -0.23 },
  group: { ...sizes.group, letterSpacing: -0.23 },
}
