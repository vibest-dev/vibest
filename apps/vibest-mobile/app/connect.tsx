import { useLocalSearchParams, useRouter } from "expo-router"

import { useComputers } from "../src/computers.ts"
import { Connect } from "../src/connect.tsx"
import { deviceStore } from "../src/credentials"

export default function ConnectRoute() {
  const router = useRouter()
  const { refresh } = useComputers()
  const { link, state } = useLocalSearchParams<{ link?: string; state?: string }>()

  return (
    <Connect
      link={link}
      onConnected={() => void refresh().then(() => router.dismissTo("/"))}
      preview={state}
      store={deviceStore}
    />
  )
}
