import { useLocalSearchParams } from "expo-router"

import { NewAgentOnIssue, NewAgentScreen } from "../src/screens/new-agent.tsx"

export default function NewAgentRoute() {
  const { environmentId, projectId, issueId } = useLocalSearchParams<{
    environmentId?: string
    projectId?: string
    issueId?: string
  }>()

  if (environmentId === undefined || projectId === undefined) return <NewAgentScreen given={null} />

  return issueId === undefined ? (
    <NewAgentScreen given={{ environmentId, projectId }} />
  ) : (
    <NewAgentOnIssue given={{ environmentId, projectId }} issueId={issueId} />
  )
}
