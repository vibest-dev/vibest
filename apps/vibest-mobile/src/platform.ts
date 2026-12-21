import { Platform } from "react-native"

export const IOS = Platform.OS === "ios"

export const GLASS = IOS && Number.parseInt(String(Platform.Version), 10) >= 26

export const tabStack = {
  headerLargeTitle: true,
  headerTransparent: IOS,
  headerBlurEffect: IOS && !GLASS ? ("systemChromeMaterial" as const) : undefined,
  headerShadowVisible: false,
  headerLargeTitleShadowVisible: false,
}

export const detailStack = {
  headerBackTitle: "Back",
  headerTransparent: IOS,
  headerBlurEffect: IOS && !GLASS ? ("systemChromeMaterial" as const) : undefined,
  headerShadowVisible: false,
}
