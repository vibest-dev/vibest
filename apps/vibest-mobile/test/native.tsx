import { createContext, type ReactNode, useContext } from "react"
import { Image as WebImage, type ImageProps, ScrollView, View } from "react-native"

export const SymbolView = () => null

export const selectionAsync = async () => undefined

export const notificationAsync = async () => undefined

export const impactAsync = async () => undefined

export const NotificationFeedbackType = { Success: "success", Warning: "warning", Error: "error" }

export const ImpactFeedbackStyle = { Light: "light", Medium: "medium" }

export const initialWindowMetrics = null

const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 }

export const SafeAreaInsetsContext = createContext(NO_INSETS)

export const useSafeAreaInsets = () => useContext(SafeAreaInsetsContext)

export const frame = { x: 0, y: 0, width: 390, height: 844 }

export const useSafeAreaFrame = () => frame

export const KeyboardAwareScrollView = ScrollView

export const KeyboardStickyView = View

export const KeyboardEvents = { addListener: () => ({ remove: () => undefined }) }

export const useKeyboardState = () => 0

export const useKeyboardHandler = () => undefined

export const KeyboardController = {
  state: () => ({ height: 0 }),
  isVisible: () => false,
  dismiss: async () => undefined,
}

export const GlassView = View

export const copied: string[] = []

export const setStringAsync = async (text: string) => copied.push(text)

export const Image = ({ source, accessibilityLabel }: Pick<ImageProps, "source" | "accessibilityLabel">) => (
  <WebImage accessibilityLabel={accessibilityLabel} source={source} />
)

export const GestureHandlerRootView = View

export const GestureDetector = ({ children }: { children: ReactNode }) => children

const gesture = { onStart: () => gesture, onUpdate: () => gesture, onEnd: () => gesture, numberOfTaps: () => gesture }

export const Gesture = {
  Pinch: () => gesture,
  Pan: () => gesture,
  Tap: () => gesture,
  Race: () => gesture,
  Simultaneous: () => gesture,
}

export const Svg = ({ children }: { children?: ReactNode }) => <View>{children}</View>

export const SvgXml = () => null

export const Path = () => null

export const Rect = () => null

export const Circle = () => null

export default Svg
