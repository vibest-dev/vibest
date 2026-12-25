import { type ReactElement, type ReactNode, type Ref, useImperativeHandle } from "react"
import { Pressable, View } from "react-native"

const state = { isAtEnd: true, isFollowingEnd: true, listen: () => () => undefined }

export const useKeyboardScrollToEnd = () => ({ freeze: { value: false }, scrollMessageToEnd: async () => undefined })

export function LegendList<T>({
  data,
  renderItem,
  keyExtractor,
  ListHeaderComponent,
  onStartReached,
  ref,
}: {
  data: readonly T[]
  renderItem: (info: { item: T; index: number }) => ReactNode
  keyExtractor: (item: T) => string
  ListHeaderComponent?: ReactElement
  onStartReached?: () => void
  ref?: Ref<{ getState: () => typeof state }>
}) {
  useImperativeHandle(ref, () => ({ getState: () => state }))

  return (
    <View>
      <Pressable accessibilityLabel="Scroll to the start" accessibilityRole="button" onPress={onStartReached} />
      {ListHeaderComponent}
      {data.map((item, index) => (
        <View key={keyExtractor(item)}>{renderItem({ item, index })}</View>
      ))}
    </View>
  )
}

export const KeyboardAwareLegendList = LegendList
