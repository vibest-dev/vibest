import type { Computer } from "@vibest/app-api/pairing"
import { createContext, useContext } from "react"

export interface Computers {
  readonly list: readonly Computer[]
  readonly demo: boolean
  readonly refresh: () => Promise<void>
  readonly wake: () => void
  readonly readLists: () => Promise<void>
  readonly remove: (id: string) => Promise<void>
  readonly showDemo: () => Promise<void>
  readonly leaveDemo: () => Promise<void>
  readonly lastAnswer: (environmentId: string) => number | null
}

const nothing = async () => undefined

export const ComputersContext = createContext<Computers>({
  list: [],
  demo: false,
  refresh: nothing,
  wake: () => undefined,
  readLists: nothing,
  remove: nothing,
  showDemo: nothing,
  leaveDemo: nothing,
  lastAnswer: () => null,
})

export const useComputers = (): Computers => useContext(ComputersContext)
