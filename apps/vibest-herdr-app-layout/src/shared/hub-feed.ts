import type { VibestState } from "@vibest/state/vibest-model"
import type { AsyncContext } from "gpui-kit"
import { setShared, shared } from "herdr"

import { type HubData, hubEnvironments } from "./hub-data.ts"
import { hubSnapshot } from "./vibest-source.ts"
import { CACHE } from "./view-state-slots.ts"

export const HUB_REFRESH_MS = 10_000

const stored = (): string => String(shared(CACHE.hub) ?? "")

export class HubFeed {
  raw = ""
  value: HubData | null = null
  loading = false
  again = false

  get data(): HubData | null {
    const raw = stored()

    if (raw !== this.raw) {
      this.raw = raw
      this.value = raw === "" ? null : JSON.parse(raw)
    }

    return this.value
  }

  refresh(cx: AsyncContext, state: VibestState): void {
    if (state.note !== "") return

    if (this.loading) {
      this.again = true

      return
    }

    this.loading = true
    cx.spawn(async (task) => {
      const data = await hubSnapshot(hubEnvironments(state)).finally(() => {
        this.loading = false
      })

      const raw = JSON.stringify(data)

      if (raw !== stored()) setShared(CACHE.hub, raw)

      if (this.again) {
        this.again = false
        this.refresh(task, state)
      }
    })
  }
}
