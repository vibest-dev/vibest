import { GLASS, IOS } from "./platform.ts"
import type { Theme } from "./theme.ts"

const bar = (theme: Theme) => ({
  headerTintColor: theme.foreground,
  headerTransparent: IOS,
  headerBlurEffect: IOS && !GLASS ? ("systemChromeMaterial" as const) : undefined,
  headerShadowVisible: false,
  headerStyle: IOS ? undefined : { backgroundColor: theme.background },
  headerTitleStyle: { color: theme.foreground },
  contentStyle: { backgroundColor: theme.background },
})

export const tabStack = (theme: Theme) => ({
  ...bar(theme),
  headerLargeTitleEnabled: true,
  headerLargeTitleShadowVisible: false,
})

export const chatStack = (theme: Theme) => ({ ...bar(theme), headerBackButtonDisplayMode: "minimal" as const })

export const detailStack = (theme: Theme) => ({
  ...chatStack(theme),
  headerTransparent: false,
  headerBlurEffect: undefined,
  headerStyle: { backgroundColor: theme.background },
})

export const sheetStack = (theme: Theme) => ({
  ...bar(theme),
  presentation: IOS ? ("modal" as const) : ("card" as const),
})
