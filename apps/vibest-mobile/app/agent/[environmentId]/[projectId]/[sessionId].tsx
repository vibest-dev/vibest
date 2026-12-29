import { useLocalSearchParams } from "expo-router"

import { AgentScreen } from "../../../../src/screens/agent.tsx"

export default function AgentRoute() {
  const { environmentId, sessionId } = useLocalSearchParams<{ environmentId: string; sessionId: string }>()

  return <AgentScreen environmentId={environmentId} sessionId={sessionId} />
}
