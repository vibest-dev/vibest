import { useWindowDimensions } from "react-native"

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
