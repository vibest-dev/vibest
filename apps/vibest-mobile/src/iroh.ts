import { dialed } from "@vibest/app-api/line"
import type { Phone } from "@vibest/app-api/pairing"
import { Result } from "effect"
import { Base64 } from "effect/encoding"
import * as SecureStore from "expo-secure-store"
import { AppState } from "react-native"

import { VibestIroh } from "../modules/vibest-iroh/index.ts"

const KEY = "vibest.key"
const NEAR = "vibest.near."
const LONG_AWAY_MS = 5000
const SETTLED_MS = 5000

const options: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }

export const readLinkKey = async (): Promise<Uint8Array> => {
  const saved = await SecureStore.getItemAsync(KEY)

  if (saved !== null) return Result.getOrThrow(Base64.decode(saved))
  const key = VibestIroh.newKey()
  await SecureStore.setItemAsync(KEY, Base64.encode(key), options)

  return key
}

class Lines {
  readonly renewals = new Set<() => void>()
  key: Promise<Uint8Array> | undefined
  shut: Promise<unknown> = Promise.resolve()
  leftAt: number | undefined

  async dial(relays: readonly string[], publicKey: string, protocol: string) {
    const [home = "", ...own] = relays
    this.key ??= readLinkKey()
    const key = await this.key
    await this.shut
    const near = await SecureStore.getItemAsync(`${NEAR}${publicKey}`)
    const line = await VibestIroh.dial(key, own, publicKey, home, near === null ? [] : [near], protocol)

    setTimeout(() => {
      const direct = line.paths().find((path) => path.selected && !path.relay)

      if (direct !== undefined && direct.address !== near)
        void SecureStore.setItemAsync(`${NEAR}${publicKey}`, direct.address, options)
    }, SETTLED_MS)

    return line
  }

  lost() {
    for (const renew of this.renewals) renew()
  }

  moved(state: string) {
    if (state === "background") this.leftAt = Date.now()

    if (state !== "active" || this.leftAt === undefined) return
    const away = Date.now() - this.leftAt
    this.leftAt = undefined

    if (away < LONG_AWAY_MS) return
    this.shut = VibestIroh.shut().catch(() => undefined)

    for (const renew of this.renewals) renew()
  }
}

const lines = new Lines()

AppState.addEventListener("change", (state) => lines.moved(state))

export const phone: Phone = {
  dial: ({ publicKey, relays }, protocol) => dialed(() => lines.dial(relays, publicKey, protocol)),
  renewed: (renew) => {
    lines.renewals.add(renew)

    return () => lines.renewals.delete(renew)
  },
  networkBack: (listener) => {
    const heard = VibestIroh.addListener("networkBack", listener)

    return () => heard.remove()
  },
}

export const onNetworkLost = (listener: () => void): (() => void) => {
  const heard = VibestIroh.addListener("networkLost", () => {
    lines.lost()
    listener()
  })

  return () => heard.remove()
}
