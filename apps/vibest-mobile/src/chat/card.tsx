import { count } from "@vibest/app-api/rows"
import { type ReactNode, useState } from "react"
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native"
import { useKeyboardState } from "react-native-keyboard-controller"

import { Icon, type IconName, ICONS } from "../icon.tsx"
import { IOS } from "../platform.ts"
import { space, useTheme } from "../theme.ts"
import { tap, Txt } from "../ui.tsx"
import { Surface } from "./surface.tsx"

const PART = 0.45

const PART_WITH_ANSWERS = 0.5

const PART_OVER_KEYBOARD = 0.2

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
  children,
}: {
  icon: IconName
  title: string
  detail?: string
  open: boolean
  onToggle: () => void
  actions?: ReactNode
  answers?: readonly ReactNode[]
  children: ReactNode
}) {
  const theme = useTheme()
  const { height } = useWindowDimensions()
  const typing = useKeyboardState((state) => state.isVisible)
  const { text } = theme.tones["needs-you"]
  const [ends, setEnds] = useState<ReadonlyMap<number, number>>(new Map())
  const [moved, setMoved] = useState(false)
  const edges = [...ends.values()]
  const part = answers.length === 0 ? PART : PART_WITH_ANSWERS
  const cut = cutOf(edges, height * (typing ? PART_OVER_KEYBOARD : part))
  const below = moved ? 0 : edges.filter((edge) => edge > cut).length

  return (
    <Surface>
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
        <Txt kind="subhead" numberOfLines={open ? 3 : 1} style={styles.title}>
          {title}
        </Txt>
        {detail === undefined ? null : (
          <Txt color={theme.mutedForeground} kind="footnote" style={styles.detail}>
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
            onScrollBeginDrag={() => setMoved(true)}
            persistentScrollbar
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
          </ScrollView>
          {below === 0 ? null : (
            <Txt color={theme.mutedForeground} kind="footnote" style={styles.below}>
              {count(below, "more answer")} below
            </Txt>
          )}
          {actions === undefined || typing ? null : <View style={styles.actions}>{actions}</View>}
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
  actions: { gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.lg },
})
