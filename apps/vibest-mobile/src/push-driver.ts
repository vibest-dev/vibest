import { Option, Schema } from "effect"
import * as Notifications from "expo-notifications"
import { Linking } from "react-native"

import { readPushPublicKey } from "./push-key.ts"

export type PermissionState = "undetermined" | "granted" | "denied"

export const PushData = Schema.Struct({
  environmentId: Schema.optionalKey(Schema.String),
  projectId: Schema.optionalKey(Schema.String),
  attentionId: Schema.optionalKey(Schema.String),
  sessionId: Schema.optionalKey(Schema.String),
})

export type PushData = typeof PushData.Type

export interface PushResponse {
  readonly identifier: string
  readonly data: PushData | null
}

export interface PresentedPush {
  readonly identifier: string
  readonly data: PushData | null
}

export interface PushDriver {
  readonly getPermission: () => Promise<PermissionState>
  readonly requestPermission: () => Promise<PermissionState>
  readonly getToken: () => Promise<string | null>
  readonly unregister: () => Promise<void>
  readonly getPublicKey: () => Promise<string | null>
  readonly onTokenChange: (listener: (token: string) => void) => () => void
  readonly getLastResponse: () => PushResponse | null
  readonly clearLastResponse: () => void
  readonly onResponse: (listener: (response: PushResponse) => void) => () => void
  readonly getPresented: () => Promise<readonly PresentedPush[]>
  readonly dismiss: (identifier: string) => Promise<void>
  readonly openSettings: () => Promise<void>
  readonly suppressForeground: () => void
}

const decodeData = Schema.decodeUnknownOption(PushData)

const isString = Schema.is(Schema.String)

const dataOf = (content: Notifications.NotificationContent): PushData | null =>
  Option.getOrNull(decodeData(content.data))

const permissionOf = (response: Notifications.NotificationPermissionsStatus): PermissionState => {
  if (response.granted || response.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL) return "granted"

  if (response.status === "denied" || response.ios?.status === Notifications.IosAuthorizationStatus.DENIED)
    return "denied"

  return "undetermined"
}

const responseOf = (response: Notifications.NotificationResponse | null): PushResponse | null => {
  if (response === null || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return null

  return {
    identifier: response.notification.request.identifier,
    data: dataOf(response.notification.request.content),
  }
}

const tokenOf = (token: Notifications.DevicePushToken): string | null =>
  isString(token.data) && token.data.length > 0 ? token.data : null

export const pushDriver: PushDriver = {
  getPermission: async () => permissionOf(await Notifications.getPermissionsAsync()),
  requestPermission: async () =>
    permissionOf(
      await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowSound: true, allowBadge: false },
      }),
    ),
  getToken: async () =>
    Notifications.getDevicePushTokenAsync().then(
      (token) => tokenOf(token),
      () => null,
    ),
  unregister: async () => {
    await Notifications.unregisterForNotificationsAsync().catch(() => undefined)
  },
  getPublicKey: readPushPublicKey,
  onTokenChange: (listener) => {
    const subscription = Notifications.addPushTokenListener((token) => {
      const value = tokenOf(token)

      if (value !== null) listener(value)
    })

    return () => subscription.remove()
  },
  getLastResponse: () => {
    try {
      return responseOf(Notifications.getLastNotificationResponse())
    } catch {
      return null
    }
  },
  clearLastResponse: () => {
    try {
      Notifications.clearLastNotificationResponse()
    } catch {
      return
    }
  },
  onResponse: (listener) => {
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      const mapped = responseOf(response)

      if (mapped !== null) listener(mapped)
    })

    return () => subscription.remove()
  },
  getPresented: async () => {
    const notifications = await Notifications.getPresentedNotificationsAsync()

    return notifications.map((each) => ({
      identifier: each.request.identifier,
      data: dataOf(each.request.content),
    }))
  },
  dismiss: (identifier) => Notifications.dismissNotificationAsync(identifier),
  openSettings: () => Linking.openSettings(),
  suppressForeground: () => {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: false,
        shouldShowList: false,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
    })
  },
}
