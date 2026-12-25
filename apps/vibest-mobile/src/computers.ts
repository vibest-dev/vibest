import type { Computer } from "@vibest/app-api/pairing"
import { createContext, useContext } from "react"

export interface Computers {
  readonly list: readonly Computer[]
  readonly demo: boolean
  readonly refresh: () => void
  readonly remove: (id: string) => void
  readonly showDemo: () => void
  readonly leaveDemo: () => void
  readonly lastAnswer: (environmentId: string) => number | null
}

const nothing = () => undefined

export const ComputersContext = createContext<Computers>({
  list: [],
  demo: false,
  refresh: nothing,
  remove: nothing,
  showDemo: nothing,
  leaveDemo: nothing,
  lastAnswer: () => null,
})

export const useComputers = (): Computers => useContext(ComputersContext)
