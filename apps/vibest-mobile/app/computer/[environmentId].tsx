import { useLocalSearchParams } from "expo-router"

import { ComputerScreen } from "../../src/screens/computer.tsx"

export default function ComputerRoute() {
  const { environmentId } = useLocalSearchParams<{ environmentId: string }>()

  return <ComputerScreen environmentId={environmentId} />
}
