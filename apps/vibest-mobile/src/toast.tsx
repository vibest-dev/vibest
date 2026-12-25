import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react"
import { AccessibilityInfo, StyleSheet, View } from "react-native"
import Animated, { FadeInDown, FadeOutDown } from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { success, warn } from "./haptics.ts"
import { Icon, ICONS } from "./icon.tsx"
import { motion, radius, READABLE_WIDTH, space, useTheme } from "./theme.ts"
import { Txt } from "./ui.tsx"

export interface ToastMessage {
  readonly text: string
  readonly failed?: boolean
}

type ShowToast = (toast: ToastMessage) => void

const SHOWN_FOR = 3500

const ABOVE_THE_TABS = 72

const ToastContext = createContext<ShowToast>(() => undefined)

export const useToast = (): ShowToast => useContext(ToastContext)

function Shown({ toast }: { toast: ToastMessage }) {
  const theme = useTheme()

  return (
    <Animated.View
      entering={FadeInDown.duration(motion.enter)}
      exiting={FadeOutDown.duration(motion.exit)}
      style={[styles.toast, { backgroundColor: theme.foreground }]}
    >
      <Icon color={theme.background} name={toast.failed ? ICONS.error : ICONS.check} size={18} />
      <Txt accessibilityRole="alert" color={theme.background} kind="subhead" numberOfLines={3} style={styles.text}>
        {toast.text}
      </Txt>
    </Animated.View>
  )
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastMessage | null>(null)
  const insets = useSafeAreaInsets()

  useEffect(() => {
    if (toast === null) return

    const timer = setTimeout(() => setToast(null), SHOWN_FOR)

    return () => clearTimeout(timer)
  }, [toast])

  const show = useCallback<ShowToast>((next) => {
    setToast(next)
    AccessibilityInfo.announceForAccessibility(next.text)

    if (next.failed) warn()
    else success()
  }, [])

  return (
    <ToastContext value={show}>
      {children}
      <View pointerEvents="none" style={[styles.place, { bottom: insets.bottom + ABOVE_THE_TABS }]}>
        {toast === null ? null : <Shown key={toast.text} toast={toast} />}
      </View>
    </ToastContext>
  )
}

const styles = StyleSheet.create({
  place: { position: "absolute", left: space.lg, right: space.lg, alignItems: "center" },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    maxWidth: READABLE_WIDTH,
    borderRadius: radius.bubble,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  text: { flexShrink: 1 },
})
