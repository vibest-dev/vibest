import { useLive } from "@vibest/app-api/context"
import { helpersAtWork, helpersOf, isMain, type OpenTodo } from "@vibest/app-api/progress"
import { count } from "@vibest/app-api/rows"
import type { VibestSession } from "@vibest/state/vibest-model"
import { type ReactNode, useState } from "react"
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native"

import { Icon, type IconName, ICONS } from "../icon.tsx"
import { IOS } from "../platform.ts"
import { radius, READABLE_WIDTH, space, useTheme } from "../theme.ts"
import { tap, Txt } from "../ui.tsx"
import { useWide } from "../wide.ts"

const PILL_PADDING_X = 14

const PILL_ICON = 14

const PILL_GAP = 6

const PILL_CHROME = PILL_PADDING_X * 2 + PILL_ICON + PILL_GAP

const CHAR_WIDTH = 7.6

const ELLIPSIS_WIDTH = 12

const HIT_SLOP = { top: 6, bottom: 6 } as const

export type TodoFit = "full" | "cut" | "bare"

export interface PillFit {
  readonly agentsShort: boolean
  readonly todo: TodoFit
  readonly messagesShort: boolean
}

export interface PillWidths {
  readonly full: number
  readonly short: number
}

export interface TodoPillWidths {
  readonly full: number
  readonly minName: number
  readonly bare: number
}

export function fitPills(
  width: number,
  agents: PillWidths | null,
  todo: TodoPillWidths | null,
  messages: PillWidths | null,
): PillFit {
  const present = Number(agents !== null) + Number(todo !== null) + Number(messages !== null)
  const budget = Math.max(0, width - Math.max(0, present - 1) * space.sm)
  const aFull = agents?.full ?? 0
  const aShort = agents?.short ?? 0
  const tFull = todo?.full ?? 0
  const tMinName = todo?.minName ?? 0
  const tBare = todo?.bare ?? 0
  const mFull = messages?.full ?? 0

  if (aFull + tFull + mFull <= budget) return { agentsShort: false, todo: "full", messagesShort: false }

  if (todo !== null && aFull + tBare + mFull <= budget) {
    const room = budget - aFull - mFull

    return { agentsShort: false, todo: room >= tMinName ? "cut" : "bare", messagesShort: false }
  }

  if (agents !== null && aShort + tBare + mFull <= budget)
    return { agentsShort: true, todo: "bare", messagesShort: false }

  return { agentsShort: agents !== null, todo: "bare", messagesShort: messages !== null }
}

const estimate = (words: string, fontScale: number) => Math.ceil(words.length * CHAR_WIDTH * fontScale)

function Pill({
  icon,
  label,
  hint,
  expanded,
  onPress,
  shrink = false,
  testID,
  children,
}: {
  icon: IconName
  label: string
  hint?: string
  expanded?: boolean
  onPress: () => void
  shrink?: boolean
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
        shrink ? styles.shrink : null,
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
  popover,
}: {
  agent: VibestSession
  todo: OpenTodo | null
  showProgress: boolean
  waitingCount: number
  waitingOpen: boolean
  onDetails: () => void
  onToggleWaiting: () => void
  popover?: ReactNode
}) {
  const theme = useTheme()
  const window = useWindowDimensions()
  const wide = useWide()
  const sessions = useLive((state) => state.sessions)
  const [measured, setMeasured] = useState<number>()
  const main = showProgress && isMain(sessions, agent)
  const helpers = main ? helpersAtWork(helpersOf(sessions, agent)) : null
  const activeTodo = main ? todo : null
  const hasWaiting = waitingCount > 0

  if (helpers === null && activeTodo === null && !hasWaiting) return null

  const scale = window.fontScale
  const width = measured ?? Math.min(wide?.page ?? window.width, READABLE_WIDTH) - 2 * space.md
  const agentsBase = helpers === null ? "" : [helpers.all, helpers.working].filter(Boolean).join(" · ")
  const agentsFull = helpers === null ? "" : [agentsBase, helpers.needs].filter(Boolean).join(" · ")
  const agentsShort = helpers === null ? "" : String(helpers.total)

  const agentsWidths: PillWidths | null =
    helpers === null
      ? null
      : { full: PILL_CHROME + estimate(agentsFull, scale), short: PILL_CHROME + estimate(agentsShort, scale) }

  const dotPlace = activeTodo === null ? "" : ` · ${activeTodo.done}`
  const todoFull = activeTodo === null ? "" : `${activeTodo.words}${dotPlace}`

  const todoWidths: TodoPillWidths | null =
    activeTodo === null
      ? null
      : {
          full: PILL_CHROME + estimate(todoFull, scale),
          minName:
            PILL_CHROME +
            Math.min(Math.ceil(ELLIPSIS_WIDTH * scale), estimate(activeTodo.words, scale)) +
            estimate(dotPlace, scale),
          bare: PILL_CHROME + estimate(activeTodo.done, scale),
        }

  const waitingFull = hasWaiting ? `${count(waitingCount, "message")} waiting` : ""
  const waitingShort = hasWaiting ? String(waitingCount) : ""

  const waitingWidths: PillWidths | null = hasWaiting
    ? { full: PILL_CHROME + estimate(waitingFull, scale), short: PILL_CHROME + estimate(waitingShort, scale) }
    : null

  const fitted = fitPills(width, agentsWidths, todoWidths, waitingWidths)

  return (
    <View style={styles.anchor}>
      {popover}
      <View
        onLayout={({ nativeEvent }) => {
          if (nativeEvent.layout.width > 0) setMeasured(nativeEvent.layout.width)
        }}
        style={styles.row}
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
            {fitted.agentsShort ? (
              <Txt
                color={helpers.needs === null ? theme.foreground : theme.tones["needs-you"].text}
                numberOfLines={1}
                style={styles.label}
              >
                {agentsShort}
              </Txt>
            ) : (
              <Txt color={theme.foreground} numberOfLines={1} style={styles.label}>
                {agentsBase}
                {helpers.needs === null ? null : (
                  <Text>
                    {" · "}
                    <Text style={{ color: theme.tones["needs-you"].text }}>{helpers.needs}</Text>
                  </Text>
                )}
              </Txt>
            )}
          </Pill>
        )}
        {activeTodo === null ? null : (
          <Pill
            hint="Opens the details of this agent"
            icon={ICONS.todos}
            label={todoFull}
            onPress={onDetails}
            shrink={fitted.todo === "cut"}
            testID="progress-todo"
          >
            {fitted.todo === "bare" ? (
              <Txt color={theme.foreground} numberOfLines={1} style={styles.label}>
                {activeTodo.done}
              </Txt>
            ) : (
              <View style={styles.todo}>
                <Txt color={theme.foreground} numberOfLines={1} style={[styles.label, styles.current]}>
                  {activeTodo.words}
                </Txt>
                <Txt color={theme.foreground} numberOfLines={1} style={styles.label}>
                  {dotPlace}
                </Txt>
              </View>
            )}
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
              {fitted.messagesShort ? waitingShort : waitingFull}
            </Txt>
          </Pill>
        ) : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  anchor: { position: "relative" },
  row: {
    flexDirection: "row",
    flexWrap: "nowrap",
    alignItems: "center",
    gap: space.sm,
    overflow: "hidden",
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
    flexShrink: 0,
  },
  shrink: { flexShrink: 1, minWidth: 0 },
  label: { fontSize: 14, lineHeight: 20, fontWeight: "500" },
  todo: { flexDirection: "row", alignItems: "center", flexShrink: 1, minWidth: 0 },
  current: { flexShrink: 1, minWidth: 0 },
})
