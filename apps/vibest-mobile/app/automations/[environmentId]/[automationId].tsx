import { useLocalSearchParams } from "expo-router"

import { AutomationDetail } from "../../../src/screens/automation.tsx"

export default function AutomationRoute() {
  const { environmentId, automationId } = useLocalSearchParams<{ environmentId: string; automationId: string }>()

  return <AutomationDetail automationId={automationId} environmentId={environmentId} />
}
