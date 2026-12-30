import { type ReactNode, useEffect, useRef } from "react"
import { type StyleProp, View, type ViewStyle } from "react-native"

export const BottomSheetView = ({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) => (
  <View style={style} testID="sheet-content">
    {children}
  </View>
)

export const BottomSheetScrollView = ({
  children,
  contentContainerStyle,
}: {
  children: ReactNode
  contentContainerStyle?: StyleProp<ViewStyle>
}) => (
  <View style={contentContainerStyle} testID="sheet-scroll">
    {children}
  </View>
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
