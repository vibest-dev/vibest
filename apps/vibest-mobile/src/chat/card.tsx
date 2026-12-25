import { count } from "@vibest/app-api/rows"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, useWindowDimensions, View } from "react-native"
import { useKeyboardState } from "react-native-keyboard-controller"

import { Icon, type IconName, ICONS } from "../icon.tsx"
import { IOS } from "../platform.ts"
import { space, useTheme } from "../theme.ts"
import { tap, Txt } from "../ui.tsx"
import { Surface } from "./surface.tsx"

const PART = 0.45

const PART_WITH_ANSWERS = 0.5

const PART_OVER_KEYBOARD = 0.2

export const LARGE_TYPE = 1.4

const PEEK = space.xs

export const cutOf = (edges: readonly number[], limit: number) => {
  const whole = Math.max(0, ...edges.filter((edge) => edge + PEEK <= limit))

  return whole === 0 || whole === Math.max(...edges) ? limit : whole + PEEK
}

export function DockCard({
  icon,
  title,
  detail,
  open,
  onToggle,
  actions,
  answers = [],
  fromEnd = false,
  children,
}: {
  icon: IconName
  title: string
  detail?: string
  open: boolean
  onToggle: () => void
  actions?: ReactNode
  answers?: readonly ReactNode[]
  fromEnd?: boolean
  children: ReactNode
}) {
  const theme = useTheme()
  const { height, fontScale } = useWindowDimensions()
  const typing = useKeyboardState((state) => state.isVisible)
  const { text } = theme.tones["needs-you"]
  const [ends, setEnds] = useState<ReadonlyMap<number, number>>(new Map())
  const [moved, setMoved] = useState(false)
  const [room, setRoom] = useState(Infinity)
  const [length, setLength] = useState(0)
  const scroll = useRef<ScrollViewInstance>(null)
  const edges = [...ends.values()]
  const part = answers.length === 0 ? PART : PART_WITH_ANSWERS
  const cut = cutOf(edges, height * (typing ? PART_OVER_KEYBOARD : part))
  const below = edges.filter((edge) => edge > Math.min(cut, room)).length
  const large = fontScale > LARGE_TYPE

  const hidden =
    below > 0 ? `${count(below, "more answer")} below` : large && !fromEnd && length > room + PEEK ? "More below" : null

  useEffect(() => {
    if (!fromEnd || moved) return
    const drawn = requestAnimationFrame(() => scroll.current?.scrollToEnd({ animated: false }))

    return () => cancelAnimationFrame(drawn)
  }, [fromEnd, length, moved, room])

  const choices =
    actions === undefined || typing ? null : <View style={[styles.actions, large ? null : styles.foot]}>{actions}</View>

  return (
    <Surface shrinks>
      <Pressable
        accessibilityLabel={[title, detail].filter(Boolean).join(", ")}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        android_ripple={{ color: theme.pressed }}
        onPress={() => {
          tap()
          onToggle()
        }}
        style={({ pressed }) => [styles.head, pressed && IOS ? styles.pressed : null]}
      >
        <Icon color={text} name={icon} size={20} />
        <Txt kind="subhead" maxFontSizeMultiplier={2} numberOfLines={open && !typing ? 3 : 1} style={styles.title}>
          {title}
        </Txt>
        {detail === undefined ? null : (
          <Txt color={theme.mutedForeground} kind="footnote" maxFontSizeMultiplier={1.6} style={styles.detail}>
            {detail}
          </Txt>
        )}
        <View style={open ? null : styles.turned}>
          <Icon color={theme.faint} name={ICONS.fold} size={14} />
        </View>
      </Pressable>
      {open ? (
        <>
          <ScrollView
            contentContainerStyle={styles.body}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={(_, high) => setLength(high)}
            onLayout={({ nativeEvent }) => setRoom(nativeEvent.layout.height)}
            onScrollBeginDrag={() => setMoved(true)}
            persistentScrollbar
            ref={scroll}
            style={{ maxHeight: cut }}
          >
            {children}
            {answers.map((answer, n) => (
              <View
                key={n}
                onLayout={({ nativeEvent: { layout } }) =>
                  setEnds((now) => new Map([...now, [n, layout.y + layout.height]]))
                }
                style={styles.answer}
              >
                {answer}
              </View>
            ))}
            {large ? choices : null}
          </ScrollView>
          {moved || hidden === null ? null : (
            <Txt
              color={theme.mutedForeground}
              kind="footnote"
              maxFontSizeMultiplier={2}
              style={[styles.below, large ? styles.last : null]}
            >
              {hidden}
            </Txt>
          )}
          {large ? null : choices}
        </>
      ) : null}
    </Surface>
  )
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 48, paddingHorizontal: space.lg },
  pressed: { opacity: 0.55 },
  title: { flex: 1, fontWeight: "600", paddingVertical: space.sm },
  detail: { fontVariant: ["tabular-nums"] },
  turned: { transform: [{ rotate: "180deg" }] },
  body: { paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.md },
  answer: { marginTop: -space.xs },
  below: { textAlign: "center", paddingTop: space.sm },
  last: { paddingBottom: space.sm },
  actions: { gap: space.sm },
  foot: { paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.lg },
})
