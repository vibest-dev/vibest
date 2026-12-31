import { type Waiting as WaitingItem, waitingText, waitsFrom } from "@vibest/app-api/messages"
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native"

import { Icon, ICONS } from "../icon.tsx"
import { radius, space, useTheme } from "../theme.ts"
import { Button, Txt } from "../ui.tsx"
import { LARGE_TYPE } from "./card.tsx"
import { Surface } from "./surface.tsx"

const PART = 0.3

const FIVE_ROWS = 5 * 63

const POPOVER_MAX_WIDTH = 480

const UNDELIVERED = "Edit the message that was not delivered"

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

  return (
    <View style={[styles.message, large ? null : styles.across]}>
      <View style={large ? null : styles.words}>
        {from === null ? null : (
          <Txt kind="small" numberOfLines={1}>
            {from}
          </Txt>
        )}
        <Txt numberOfLines={from === null ? 2 : 1}>
          {[waitingText(message), text === "" ? "" : files.join(", ")].filter(Boolean).join(" · ")}
        </Txt>
        {failed === undefined ? null : (
          <View style={styles.failed}>
            <Icon color={theme.destructive} name={ICONS.error} size={13} />
            <Txt color={theme.destructive} kind="small" style={styles.words}>
              {`Not delivered: ${failed}`}
            </Txt>
          </View>
        )}
      </View>
      {id > 0 && from === null ? (
        <View style={styles.actions}>
          <Button
            disabled={disabled}
            kind="plain"
            label={failed === undefined ? "Edit the waiting message" : UNDELIVERED}
            onPress={() => onEdit(id)}
            small
          >
            Edit
          </Button>
          {delivery === "queue" && failed === undefined ? (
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
  ...actions
}: WaitingActions & { messages: readonly WaitingItem[]; tallest: number }) {
  const theme = useTheme()

  return (
    <ScrollView keyboardShouldPersistTaps="handled" persistentScrollbar style={{ maxHeight: tallest }}>
      {messages.map((message, n) => (
        <View key={message.id}>
          {n === 0 ? null : <View style={[styles.rule, { backgroundColor: theme.separator }]} />}
          <WaitingMessage message={message} {...actions} />
        </View>
      ))}
    </ScrollView>
  )
}

export function WaitingPopover({ messages, ...actions }: WaitingActions & { messages: readonly WaitingItem[] }) {
  const theme = useTheme()
  const { height, fontScale } = useWindowDimensions()

  if (messages.length === 0) return null

  return (
    <View
      accessibilityLabel="Waiting messages"
      style={[
        styles.popover,
        {
          backgroundColor: theme.raised,
          borderColor: theme.separator,
        },
      ]}
      testID="waiting-popover"
    >
      <Rows messages={messages} tallest={Math.min(height * PART, FIVE_ROWS * fontScale)} {...actions} />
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
    bottom: "100%",
    left: 0,
    right: 0,
    maxWidth: POPOVER_MAX_WIDTH,
    marginBottom: space.sm,
    zIndex: 20,
    borderRadius: radius.group,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    boxShadow: "0 6px 20px rgba(0,0,0,0.14)",
  },
  message: { gap: space.xs, paddingLeft: space.lg, paddingRight: space.md, paddingVertical: 10 },
  across: { flexDirection: "row", alignItems: "center" },
  actions: { flexDirection: "row", alignItems: "center", gap: space.xs },
  words: { flex: 1 },
  failed: { flexDirection: "row", alignItems: "center", gap: 5, paddingTop: 2 },
  rule: { height: StyleSheet.hairlineWidth, marginLeft: space.lg },
})
