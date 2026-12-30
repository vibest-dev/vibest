import Constants from "expo-constants"
import { Platform } from "react-native"

import {
  type AppleSignInResult,
  type DeviceIdentity,
  type OpenedAuthLetter,
  VibestPush,
} from "../../modules/vibest-push/index.ts"
import { readLinkKey } from "../iroh"
import { ACCOUNT_SERVICE_URL } from "./protocol.ts"

export interface DevicesDriver {
  readonly serviceUrl: string
  readonly deviceName: () => string
  readonly now: () => number
  readonly fetch: typeof globalThis.fetch
  readonly readIdentity: () => Promise<DeviceIdentity>
  readonly phoneId: (linkKeyHex: string) => Promise<string>
  readonly signRequest: (method: string, path: string, timestamp: number, body: string) => Promise<string>
  readonly randomHex: (byteCount: number) => Promise<string>
  readonly pairCommit: (linkKeyHex: string, sealKeyBase64: string, nonceHex: string) => Promise<string>
  readonly pairCode: (
    newLinkKeyHex: string,
    newSealKeyBase64: string,
    newNonceHex: string,
    existingLinkKeyHex: string,
    existingSealKeyBase64: string,
    existingNonceHex: string,
  ) => Promise<string>
  readonly sealBaseLetter: (json: string, recipientSealKey: string) => Promise<string>
  readonly sealAuthLetter: (json: string, recipientSealKey: string) => Promise<string>
  readonly letterMode: (sealed: string) => Promise<number>
  readonly openBaseLetter: (sealed: string) => Promise<string>
  readonly openAuthLetter: (sealed: string, trustedSealKeys: readonly string[]) => Promise<OpenedAuthLetter | null>
  readonly sealRing: (json: string, recipientSealKey: string) => Promise<string>
  readonly signInWithApple: (nonce: string | null, requestEmail: boolean) => Promise<AppleSignInResult | null>
}

const requirePush = () => {
  if (VibestPush === null) throw new Error("Your devices is only available on iPhone and iPad.")

  return VibestPush
}

export const defaultDeviceName = (): string =>
  (Constants.deviceName ?? (Platform.OS === "ios" ? "iPhone" : "Android phone")).slice(0, 80)

export const devicesDriver: DevicesDriver = {
  serviceUrl: ACCOUNT_SERVICE_URL,
  deviceName: defaultDeviceName,
  now: () => Date.now(),
  fetch: (input, init) => fetch(input, init),
  readIdentity: async () => requirePush().deviceIdentity(await readLinkKey()),
  phoneId: (linkKeyHex) => requirePush().phoneId(linkKeyHex),
  signRequest: async (method, path, timestamp, body) =>
    requirePush().signRequest(await readLinkKey(), method, path, timestamp, body),
  randomHex: (byteCount) => requirePush().randomHex(byteCount),
  pairCommit: (linkKeyHex, sealKeyBase64, nonceHex) => requirePush().pairCommit(linkKeyHex, sealKeyBase64, nonceHex),
  pairCode: (
    newLinkKeyHex,
    newSealKeyBase64,
    newNonceHex,
    existingLinkKeyHex,
    existingSealKeyBase64,
    existingNonceHex,
  ) =>
    requirePush().pairCode(
      newLinkKeyHex,
      newSealKeyBase64,
      newNonceHex,
      existingLinkKeyHex,
      existingSealKeyBase64,
      existingNonceHex,
    ),
  sealBaseLetter: (json, recipientSealKey) => requirePush().sealBaseLetter(json, recipientSealKey),
  sealAuthLetter: (json, recipientSealKey) => requirePush().sealAuthLetter(json, recipientSealKey),
  letterMode: (sealed) => requirePush().letterMode(sealed),
  openBaseLetter: (sealed) => requirePush().openBaseLetter(sealed),
  openAuthLetter: (sealed, trustedSealKeys) => requirePush().openAuthLetter(sealed, trustedSealKeys),
  sealRing: (json, recipientSealKey) => requirePush().sealRing(json, recipientSealKey),
  signInWithApple: (nonce, requestEmail) => requirePush().signInWithApple(nonce, requestEmail),
}
