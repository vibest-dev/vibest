import { useLive } from "@vibest/app-api/context"
import { helpersAtWork, helpersOf, isMain, type OpenTodo } from "@vibest/app-api/progress"
import { count } from "@vibest/app-api/rows"
import type { VibestSession } from "@vibest/state/vibest-model"
import { type ReactNode, useState } from "react"
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native"

import { Icon, type IconName, ICONS } from "../icon.tsx"
import { IOS } from "../platform.ts"
import { radius, space, useTheme } from "../theme.ts"
import { tap, Txt } from "../ui.tsx"

const PILL_PADDING_X = 14

const PILL_ICON = 14

const PILL_GAP = 6

const PILL_BORDER = StyleSheet.hairlineWidth * 2

const HIT_SLOP = { top: 6, bottom: 6 } as const

export const MIN_TODO_NAME = 16

export interface PillPresence {
  readonly agents: boolean
  readonly todo: boolean
  readonly messages: boolean
}

export interface PillMeasure {
  readonly row: number
  readonly agentsFull?: number
  readonly agentsShort?: number
  readonly todoPill?: number
  readonly todoName?: number
  readonly todoBare?: number
  readonly messagesFull?: number
  readonly messagesShort?: number
}

export interface MeasuredSlot {
  readonly key: string
  readonly width: number
}

export interface PillCache {
  readonly row: number
  readonly agentsFull?: MeasuredSlot
  readonly agentsShort?: MeasuredSlot
  readonly todoBare?: MeasuredSlot
  readonly todoPill?: MeasuredSlot
  readonly todoName?: MeasuredSlot
  readonly messagesFull?: MeasuredSlot
  readonly messagesShort?: MeasuredSlot
}

export interface PillKeys {
  readonly agentsFull: string
  readonly agentsShort: string
  readonly todoBare: string
  readonly todoFlex: string
  readonly messagesFull: string
  readonly messagesShort: string
}

export interface PillFit {
  readonly agentsShort: boolean
  readonly todoBare: boolean
  readonly messagesShort: boolean
  readonly tight: boolean
}

const readSlot = (slot: MeasuredSlot | undefined, key: string) => (slot?.key === key ? slot.width : undefined)

export const widthsFromCache = (cache: PillCache, keys: PillKeys): PillMeasure => ({
  row: cache.row,
  agentsFull: readSlot(cache.agentsFull, keys.agentsFull),
  agentsShort: readSlot(cache.agentsShort, keys.agentsShort),
  todoBare: readSlot(cache.todoBare, keys.todoBare),
  todoPill: readSlot(cache.todoPill, keys.todoFlex),
  todoName: readSlot(cache.todoName, keys.todoFlex),
  messagesFull: readSlot(cache.messagesFull, keys.messagesFull),
  messagesShort: readSlot(cache.messagesShort, keys.messagesShort),
})

export function fitPills(has: PillPresence, m: PillMeasure): PillFit {
  if (m.row <= 0) return { agentsShort: false, todoBare: false, messagesShort: false, tight: false }

  const present = Number(has.agents) + Number(has.todo) + Number(has.messages)
  const budget = Math.max(0, m.row - Math.max(0, present - 1) * space.sm)
  const aFull = has.agents ? (m.agentsFull ?? 0) : 0
  const aShort = has.agents ? (m.agentsShort ?? 0) : 0
  const tBare = has.todo ? (m.todoBare ?? 0) : 0
  const mFull = has.messages ? (m.messagesFull ?? 0) : 0
  const mShort = has.messages ? (m.messagesShort ?? 0) : 0

  const namedTodoFits =
    !has.todo ||
    ((m.todoName === undefined || m.todoName >= MIN_TODO_NAME) &&
      (m.todoPill === undefined || aFull + m.todoPill + mFull <= budget + 0.5))

  if (aFull + mFull <= budget + 0.5 && namedTodoFits)
    return { agentsShort: false, todoBare: false, messagesShort: false, tight: false }

  if (has.todo && aFull + tBare + mFull <= budget + 0.5)
    return { agentsShort: false, todoBare: true, messagesShort: false, tight: false }

  if (has.agents && aShort + tBare + mFull <= budget + 0.5)
    return { agentsShort: true, todoBare: has.todo, messagesShort: false, tight: false }

  const allShortMeasured =
    (!has.agents || m.agentsShort !== undefined) &&
    (!has.todo || m.todoBare !== undefined) &&
    (!has.messages || m.messagesShort !== undefined)

  return {
    agentsShort: has.agents,
    todoBare: has.todo,
    messagesShort: has.messages,
    tight: allShortMeasured && aShort + tBare + mShort > budget + 0.5,
  }
}

function Pill({
  icon,
  label,
  hint,
  expanded,
  measureKey,
  onPress,
  onWidth,
  shrink = false,
  tight = false,
  testID,
  children,
}: {
  icon: IconName
  label: string
  hint?: string
  expanded?: boolean
  measureKey: string
  onPress: () => void
  onWidth?: (width: number) => void
  shrink?: boolean
  tight?: boolean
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
      <View
        key={measureKey}
        onLayout={
          onWidth === undefined
            ? undefined
            : ({ nativeEvent }) => {
                if (nativeEvent.layout.width > 0) onWidth(nativeEvent.layout.width + PILL_BORDER)
              }
        }
        style={[styles.pillInner, tight ? styles.pillTight : null]}
      >
        <View style={styles.keep}>
          <Icon color={theme.foreground} name={icon} size={PILL_ICON} />
        </View>
        {children}
      </View>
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
  const { fontScale } = useWindowDimensions()
  const sessions = useLive((state) => state.sessions)
  const [cache, setCache] = useState<PillCache>({ row: 0 })
  const main = showProgress && isMain(sessions, agent)
  const helpers = main ? helpersAtWork(helpersOf(sessions, agent)) : null
  const activeTodo = main ? todo : null
  const hasWaiting = waitingCount > 0

  if (helpers === null && activeTodo === null && !hasWaiting) return null

  const agentsBase = helpers === null ? "" : [helpers.all, helpers.working].filter(Boolean).join(" · ")
  const agentsFull = helpers === null ? "" : [agentsBase, helpers.needs].filter(Boolean).join(" · ")
  const agentsShort = helpers === null ? "" : String(helpers.total)

  const dotPlace = activeTodo === null ? "" : ` · ${activeTodo.done}`
  const shownTodoWords = activeTodo === null ? "" : activeTodo.words.replace(/\s+/g, " ").trim()
  const todoFull = activeTodo === null ? "" : `${activeTodo.words}${dotPlace}`

  const waitingFull = hasWaiting ? `${count(waitingCount, "message")} waiting` : ""
  const waitingShort = hasWaiting ? String(waitingCount) : ""

  const keys: PillKeys = {
    agentsFull: `${fontScale}|${agentsFull}`,
    agentsShort: `${fontScale}|${agentsShort}`,
    todoBare: `${fontScale}|${activeTodo?.done ?? ""}`,
    todoFlex: `${cache.row}|${fontScale}|${agentsFull}|${todoFull}|${waitingFull}`,
    messagesFull: `${fontScale}|${waitingFull}`,
    messagesShort: `${fontScale}|${waitingShort}`,
  }

  const presence: PillPresence = { agents: helpers !== null, todo: activeTodo !== null, messages: hasWaiting }
  const fitted = fitPills(presence, widthsFromCache(cache, keys))

  const recordSlot = (slot: Exclude<keyof PillCache, "row">, key: string, width: number) => {
    setCache((current) => {
      const prior = current[slot]

      if (prior !== undefined && prior.key === key && Math.abs(prior.width - width) < 0.5) return current

      return { ...current, [slot]: { key, width } }
    })
  }

  const onRowWidth = (nextRow: number) => {
    if (nextRow <= 0) return
    setCache((current) => (Math.abs(current.row - nextRow) < 0.5 ? current : { ...current, row: nextRow }))
  }

  return (
    <View
      onLayout={onAnchorY === undefined ? undefined : ({ nativeEvent }) => onAnchorY(nativeEvent.layout.y)}
      style={styles.anchor}
    >
      {popover}
      <View
        onLayout={({ nativeEvent }) => onRowWidth(nativeEvent.layout.width)}
        style={[styles.row, fitted.tight ? styles.rowTight : null]}
        testID="progress"
      >
        {helpers === null ? null : (
          <Pill
            hint="Opens the details of this agent"
            icon={ICONS.layers}
            label={agentsFull}
            measureKey={fitted.agentsShort ? keys.agentsShort : keys.agentsFull}
            onPress={onDetails}
            onWidth={
              fitted.tight
                ? undefined
                : (w) =>
                    recordSlot(
                      fitted.agentsShort ? "agentsShort" : "agentsFull",
                      fitted.agentsShort ? keys.agentsShort : keys.agentsFull,
                      w,
                    )
            }
            testID="progress-agents"
            tight={fitted.tight}
          >
            {fitted.agentsShort ? (
              <Txt
                color={helpers.needs === null ? theme.foreground : theme.tones["needs-you"].text}
                numberOfLines={1}
                style={[styles.label, styles.keep]}
              >
                {agentsShort}
              </Txt>
            ) : (
              <Txt color={theme.foreground} numberOfLines={1} style={[styles.label, styles.keep]}>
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
            measureKey={fitted.todoBare ? keys.todoBare : keys.todoFlex}
            onPress={onDetails}
            onWidth={
              fitted.tight
                ? undefined
                : (w) =>
                    recordSlot(
                      fitted.todoBare ? "todoBare" : "todoPill",
                      fitted.todoBare ? keys.todoBare : keys.todoFlex,
                      w,
                    )
            }
            shrink={!fitted.todoBare}
            testID="progress-todo"
            tight={fitted.tight}
          >
            {fitted.todoBare ? (
              <Txt color={theme.foreground} numberOfLines={1} style={[styles.label, styles.keep]}>
                {activeTodo.done}
              </Txt>
            ) : (
              <View style={styles.todo}>
                <Txt
                  color={theme.foreground}
                  numberOfLines={1}
                  onLayout={({ nativeEvent }) => {
                    if (!fitted.tight) recordSlot("todoName", keys.todoFlex, nativeEvent.layout.width)
                  }}
                  style={[styles.label, styles.current]}
                >
                  {shownTodoWords}
                </Txt>
                <Txt color={theme.foreground} numberOfLines={1} style={[styles.label, styles.keep]}>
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
            measureKey={fitted.messagesShort ? keys.messagesShort : keys.messagesFull}
            onPress={onToggleWaiting}
            onWidth={
              fitted.tight
                ? undefined
                : (w) =>
                    recordSlot(
                      fitted.messagesShort ? "messagesShort" : "messagesFull",
                      fitted.messagesShort ? keys.messagesShort : keys.messagesFull,
                      w,
                    )
            }
            testID="progress-waiting"
            tight={fitted.tight}
          >
            <Txt color={theme.foreground} numberOfLines={1} style={[styles.label, styles.keep]}>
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
  rowTight: { gap: space.xs },
  pill: {
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    boxShadow: "0 1px 2px rgba(0,0,0,0.06)",
    flexShrink: 0,
  },
  pillInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: PILL_GAP,
    minHeight: 32,
    minWidth: 0,
    maxWidth: "100%",
    paddingHorizontal: PILL_PADDING_X,
    paddingVertical: 5,
  },
  pillTight: { paddingHorizontal: space.sm },
  shrink: { flexShrink: 1, minWidth: 0 },
  keep: { flexShrink: 0 },
  label: { fontSize: 14, lineHeight: 20, fontWeight: "500" },
  todo: { flexDirection: "row", alignItems: "center", flexShrink: 1, minWidth: 0 },
  current: { flexShrink: 1, minWidth: 0 },
})
