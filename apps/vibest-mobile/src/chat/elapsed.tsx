import { duration } from "@vibest/app-api/rows"
import { useWindowDimensions } from "react-native"

import { useNow } from "../now.ts"
import { Txt } from "../ui.tsx"

export const SECOND = 1000

const LETTER = 8.5

export function Took({ children }: { children: string }) {
  const { fontScale } = useWindowDimensions()

  return (
    <Txt
      kind="small"
      numberOfLines={1}
      style={{ fontVariant: ["tabular-nums"], minWidth: children.length * LETTER * fontScale }}
    >
      {children}
    </Txt>
  )
}

export function Elapsed({ since }: { since: number }) {
  const now = useNow(SECOND)

  return <Took>{duration(now - since)}</Took>
}
