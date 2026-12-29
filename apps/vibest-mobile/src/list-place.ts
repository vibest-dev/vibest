import { useRouter } from "expo-router"
import { createContext, useContext } from "react"

export interface ListPlace {
  readonly query: string
  readonly chosen: string
  readonly open: (href: string) => void
}

export const ListPlaceContext = createContext<ListPlace | null>(null)

export const useListPlace = (): ListPlace | null => useContext(ListPlaceContext)

export const useRowLink = (href: string) => {
  const router = useRouter()
  const place = useListPlace()

  return {
    chosen: place?.chosen === href,
    onPress: () => (place === null ? router.push(href) : place.open(href)),
  }
}
