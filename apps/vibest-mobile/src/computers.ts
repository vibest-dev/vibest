import type { Computer } from "@vibest/app-api/pairing"
import { createContext, useContext } from "react"

export interface Computers {
  readonly list: readonly Computer[]
  readonly demo: boolean
  readonly refresh: () => void
  readonly remove: (id: string) => void
  readonly lastAnswer: (environmentId: string) => number | null
}

export const ComputersContext = createContext<Computers>({
  list: [],
  demo: false,
  refresh: () => undefined,
  remove: () => undefined,
  lastAnswer: () => null,
})

export const useComputers = (): Computers => useContext(ComputersContext)
