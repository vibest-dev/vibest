import { useLocalSearchParams, useRouter } from "expo-router"

import { useComputers } from "../src/computers.ts"
import { Connect } from "../src/connect.tsx"
import { deviceStore } from "../src/credentials"

export default function ConnectRoute() {
  const router = useRouter()
  const { refresh } = useComputers()
  const { link } = useLocalSearchParams<{ link?: string }>()

  return (
    <Connect link={link} onConnected={() => void refresh().then(() => router.dismissTo("/"))} store={deviceStore} />
  )
}
