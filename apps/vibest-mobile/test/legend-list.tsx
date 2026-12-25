import { type ReactElement, type ReactNode, type Ref, useImperativeHandle, useRef } from "react"
import { Pressable, View } from "react-native"

const END = {
  isAtEnd: true,
  isFollowingEnd: true,
  distanceFromEnd: 0,
  scrollLength: 640,
  listen: () => () => undefined,
}

export const useKeyboardScrollToEnd = () => ({ freeze: { value: false }, scrollMessageToEnd: async () => undefined })

export function LegendList<T>({
  data,
  renderItem,
  keyExtractor,
  ListHeaderComponent,
  onStartReached,
  onScroll,
  ref,
}: {
  data: readonly T[]
  renderItem: (info: { item: T; index: number }) => ReactNode
  keyExtractor: (item: T) => string
  ListHeaderComponent?: ReactElement
  onStartReached?: () => void
  onScroll?: () => void
  ref?: Ref<{ getState: () => typeof END }>
}) {
  const state = useRef(END)

  useImperativeHandle(ref, () => ({ getState: () => state.current }))

  const grow = () => {
    state.current = { ...END, isAtEnd: false, distanceFromEnd: 400 }
    onScroll?.()
  }

  const toStart = () => {
    state.current = { ...END, isAtEnd: false, isFollowingEnd: false, distanceFromEnd: 4000 }
    onScroll?.()
    onStartReached?.()
  }

  return (
    <View>
      <Pressable accessibilityLabel="Grow under the end" accessibilityRole="button" onPress={grow} />
      <Pressable accessibilityLabel="Scroll to the start" accessibilityRole="button" onPress={toStart} />
      {ListHeaderComponent}
      {data.map((item, index) => (
        <View key={keyExtractor(item)}>{renderItem({ item, index })}</View>
      ))}
    </View>
  )
}

export const KeyboardAwareLegendList = LegendList
