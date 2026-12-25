import { useLocalSearchParams } from "expo-router"

import { AskScreen } from "../../../../src/screens/ask.tsx"

export default function AskRoute() {
  const { environmentId, projectId, attentionId } = useLocalSearchParams<{
    environmentId: string
    projectId: string
    attentionId: string
  }>()

  return <AskScreen attentionId={attentionId} environmentId={environmentId} projectId={projectId} />
}
