import { useLive } from "@vibest/app-api/context"
import { helpersAtWork, helpersOf, isMain, type OpenTodo } from "@vibest/app-api/progress"
import { count } from "@vibest/app-api/rows"
import type { VibestSession } from "@vibest/state/vibest-model"
import type { ReactNode } from "react"
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native"

import { Icon, type IconName, ICONS } from "../icon.tsx"
import { IOS } from "../platform.ts"
import { radius, space, useTheme } from "../theme.ts"
import { tap, Txt } from "../ui.tsx"

const PILL_PADDING_X = 14

const PILL_ICON = 14

const PILL_GAP = 6

const TODO_NAME_MAX = 180

const HIT_SLOP = { top: 6, bottom: 6 } as const

function Pill({
  icon,
  label,
  hint,
  expanded,
  onPress,
  testID,
  children,
}: {
  icon: IconName
  label: string
  hint?: string
  expanded?: boolean
  onPress: () => void
  testID?: string
  children: ReactNode
}) {
  const theme = useTheme()

  return (
    <Pressable
      accessibilityHint={hint}
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      android_ripple={{ color: theme.pressed }}
      hitSlop={HIT_SLOP}
      onPress={() => {
        tap()
        onPress()
      }}
      style={({ pressed }) => [
        styles.pill,
        {
          backgroundColor: theme.raised,
          borderColor: theme.separator,
          opacity: pressed && IOS ? 0.7 : 1,
        },
      ]}
      testID={testID}
    >
      <Icon color={theme.foreground} name={icon} size={PILL_ICON} />
      {children}
    </Pressable>
  )
}

export function Progress({
  agent,
  todo,
  showProgress,
  waitingCount,
  waitingOpen,
  onDetails,
  onToggleWaiting,
  onAnchorY,
  popover,
}: {
  agent: VibestSession
  todo: OpenTodo | null
  showProgress: boolean
  waitingCount: number
  waitingOpen: boolean
  onDetails: () => void
  onToggleWaiting: () => void
  onAnchorY?: (y: number) => void
  popover?: ReactNode
}) {
  const theme = useTheme()
  const sessions = useLive((state) => state.sessions)
  const main = showProgress && isMain(sessions, agent)
  const helpers = main ? helpersAtWork(helpersOf(sessions, agent)) : null
  const activeTodo = main ? todo : null
  const hasWaiting = waitingCount > 0

  if (helpers === null && activeTodo === null && !hasWaiting) return null

  const agentsBase = helpers === null ? "" : [helpers.all, helpers.working].filter(Boolean).join(" · ")
  const agentsFull = helpers === null ? "" : [agentsBase, helpers.needs].filter(Boolean).join(" · ")
  const dotPlace = activeTodo === null ? "" : ` · ${activeTodo.done}`
  const shownTodoWords = activeTodo === null ? "" : activeTodo.words.replace(/\s+/g, " ").trim()
  const todoFull = activeTodo === null ? "" : `${activeTodo.words}${dotPlace}`
  const waitingFull = hasWaiting ? `${count(waitingCount, "message")} waiting` : ""

  return (
    <View
      onLayout={onAnchorY === undefined ? undefined : ({ nativeEvent }) => onAnchorY(nativeEvent.layout.y)}
      style={styles.anchor}
    >
      {popover}
      <ScrollView
        contentContainerStyle={styles.row}
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        style={styles.bleed}
        testID="progress"
      >
        {helpers === null ? null : (
          <Pill
            hint="Opens the details of this agent"
            icon={ICONS.layers}
            label={agentsFull}
            onPress={onDetails}
            testID="progress-agents"
          >
            <Txt color={theme.foreground} numberOfLines={1} style={styles.label}>
              {agentsBase}
              {helpers.needs === null ? null : (
                <Text>
                  {" · "}
                  <Text style={{ color: theme.tones["needs-you"].text }}>{helpers.needs}</Text>
                </Text>
              )}
            </Txt>
          </Pill>
        )}
        {activeTodo === null ? null : (
          <Pill
            hint="Opens the details of this agent"
            icon={ICONS.todos}
            label={todoFull}
            onPress={onDetails}
            testID="progress-todo"
          >
            <View style={styles.todo}>
              <Txt color={theme.foreground} numberOfLines={1} style={[styles.label, styles.todoName]}>
                {shownTodoWords}
              </Txt>
              <Txt color={theme.foreground} numberOfLines={1} style={styles.label}>
                {dotPlace}
              </Txt>
            </View>
          </Pill>
        )}
        {hasWaiting ? (
          <Pill
            expanded={waitingOpen}
            icon={ICONS.chats}
            label={waitingFull}
            onPress={onToggleWaiting}
            testID="progress-waiting"
          >
            <Txt color={theme.foreground} numberOfLines={1} style={styles.label}>
              {waitingFull}
            </Txt>
          </Pill>
        ) : null}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  anchor: { position: "relative" },
  bleed: { marginHorizontal: -space.md, flexGrow: 0 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: 1,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: PILL_GAP,
    minHeight: 32,
    paddingHorizontal: PILL_PADDING_X,
    paddingVertical: 5,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    boxShadow: "0 1px 2px rgba(0,0,0,0.06)",
  },
  label: { fontSize: 14, lineHeight: 20, fontWeight: "500" },
  todo: { flexDirection: "row", alignItems: "center" },
  todoName: { maxWidth: TODO_NAME_MAX },
})
