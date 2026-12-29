import { useLocalSearchParams } from "expo-router"

import { ChangesScreen } from "../../../src/screens/changes.tsx"

export default function ChangesRoute() {
  const { environmentId, sessionId } = useLocalSearchParams<{ environmentId: string; sessionId: string }>()

  return <ChangesScreen environmentId={environmentId} sessionId={sessionId} />
}
