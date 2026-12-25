import { shownActor } from "@vibest/app-api/turns"
import type { Transcript } from "@vibest/schema/transcript"
import { useState } from "react"
import { StyleSheet, View } from "react-native"

import { Icon, ICONS } from "../icon.tsx"
import { space, useTheme } from "../theme.ts"
import { Button, Txt } from "../ui.tsx"
import { Surface } from "./surface.tsx"

const FEW = 2

const stateOf = ({ sender, failed }: Transcript.InboxMessage) => {
  if (failed !== undefined) return `Not delivered: ${failed}`
  const from = shownActor(sender)

  if (from.type === "person") return "Waiting"

  return `${from.type === "session" ? from.title : from.name} · Waiting`
}

export interface WaitingActions {
  readonly onEdit: (messageId: number) => void
  readonly onNow: (messageId: number) => void
  readonly onReuse: (text: string) => void
}

function WaitingMessage({ message, onEdit, onNow, onReuse }: WaitingActions & { message: Transcript.InboxMessage }) {
  const theme = useTheme()
  const { messageId, text, files = [], delivery, failed, sender } = message
  const names = files.map(({ filename = "File" }) => filename).join(", ")

  return (
    <View style={styles.message}>
      <View style={styles.words}>
        <Txt kind="subhead" numberOfLines={2}>
          {[text, names].filter(Boolean).join(" · ")}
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
            {stateOf(message)}
          </Txt>
        </View>
      </View>
      {delivery === undefined ? null : (
        <>
          <Button kind="plain" label="Edit the waiting message" onPress={() => onEdit(messageId)} small>
            Edit
          </Button>
          {delivery === "queue" ? (
            <Button kind="secondary" label="Send the waiting message now" onPress={() => onNow(messageId)} small>
              Send now
            </Button>
          ) : null}
        </>
      )}
      {failed === undefined || sender !== undefined ? null : (
        <Button kind="secondary" label="Edit the message that was not delivered" onPress={() => onReuse(text)} small>
          Edit
        </Button>
      )}
    </View>
  )
}

export function Waiting({ messages, ...actions }: WaitingActions & { messages: readonly Transcript.InboxMessage[] }) {
  const theme = useTheme()
  const [all, setAll] = useState(false)
  const more = messages.length - FEW

  if (messages.length === 0) return null

  return (
    <Surface>
      {(all ? messages : messages.slice(0, FEW)).map((message, n) => (
        <View key={message.messageId}>
          {n === 0 ? null : <View style={[styles.rule, { backgroundColor: theme.separator }]} />}
          <WaitingMessage message={message} {...actions} />
        </View>
      ))}
      {more <= 0 ? null : (
        <Button kind="plain" onPress={() => setAll(!all)} small>
          {all ? "Show less" : `${more} more waiting`}
        </Button>
      )}
    </Surface>
  )
}

const styles = StyleSheet.create({
  message: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingLeft: space.lg,
    paddingRight: space.md,
    paddingVertical: 10,
  },
  words: { flex: 1 },
  state: { flexDirection: "row", alignItems: "center", gap: 5, paddingTop: 2 },
  rule: { height: StyleSheet.hairlineWidth, marginLeft: space.lg },
})
