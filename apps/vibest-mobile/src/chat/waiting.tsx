import { waitingText, waitsFor } from "@vibest/app-api/transcript"
import type { Transcript } from "@vibest/schema/transcript"
import { useState } from "react"
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native"

import { Icon, ICONS } from "../icon.tsx"
import { space, useTheme } from "../theme.ts"
import { Button, Txt } from "../ui.tsx"
import { LARGE_TYPE } from "./card.tsx"
import { Surface } from "./surface.tsx"

const FEW = 2

const PART = 0.3

const UNDELIVERED = "Edit the message that was not delivered"

export interface WaitingActions {
  readonly onEdit: (messageId: number) => void
  readonly onNow: (messageId: number) => void
  readonly onReuse: (text: string) => void
}

function WaitingMessage({ message, onEdit, onNow, onReuse }: WaitingActions & { message: Transcript.InboxMessage }) {
  const theme = useTheme()
  const large = useWindowDimensions().fontScale > LARGE_TYPE
  const { messageId, text, files = [], delivery, failed, sender } = message
  const names = files.map(({ filename = "File" }) => filename).join(", ")

  return (
    <View style={[styles.message, large ? null : styles.across]}>
      <View style={large ? null : styles.words}>
        <Txt kind="subhead" numberOfLines={2}>
          {[waitingText(message), names].filter(Boolean).join(" · ")}
        </Txt>
        <View style={styles.state}>
          <Icon
            color={failed === undefined ? theme.mutedForeground : theme.destructive}
            name={failed === undefined ? ICONS.waiting : ICONS.error}
            size={13}
          />
          <Txt
            color={failed === undefined ? theme.mutedForeground : theme.destructive}
            kind="footnote"
            style={styles.words}
          >
            {waitsFor(message)}
          </Txt>
        </View>
      </View>
      {delivery === undefined ? null : (
        <View style={styles.actions}>
          <Button
            kind="plain"
            label={failed === undefined ? "Edit the waiting message" : UNDELIVERED}
            onPress={() => onEdit(messageId)}
            small
          >
            Edit
          </Button>
          {delivery === "queue" ? (
            <Button kind="secondary" label="Send the waiting message now" onPress={() => onNow(messageId)} small>
              Send now
            </Button>
          ) : null}
        </View>
      )}
      {failed === undefined || sender !== undefined || delivery !== undefined ? null : (
        <Button kind="secondary" label={UNDELIVERED} onPress={() => onReuse(text)} small>
          Edit
        </Button>
      )}
    </View>
  )
}

export function Waiting({ messages, ...actions }: WaitingActions & { messages: readonly Transcript.InboxMessage[] }) {
  const theme = useTheme()
  const { height } = useWindowDimensions()
  const [all, setAll] = useState(false)
  const more = messages.length - FEW

  if (messages.length === 0) return null

  return (
    <Surface shrinks>
      <ScrollView keyboardShouldPersistTaps="handled" persistentScrollbar style={{ maxHeight: height * PART }}>
        {more <= 0 ? null : (
          <Button kind="plain" onPress={() => setAll(!all)} small>
            {all ? "Show less" : `${more} more waiting`}
          </Button>
        )}
        {(all ? messages : messages.slice(-FEW)).map((message, n) => (
          <View key={message.messageId}>
            {n === 0 ? null : <View style={[styles.rule, { backgroundColor: theme.separator }]} />}
            <WaitingMessage message={message} {...actions} />
          </View>
        ))}
      </ScrollView>
    </Surface>
  )
}

const styles = StyleSheet.create({
  message: { gap: space.xs, paddingLeft: space.lg, paddingRight: space.md, paddingVertical: 10 },
  across: { flexDirection: "row", alignItems: "center" },
  actions: { flexDirection: "row", alignItems: "center", gap: space.xs },
  words: { flex: 1 },
  state: { flexDirection: "row", alignItems: "center", gap: 5, paddingTop: 2 },
  rule: { height: StyleSheet.hairlineWidth, marginLeft: space.lg },
})
