import { useLive } from "@vibest/app-api/context"
import type { Way } from "@vibest/app-api/fleet"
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
  readonly leaveDemo: () => Promise<boolean>
  readonly lastAnswer: (environmentId: string) => number | null
  readonly listReads: (environmentId: string) => number
  readonly hostName: (environmentId: string) => string
  readonly way: (environmentId: string) => Way
  readonly onConnected: (listener: (environmentId: string) => void) => () => void
}

export const ComputersContext = createContext<Computers | null>(null)

export const useComputers = (): Computers => {
  const computers = useContext(ComputersContext)

  if (computers === null) throw new Error("useComputers outside the connection")

  return computers
}

export const useWay = (environmentId: string): Way => {
  const { way } = useComputers()

  return useLive(() => way(environmentId))
}
