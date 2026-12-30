import { type ReactNode, useEffect, useRef } from "react"
import { View } from "react-native"

export const BottomSheetView = ({ children }: { children: ReactNode }) => <View>{children}</View>

export const BottomSheetScrollView = ({ children }: { children: ReactNode }) => (
  <View testID="sheet-scroll">{children}</View>
)

export const useBottomSheet = () => ({ expand: () => undefined })

export default function BottomSheet({
  children,
  index,
  onClose,
  snapPoints,
}: {
  children: ReactNode
  index: number
  onClose?: () => void
  snapPoints?: readonly string[]
}) {
  const closed = index < 0
  const close = useRef(onClose)

  useEffect(() => {
    if (closed) close.current?.()
  }, [closed])

  return closed ? null : (
    <View testID={snapPoints === undefined ? "sheet" : `sheet-${snapPoints.join(",")}`}>{children}</View>
  )
}
