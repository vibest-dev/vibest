import { LineFailed } from "@vibest/app-api/line"
import type { Phone } from "@vibest/app-api/pairing"
import { Effect } from "effect"

export const phone: Phone = {
  dial: () => Effect.fail(new LineFailed({ message: "The web preview reaches no environment" })),
}

export const onNetworkLost = (): (() => void) => () => undefined

export const readLinkKey = async (): Promise<Uint8Array> => {
  throw new Error("The web preview has no device key")
}
