export const DEFAULT_ACTION_IDENTIFIER = "expo.modules.notifications.actions.DEFAULT"

export const IosAuthorizationStatus = {
  NOT_DETERMINED: 0,
  DENIED: 1,
  AUTHORIZED: 2,
  PROVISIONAL: 3,
  EPHEMERAL: 4,
} as const

export const getPermissionsAsync = async () => ({
  status: "undetermined",
  granted: false,
  canAskAgain: true,
  expires: "never",
})

export const requestPermissionsAsync = async () => ({
  status: "denied",
  granted: false,
  canAskAgain: false,
  expires: "never",
})

export const getDevicePushTokenAsync = async () => ({ type: "ios", data: "" })

export const unregisterForNotificationsAsync = async () => undefined

export const addPushTokenListener = () => ({ remove: () => undefined })

export const getLastNotificationResponse = () => null

export const clearLastNotificationResponse = () => undefined

export const addNotificationResponseReceivedListener = () => ({ remove: () => undefined })

export const getPresentedNotificationsAsync = async () => []

export const dismissNotificationAsync = async () => undefined

export const setNotificationHandler = () => undefined
