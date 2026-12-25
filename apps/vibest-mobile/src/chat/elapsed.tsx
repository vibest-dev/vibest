import { duration } from "@vibest/app-api/rows"
import { useEffect, useState } from "react"
import { type ColorValue, useWindowDimensions } from "react-native"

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

const LETTER = 8.5

export function Took({ children, color, kind }: { children: string; color: ColorValue; kind: "subhead" | "footnote" }) {
  const { fontScale } = useWindowDimensions()

  return (
    <Txt
      color={color}
      kind={kind}
      numberOfLines={1}
      style={{ fontVariant: ["tabular-nums"], minWidth: children.length * LETTER * fontScale }}
    >
      {children}
    </Txt>
  )
}

export function Elapsed({ since, color }: { since: number; color: ColorValue }) {
  const now = useNow(true)

  return (
    <Took color={color} kind="subhead">
      {duration(now - since)}
    </Took>
  )
}
