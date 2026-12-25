import { Platform } from "react-native"

export const IOS = Platform.OS === "ios"

export const GLASS = IOS && Number.parseInt(String(Platform.Version), 10) >= 26
