import { useSyncExternalStore } from "react"
import { AppState } from "react-native"

const onChange = (listener: () => void) => {
  const subscription = AppState.addEventListener("change", listener)

  return () => subscription.remove()
}

export const useAppOpen = (): boolean => useSyncExternalStore(onChange, () => AppState.currentState !== "background")
