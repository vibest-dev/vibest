import { DEMO_URL } from "@vibest/app-api/demo"
import type { Credentials } from "@vibest/app-api/pairing"

import type { CredentialStore } from "./credentials.ts"

const held = new Map<"demo", Credentials>()

export const deviceStore: CredentialStore = {
  demoOnly: true,
  read: async () => held.get("demo") ?? null,
  write: async (credentials) => {
    if (credentials.url === DEMO_URL) held.set("demo", credentials)
  },
  clear: async () => {
    held.clear()
  },
}
