import { duration } from "@vibest/app-api/rows"
import { useEffect, useState } from "react"
import type { ColorValue } from "react-native"

import { Txt } from "../ui.tsx"

const SECOND = 1000

export const useNow = (runs: boolean): number => {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!runs) return
    const timer = setInterval(() => setNow(Date.now()), SECOND)

    return () => clearInterval(timer)
  }, [runs])

  return now
}

export function Elapsed({ since, color }: { since: number; color: ColorValue }) {
  const now = useNow(true)

  return (
    <Txt color={color} kind="subhead" style={{ fontVariant: ["tabular-nums"] }}>
      {duration(now - since)}
    </Txt>
  )
}
