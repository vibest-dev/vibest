import { useLocalSearchParams, useRouter } from "expo-router"
import { useCallback, useEffect, useRef } from "react"

import { useComputers } from "../src/computers.ts"
import { Connect } from "../src/connect.tsx"
import { deviceStore } from "../src/credentials"

export default function ConnectRoute() {
  const router = useRouter()
  const { list, refresh } = useComputers()
  const { link } = useLocalSearchParams<{ link?: string }>()
  const count = useRef(list.length)
  const left = useRef(false)

  const leave = useCallback(() => {
    if (left.current) return

    left.current = true
    router.dismissTo("/")
  }, [router])

  useEffect(() => {
    if (list.length > count.current) leave()
  }, [leave, list])

  return <Connect link={link} onConnected={() => void refresh().then(leave)} store={deviceStore} />
}
