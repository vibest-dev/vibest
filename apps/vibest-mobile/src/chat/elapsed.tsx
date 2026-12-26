import { duration } from "@vibest/app-api/rows"
import { type ColorValue, useWindowDimensions } from "react-native"

import { useNow } from "../now.ts"
import { Txt } from "../ui.tsx"

export const SECOND = 1000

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
  const now = useNow(SECOND)

  return (
    <Took color={color} kind="subhead">
      {duration(now - since)}
    </Took>
  )
}
