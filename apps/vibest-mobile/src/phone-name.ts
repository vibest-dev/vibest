import Constants from "expo-constants"
import { Platform } from "react-native"

export const phoneName = (): string =>
  (Constants.deviceName ?? (Platform.OS === "ios" ? "iPhone" : "Android phone")).slice(0, 80)
