import { createContext, createElement, type ReactNode, useContext, useMemo, useState } from "react"
import { useSafeAreaFrame } from "react-native-safe-area-context"

import { useComputers } from "./computers.ts"
import { listWidthIn } from "./layout.ts"

export interface Wide {
  readonly list: number
  readonly shown: boolean
  readonly page: number
  readonly toggle: () => void
}

const WideContext = createContext<Wide | null>(null)

export const useWide = (): Wide | null => useContext(WideContext)

export function WideProvider({ children }: { children: ReactNode }) {
  const frame = useSafeAreaFrame()
  const paired = useComputers().list.length > 0
  const [shown, setShown] = useState(true)
  const list = paired ? listWidthIn(frame) : null

  const wide = useMemo(
    () =>
      list === null
        ? null
        : { list, shown, page: frame.width - (shown ? list : 0), toggle: () => setShown((before) => !before) },
    [frame.width, list, shown],
  )

  return createElement(WideContext, { value: wide }, children)
}
