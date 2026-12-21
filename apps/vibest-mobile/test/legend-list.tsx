import type { ReactElement, ReactNode } from "react"
import { View } from "react-native"

export function LegendList<T>({
  data,
  renderItem,
  keyExtractor,
  ListHeaderComponent,
}: {
  data: readonly T[]
  renderItem: (info: { item: T; index: number }) => ReactNode
  keyExtractor: (item: T) => string
  ListHeaderComponent?: ReactElement
}) {
  return (
    <View>
      {ListHeaderComponent}
      {data.map((item, index) => (
        <View key={keyExtractor(item)}>{renderItem({ item, index })}</View>
      ))}
    </View>
  )
}
