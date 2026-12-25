import { type ReactNode, useRef } from "react"
import { ScrollView, type ScrollViewInstance, type StyleProp, type ViewStyle } from "react-native"

import { IOS } from "../platform.ts"

export function Sideways({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const scroll = useRef<ScrollViewInstance>(null)

  return (
    <ScrollView
      contentContainerStyle={style}
      horizontal
      onContentSizeChange={() => {
        if (IOS) scroll.current?.flashScrollIndicators()
      }}
      persistentScrollbar
      ref={scroll}
    >
      {children}
    </ScrollView>
  )
}
