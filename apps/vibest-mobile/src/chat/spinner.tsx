import { ActivityIndicator, type ActivityIndicatorProps } from "react-native"

import { useTheme } from "../theme.ts"

export function Spinner(props: ActivityIndicatorProps) {
  return <ActivityIndicator color={useTheme().mutedForeground} size="small" {...props} />
}
