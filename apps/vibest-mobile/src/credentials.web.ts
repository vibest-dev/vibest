import type { Computer } from "@vibest/app-api/pairing"

import type { ComputerStore } from "./credentials.ts"

const held = new Map<string, Computer>()

export const deviceStore: ComputerStore = {
  demoOnly: true,
  read: async () => [...held.values()],
  add: async (computer) => {
    held.set(computer.id, computer)
  },
  signedOut: async () => undefined,
  remove: async (id) => {
    held.delete(id)
  },
}
