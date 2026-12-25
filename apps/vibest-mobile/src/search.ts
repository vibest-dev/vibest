import { useNavigation } from "expo-router"
import { useEffect, useState } from "react"

export const useSearch = (placeholder: string): string => {
  const navigation = useNavigation()
  const [query, setQuery] = useState("")

  useEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions: {
        placeholder,
        hideWhenScrolling: true,
        onChangeText: (event: { nativeEvent: { text: string } }) => setQuery(event.nativeEvent.text),
      },
    })
  }, [navigation, placeholder])

  return query.trim()
}
