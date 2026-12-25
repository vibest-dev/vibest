import { Color } from "expo-router"

import type { Palette } from "./theme-types.ts"

export { type } from "./palette-material.ts"

const role = Color.android.dynamic

export const palette = (dark: boolean): Palette => ({
  background: role.surface,
  card: dark ? role.surfaceContainer : role.surfaceContainerLow,
  raised: role.surfaceContainerHigh,
  foreground: role.onSurface,
  mutedForeground: role.onSurfaceVariant,
  faint: role.outline,
  separator: role.outlineVariant,
  fill: role.surfaceContainerHighest,
  pressed: dark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.1)",
  bar: role.surfaceContainer,
  tint: role.primary,
  onTint: role.onPrimary,
  tintFill: role.secondaryContainer,
  onTintFill: role.onSecondaryContainer,
})
