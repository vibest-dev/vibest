import { useLocalSearchParams } from "expo-router"

import { DevicesScreen } from "../src/screens/devices.tsx"

export default function DevicesRoute() {
  const { state } = useLocalSearchParams<{ state?: string }>()

  return <DevicesScreen preview={state} />
}
