import { useLocalSearchParams } from "expo-router"

import { AgentScreen } from "../../../../src/screens/agent.tsx"

export default function AgentRoute() {
  const { environmentId, projectId, sessionId } = useLocalSearchParams<{
    environmentId: string
    projectId: string
    sessionId: string
  }>()

  return <AgentScreen environmentId={environmentId} projectId={projectId} sessionId={sessionId} />
}
