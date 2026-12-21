import { useLocalSearchParams } from "expo-router"

import { IssueScreen } from "../../../../src/screens/issue.tsx"

export default function IssueRoute() {
  const { environmentId, projectId, issueId } = useLocalSearchParams<{
    environmentId: string
    projectId: string
    issueId: string
  }>()

  return <IssueScreen environmentId={environmentId} issueId={issueId} projectId={projectId} />
}
