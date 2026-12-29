import { Image } from "expo-image"
import { Modal, StyleSheet, View } from "react-native"
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler"
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { ICONS } from "../icon.tsx"
import { motion } from "../theme.ts"
import { IconButton } from "../ui.tsx"

const LARGEST = 6

export function PictureViewer({ url, name, onClose }: { url: string; name: string; onClose: () => void }) {
  const insets = useSafeAreaInsets()
  const scale = useSharedValue(1)
  const held = useSharedValue(1)
  const x = useSharedValue(0)
  const y = useSharedValue(0)
  const fromX = useSharedValue(0)
  const fromY = useSharedValue(0)

  const zoom = Gesture.Pinch()
    .onStart(() => {
      held.value = scale.value
    })
    .onUpdate((event) => {
      scale.value = Math.min(LARGEST, Math.max(1, held.value * event.scale))
    })
    .onEnd(() => {
      if (scale.value > 1) return
      x.value = withTiming(0, { duration: motion.enter })
      y.value = withTiming(0, { duration: motion.enter })
    })

  const move = Gesture.Pan()
    .onStart(() => {
      fromX.value = x.value
      fromY.value = y.value
    })
    .onUpdate((event) => {
      if (scale.value === 1) return
      x.value = fromX.value + event.translationX
      y.value = fromY.value + event.translationY
    })

  const twice = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      scale.value = withTiming(scale.value > 1 ? 1 : 2.5, { duration: motion.enter })
      x.value = withTiming(0, { duration: motion.enter })
      y.value = withTiming(0, { duration: motion.enter })
    })

  const placed = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }],
  }))

  return (
    <Modal animationType="fade" onRequestClose={onClose} statusBarTranslucent transparent visible>
      <GestureHandlerRootView style={styles.page}>
        <GestureDetector gesture={Gesture.Race(twice, Gesture.Simultaneous(zoom, move))}>
          <Animated.View style={[styles.picture, placed]}>
            <Image accessibilityLabel={name} contentFit="contain" source={{ uri: url }} style={styles.picture} />
          </Animated.View>
        </GestureDetector>
        <View style={[styles.close, { top: insets.top + 4 }]}>
          <IconButton color="#ffffff" label="Close" name={ICONS.close} onPress={onClose} />
        </View>
      </GestureHandlerRootView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "#000000" },
  picture: { flex: 1 },
  close: { position: "absolute", right: 12, borderRadius: 22, backgroundColor: "rgba(60,60,60,0.7)" },
})
