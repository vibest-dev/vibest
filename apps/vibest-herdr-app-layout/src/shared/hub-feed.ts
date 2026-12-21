import { shared } from "herdr"

import type { HubData } from "./hub-data.ts"
import { CACHE } from "./view-state-slots.ts"

export class HubFeed {
  raw = ""
  value: HubData | null = null

  get data(): HubData | null {
    const raw = String(shared(CACHE.hub) ?? "")

    if (raw !== this.raw) {
      this.raw = raw
      this.value = raw === "" ? null : JSON.parse(raw)
    }

    return this.value
  }
}
