import * as Haptics from "expo-haptics"
import { Platform } from "react-native"

const WEB = Platform.OS === "web"

export const tap = () => {
  if (!WEB) void Haptics.selectionAsync()
}

export const press = () => {
  if (!WEB) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
}

export const success = () => {
  if (!WEB) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
}

export const warn = () => {
  if (!WEB) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
}
