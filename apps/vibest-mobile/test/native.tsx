import type { ReactNode } from "react"
import { ScrollView, View } from "react-native"

export const SymbolView = () => null

export const selectionAsync = async () => undefined

export const notificationAsync = async () => undefined

export const impactAsync = async () => undefined

export const NotificationFeedbackType = { Success: "success", Warning: "warning", Error: "error" }

export const ImpactFeedbackStyle = { Light: "light", Medium: "medium" }

export const initialWindowMetrics = null

export const useSafeAreaInsets = () => ({ top: 0, right: 0, bottom: 0, left: 0 })

export const KeyboardAwareScrollView = ScrollView

export const Svg = ({ children }: { children?: ReactNode }) => <View>{children}</View>

export const Path = () => null

export const Rect = () => null

export default Svg
