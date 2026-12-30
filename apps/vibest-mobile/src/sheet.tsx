import BottomSheet, { BottomSheetScrollView, BottomSheetView } from "@expo/ui/community/bottom-sheet"
import { type ReactNode, useEffect, useState } from "react"
import { Keyboard, StyleSheet, View } from "react-native"
import { KeyboardController, KeyboardEvents } from "react-native-keyboard-controller"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { ICONS } from "./icon.tsx"
import { IOS } from "./platform.ts"
import { space, useTheme } from "./theme.ts"
import { IconButton, Txt, useLargeText } from "./ui.tsx"

const FULL = ["92%"]

const HALF_THEN_FULL = ["55%", ...FULL]

const KEYBOARD_HIDE_MS = 300

const keyboardShown = () => Keyboard.isVisible() || KeyboardController.isVisible()

const TO_THE_BOTTOM = IOS ? [{ $type: "ignoreSafeArea", regions: "container", edges: "bottom" }] : undefined

export function Sheet({
  open,
  onClose,
  title,
  tall = false,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  tall?: boolean | "whole"
  children: ReactNode
}) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const whole = useLargeText() || tall === "whole"
  const stops = tall === true ? HALF_THEN_FULL : undefined
  const snapPoints = whole ? FULL : stops
  const scrolls = snapPoints !== undefined
  const content = [styles.content, { paddingBottom: insets.bottom + space.xl }]
  const [mounted, setMounted] = useState(open && !keyboardShown())

  if (open && !mounted && !keyboardShown()) setMounted(true)

  useEffect(() => {
    if (!open) return
    Keyboard.dismiss()

    if (mounted) return

    const show = () => setMounted(true)
    const fromNative = Keyboard.addListener("keyboardDidHide", show)
    const fromController = KeyboardEvents.addListener("keyboardDidHide", show)
    const timer = setTimeout(show, KEYBOARD_HIDE_MS)

    void KeyboardController.dismiss()

    return () => {
      fromNative.remove()
      fromController.remove()
      clearTimeout(timer)
    }
  }, [mounted, open])

  if (!mounted) return null

  const closed = () => {
    setMounted(false)
    onClose()
  }

  const head = (
    <View style={styles.head}>
      <Txt accessibilityRole="header" kind="title" style={styles.title}>
        {title}
      </Txt>
      <IconButton label="Close" name={ICONS.close} onPress={onClose} />
    </View>
  )

  return (
    <BottomSheet
      backgroundStyle={{ backgroundColor: IOS ? theme.background : theme.card }}
      enablePanDownToClose
      index={open ? 0 : -1}
      modifiers={scrolls ? TO_THE_BOTTOM : undefined}
      onClose={closed}
      snapPoints={snapPoints}
    >
      {scrolls ? (
        <View style={styles.tall}>
          <View style={styles.tallHead}>{head}</View>
          <BottomSheetScrollView
            contentContainerStyle={content}
            keyboardShouldPersistTaps="handled"
            scrollsChildToFocus={false}
          >
            {children}
          </BottomSheetScrollView>
        </View>
      ) : (
        <BottomSheetView style={content}>
          {head}
          {children}
        </BottomSheetView>
      )}
    </BottomSheet>
  )
}

const styles = StyleSheet.create({
  tall: { flex: 1 },
  head: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: space.lg,
    paddingRight: space.xs,
    paddingTop: IOS ? space.md : 0,
  },
  tallHead: { paddingHorizontal: space.lg },
  title: { flex: 1 },
  content: { paddingHorizontal: space.lg, gap: space.lg },
})
