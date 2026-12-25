import { useLocalSearchParams } from "expo-router"

import { NewAgentScreen } from "../src/screens/new-agent.tsx"

export default function NewAgentRoute() {
  const { environmentId, projectId } = useLocalSearchParams<{ environmentId?: string; projectId?: string }>()

  return (
    <NewAgentScreen
      given={environmentId === undefined || projectId === undefined ? null : { environmentId, projectId }}
    />
  )
}
