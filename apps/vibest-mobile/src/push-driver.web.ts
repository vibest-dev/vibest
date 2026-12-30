import type { PushDriver } from "./push-driver.ts"

export type { PermissionState, PresentedPush, PushData, PushDriver, PushResponse } from "./push-driver.ts"

const nothing = () => undefined

export const pushDriver: PushDriver = {
  getPermission: async () => "undetermined",
  requestPermission: async () => "denied",
  getToken: async () => null,
  unregister: async () => undefined,
  getPublicKey: async () => null,
  onTokenChange: () => nothing,
  getLastResponse: () => null,
  clearLastResponse: nothing,
  onResponse: () => nothing,
  getPresented: async () => [],
  dismiss: async () => undefined,
  openSettings: async () => undefined,
  suppressForeground: nothing,
}
