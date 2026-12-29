import { useNavigation } from "expo-router"
import { useEffect, useState } from "react"

import { useListPlace } from "./list-place.ts"

export const useSearch = (placeholder: string, enabled = true): string => {
  const navigation = useNavigation()
  const place = useListPlace()
  const beside = place !== null
  const [query, setQuery] = useState("")

  useEffect(() => {
    if (beside) return

    navigation.setOptions({
      headerSearchBarOptions: enabled
        ? {
            placeholder,
            hideWhenScrolling: true,
            onChangeText: (event: { nativeEvent: { text: string } }) => setQuery(event.nativeEvent.text),
          }
        : undefined,
    })
  }, [beside, enabled, navigation, placeholder])

  if (!enabled) return ""

  return (place?.query ?? query).trim()
}
