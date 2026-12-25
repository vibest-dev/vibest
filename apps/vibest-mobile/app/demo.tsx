import { Redirect, useLocalSearchParams } from "expo-router"
import { useEffect } from "react"

import { useComputers } from "../src/computers.ts"
import { Loading, Screen } from "../src/ui.tsx"

export default function DemoRoute() {
  const { to = "/" } = useLocalSearchParams<{ to?: string }>()
  const { demo, showDemo } = useComputers()

  useEffect(() => {
    if (!demo) void showDemo()
  }, [demo, showDemo])

  if (demo) return <Redirect href={to} withAnchor />

  return (
    <Screen>
      <Loading />
    </Screen>
  )
}
