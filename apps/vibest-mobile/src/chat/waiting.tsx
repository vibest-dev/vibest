import { type Waiting as WaitingItem, waitingText, waitsFrom } from "@vibest/app-api/messages"
import { useState } from "react"
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native"

import { Icon } from "../icon.tsx"
import { radius, space, useTheme } from "../theme.ts"
import { Button, Txt } from "../ui.tsx"
import { LARGE_TYPE } from "./card.tsx"
import { Surface } from "./surface.tsx"

const PART = 0.3

const IN_SIGHT = 5

const FIVE_ROWS = IN_SIGHT * 63

const POPOVER_MAX_WIDTH = 480

const UNDELIVERED = "Edit the message that was not delivered"

export function popoverRoom({
  page,
  top,
  keyboard,
  dock,
  pillY,
}: {
  readonly page: number | undefined
  readonly top: number
  readonly keyboard: number
  readonly dock: number | undefined
  readonly pillY: number
}): number | undefined {
  if (page === undefined || page <= 0 || dock === undefined || dock <= 0) return undefined

  return Math.max(0, page - top - keyboard - dock + pillY - space.sm)
}

export function popoverBottom({
  keyboard,
  dock,
  pillY,
}: {
  readonly keyboard: number
  readonly dock: number | undefined
  readonly pillY: number
}): number {
  return dock === undefined || dock <= 0 ? 0 : Math.max(0, keyboard + dock - pillY)
}

export interface WaitingActions {
  readonly disabled: boolean
  readonly onEdit: (inboxId: number) => void
  readonly onNow: (inboxId: number) => void
}

function WaitingMessage({ message, disabled, onEdit, onNow }: WaitingActions & { message: WaitingItem }) {
  const theme = useTheme()
  const large = useWindowDimensions().fontScale > LARGE_TYPE
  const { id, text, files, delivery, failed } = message
  const from = waitsFrom(message)
  const canEdit = id > 0 && from === null
  const canSendNow = id > 0 && delivery === "queue" && failed === undefined

  return (
    <View style={[styles.message, large ? null : styles.across]}>
      <View style={large ? null : styles.words}>
        {from === null ? null : (
          <Txt kind="small" numberOfLines={1}>
            {from}
          </Txt>
        )}
        <Txt numberOfLines={from === null ? 2 : undefined}>
          {[waitingText(message), text === "" ? "" : files.join(", ")].filter(Boolean).join(" · ")}
        </Txt>
        {failed === undefined ? null : (
          <View style={styles.failed}>
            <Icon color={theme.destructive} name="warning" size={13} />
            <Txt color={theme.destructive} kind="small" style={styles.words}>
              {`Not delivered: ${failed}`}
            </Txt>
          </View>
        )}
      </View>
      {canEdit || canSendNow ? (
        <View style={styles.actions}>
          {canEdit ? (
            <Button
              disabled={disabled}
              kind="plain"
              label={failed === undefined ? "Edit the waiting message" : UNDELIVERED}
              onPress={() => onEdit(id)}
              small
            >
              Edit
            </Button>
          ) : null}
          {canSendNow ? (
            <Button
              disabled={disabled}
              kind="secondary"
              label="Send the waiting message now"
              onPress={() => onNow(id)}
              small
            >
              Send now
            </Button>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

function Rows({
  messages,
  tallest,
  onRowHeight,
  ...actions
}: WaitingActions & {
  messages: readonly WaitingItem[]
  tallest: number
  onRowHeight?: (id: number, height: number) => void
}) {
  const theme = useTheme()

  return (
    <ScrollView keyboardShouldPersistTaps="handled" persistentScrollbar style={{ maxHeight: tallest }}>
      {messages.map((message, n) => (
        <View
          key={message.id}
          onLayout={
            onRowHeight === undefined || n >= IN_SIGHT
              ? undefined
              : ({ nativeEvent }) => {
                  if (nativeEvent.layout.height > 0) onRowHeight(message.id, nativeEvent.layout.height)
                }
          }
        >
          {n === 0 ? null : <View style={[styles.rule, { backgroundColor: theme.separator }]} />}
          <WaitingMessage message={message} {...actions} />
        </View>
      ))}
    </ScrollView>
  )
}

export function WaitingPopover({
  messages,
  maxHeight,
  bottom = 0,
  ...actions
}: WaitingActions & {
  messages: readonly WaitingItem[]
  maxHeight: number | undefined
  bottom?: number
}) {
  const theme = useTheme()
  const { fontScale } = useWindowDimensions()
  const [heights, setHeights] = useState<Readonly<Record<number, number>>>({})

  if (messages.length === 0 || (maxHeight !== undefined && maxHeight <= 0)) return null

  const first = messages.slice(0, IN_SIGHT)
  const measured = first.map((each) => heights[each.id])
  const allMeasured = measured.every((each): each is number => each !== undefined)
  const wanted = allMeasured ? Math.ceil(measured.reduce((sum, each) => sum + each, 0)) : FIVE_ROWS * fontScale
  const tallest = maxHeight === undefined ? wanted : Math.min(maxHeight, wanted)

  const recordHeight = (id: number, rowHeight: number) => {
    setHeights((current) => (current[id] === rowHeight ? current : { ...current, [id]: rowHeight }))
  }

  return (
    <View
      accessibilityLabel="Waiting messages"
      style={[
        styles.popover,
        { bottom },
        maxHeight === undefined ? null : { maxHeight },
        {
          backgroundColor: theme.raised,
          borderColor: theme.separator,
        },
      ]}
      testID="waiting-popover"
    >
      <Rows messages={messages} onRowHeight={recordHeight} tallest={tallest} {...actions} />
    </View>
  )
}

export function Waiting({ messages, ...actions }: WaitingActions & { messages: readonly WaitingItem[] }) {
  const { height } = useWindowDimensions()

  if (messages.length === 0) return null

  return (
    <Surface shrinks>
      <Rows messages={messages} tallest={height * PART} {...actions} />
    </Surface>
  )
}

const styles = StyleSheet.create({
  popover: {
    position: "absolute",
    left: space.md,
    right: space.md,
    maxWidth: POPOVER_MAX_WIDTH,
    borderRadius: radius.group,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    boxShadow: "0 6px 20px rgba(0,0,0,0.14)",
  },
  message: { gap: space.sm, paddingLeft: space.lg, paddingRight: space.md, paddingVertical: 10 },
  across: { flexDirection: "row", alignItems: "center" },
  actions: { flexDirection: "row", alignItems: "center", gap: space.xs },
  words: { flex: 1 },
  failed: { flexDirection: "row", alignItems: "center", gap: 5, paddingTop: 2 },
  rule: { height: StyleSheet.hairlineWidth, marginLeft: space.lg },
})
