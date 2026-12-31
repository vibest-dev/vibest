import { VibestPush, type VibestPushNative } from "../../modules/vibest-push/index.ts"
import { readLinkKey } from "../iroh"
import { phoneName } from "../phone-name.ts"
import { ACCOUNT_SERVICE_URL } from "./protocol.ts"

export interface DevicesDriver {
  readonly serviceUrl: string
  readonly deviceName: () => string
  readonly now: () => number
  readonly readLinkKey: () => Promise<Uint8Array>
  readonly native: Omit<VibestPushNative, "publicKey">
}

export const devicesDriver: DevicesDriver | null =
  VibestPush === null
    ? null
    : { serviceUrl: ACCOUNT_SERVICE_URL, deviceName: phoneName, now: () => Date.now(), readLinkKey, native: VibestPush }
