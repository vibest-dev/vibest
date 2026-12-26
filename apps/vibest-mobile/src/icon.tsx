import { SymbolView } from "expo-symbols"
import type { ComponentProps } from "react"
import type { ColorValue } from "react-native"

type Name = ComponentProps<typeof SymbolView>["name"]

export function Icon({ name, size = 17, color }: { name: Name; size?: number; color: ColorValue }) {
  return <SymbolView name={name} size={size} tintColor={color} />
}
