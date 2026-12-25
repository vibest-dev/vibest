import type { ReactNode } from "react"
import { View } from "react-native"

export const BottomSheetView = ({ children }: { children: ReactNode }) => <View>{children}</View>

export const BottomSheetScrollView = BottomSheetView

export default function BottomSheet({ children, index }: { children: ReactNode; index: number }) {
  return index < 0 ? null : <View>{children}</View>
}
