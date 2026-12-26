import { dialed } from "@vibest/app-api/line"
import type { Phone } from "@vibest/app-api/pairing"
import { Result } from "effect"
import { Base64 } from "effect/encoding"
import * as SecureStore from "expo-secure-store"
import { AppState } from "react-native"

import { type Line, VibestIroh } from "../modules/vibest-iroh/index.ts"
import { mark } from "./trial-marks.ts"

const KEY = "vibest.key"
const NEAR = "vibest.near."
const LONG_AWAY_MS = 5000
const SETTLED_MS = 5000

const options: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }

const readKey = async (): Promise<Uint8Array> => {
  const saved = await SecureStore.getItemAsync(KEY)

  if (saved !== null) return Result.getOrThrow(Base64.decode(saved))
  const key = VibestIroh.newKey()
  await SecureStore.setItemAsync(KEY, Base64.encode(key), options)

  return key
}

const pathOf = (line: Line) => {
  const path = line.paths().find((each) => each.selected)

  return path === undefined ? "none" : `${path.relay ? "relay" : "direct"} ${Math.round(path.rttMs)} ms`
}

class Lines {
  readonly renewals = new Set<() => void>()
  key: Promise<Uint8Array> | undefined
  shut: Promise<unknown> = Promise.resolve()
  leftAt: number | undefined

  async dial(relays: readonly string[], publicKey: string, protocol: string) {
    const [home = "", ...own] = relays
    this.key ??= readKey()
    const key = await this.key
    await this.shut

    const near = await SecureStore.getItemAsync(`${NEAR}${publicKey}`)

    mark("dial", protocol)

    const line = await VibestIroh.dial(key, own, publicKey, home, near === null ? [] : [near], protocol).catch(
      (error: Error) => {
        mark("undialled", error.message)
        throw error
      },
    )

    mark("dialled", pathOf(line))
    setTimeout(() => {
      const direct = line.paths().find((path) => path.selected && !path.relay)

      if (direct !== undefined && direct.address !== near)
        void SecureStore.setItemAsync(`${NEAR}${publicKey}`, direct.address, options)
      mark("path", pathOf(line))
    }, SETTLED_MS)

    return line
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
}
