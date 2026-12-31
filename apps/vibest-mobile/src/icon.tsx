import { SymbolView } from "expo-symbols"
import { type ColorValue, useWindowDimensions } from "react-native"

import { ACTION_ICONS, type ActionIcon } from "./icons.ts"
import { IOS } from "./platform.ts"
import { useTheme } from "./theme.ts"

export type { ActionIcon }

export function Icon({ name, size = 18, color }: { name: ActionIcon; size?: number; color?: ColorValue }) {
  const theme = useTheme()
  const { fontScale } = useWindowDimensions()

  return (
    <SymbolView
      name={ACTION_ICONS[name]}
      size={IOS ? size : size / fontScale}
      style={{ width: size, height: size }}
      tintColor={color ?? theme.mutedForeground}
    />
  )
}
