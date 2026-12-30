import type { DevicesDriver } from "./driver.ts"
import { ACCOUNT_SERVICE_URL } from "./protocol.ts"

export type { DevicesDriver } from "./driver.ts"

const unsupported = async (): Promise<never> => {
  throw new Error("Your devices is only available on iPhone and iPad.")
}

export const defaultDeviceName = (): string => "Web"

export const devicesDriver: DevicesDriver = {
  serviceUrl: ACCOUNT_SERVICE_URL,
  deviceName: defaultDeviceName,
  now: () => Date.now(),
  fetch: (input, init) => fetch(input, init),
  readIdentity: unsupported,
  phoneId: unsupported,
  signRequest: unsupported,
  randomHex: unsupported,
  pairCommit: unsupported,
  pairCode: unsupported,
  sealBaseLetter: unsupported,
  sealAuthLetter: unsupported,
  letterMode: unsupported,
  openBaseLetter: unsupported,
  openAuthLetter: unsupported,
  sealRing: unsupported,
  signInWithApple: async () => null,
}
