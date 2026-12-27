import { useQuery } from "@tanstack/react-query"
import { type QuickReply, quickReplies } from "@vibest/app-api/attention"
import { useApp } from "@vibest/app-api/context"
import { type OpenAsk, useDisconnected, useOpenAttention, useResolve } from "@vibest/app-api/project-data"
import { fullName } from "@vibest/state/project-groups"
import { useState } from "react"
import { Pressable, StyleSheet, Text, View } from "react-native"

import { useTheme } from "../theme.ts"
import { Body, Button, Field, Ghost, Note, Row, Screen, Section, StaleBanner, success, tap } from "../ui.tsx"

const askerOf = ({ ask, group }: OpenAsk): string | null =>
  group.sessions.find((s) => s.session.sessionId === ask.sessionId && s.session.environmentId === ask.environmentId)
    ?.session.title ?? null

const HOLD_MS = 600

function ReplyChoice({ reply, disabled, onSend }: { reply: QuickReply; disabled: boolean; onSend: () => void }) {
  const theme = useTheme()
  const [hint, setHint] = useState(false)

  return (
    <Pressable
      accessibilityHint="Hold to send"
      accessibilityLabel={reply.message === reply.label ? reply.label : `${reply.label}, sends “${reply.message}”`}
      accessibilityRole="button"
      delayLongPress={HOLD_MS}
      disabled={disabled}
      onLongPress={() => {
        success()
        onSend()
      }}
      onPress={() => {
        tap()
        setHint(true)
      }}
      style={({ pressed }) => [
        styles.choice,
        { backgroundColor: pressed ? theme.pressed : theme.fill, opacity: disabled ? 0.4 : 1 },
      ]}
    >
      <Text style={[styles.choiceText, { color: theme.tint }]}>{reply.label}</Text>
      {reply.message === reply.label ? null : (
        <Text style={[styles.message, { color: theme.foreground }]}>Sends “{reply.message}”</Text>
      )}
      {hint ? <Text style={[styles.hint, { color: theme.mutedForeground }]}>Hold to send</Text> : null}
    </Pressable>
  )
}

function AskCard({ item }: { item: OpenAsk }) {
  const { api } = useApp()
  const resolve = useResolve()
  const disconnected = useDisconnected(item.ask.environmentId)
  const [reply, setReply] = useState("")
  const asker = askerOf(item)

  const ui = useQuery({
    queryKey: ["attention-ui", item.ask.environmentId, item.ask.attentionId],
    queryFn: () => api.attentionUi(item.ask),
    enabled: item.ask.ui !== null && !disconnected,
  })

  const choices = ui.data === undefined ? [] : quickReplies(ui.data)
  const answerable = item.ask.sessionId !== null && !disconnected
  const send = (message: string) => resolve.mutate({ item: item.ask, message })

  return (
    <Section
      footer={
        disconnected
          ? "disconnected"
          : answerable && choices.length > 0
            ? "Press and hold a choice to send it."
            : undefined
      }
      title={asker === null ? fullName(item.group) : `${fullName(item.group)} · ${asker}`}
    >
      <View style={styles.block}>
        <Body tone={disconnected ? "idle" : undefined}>{item.ask.summary}</Body>
        {answerable && choices.length > 0 ? (
          <View style={styles.choices}>
            {choices.map((choice) => (
              <ReplyChoice
                disabled={resolve.isPending}
                key={choice.label}
                onSend={() => send(choice.message)}
                reply={choice}
              />
            ))}
          </View>
        ) : null}
      </View>
      {answerable ? (
        <Field label={`Reply to ${asker ?? "the agent"}`} onChange={setReply} placeholder="Reply" value={reply} />
      ) : null}
      {disconnected ? null : (
        <Row>
          <Ghost disabled={resolve.isPending} onPress={() => resolve.mutate({ item: item.ask })}>
            Dismiss
          </Ghost>
          {answerable ? (
            <View style={styles.reply}>
              <Button disabled={resolve.isPending || reply.trim() === ""} onPress={() => send(reply.trim())}>
                Reply
              </Button>
            </View>
          ) : null}
        </Row>
      )}
    </Section>
  )
}

export function AttentionScreen() {
  const { loading, open } = useOpenAttention()

  return (
    <Screen>
      <StaleBanner />
      {loading ? <Note>Loading…</Note> : null}
      {!loading && open.length === 0 ? <Note>Requests agents send you, in any project, show up here.</Note> : null}
      {open.map((item) => (
        <AskCard item={item} key={item.ask.attentionId} />
      ))}
    </Screen>
  )
}

const styles = StyleSheet.create({
  block: { paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
  choices: { gap: 8 },
  choice: { borderRadius: 12, minHeight: 44, paddingHorizontal: 14, paddingVertical: 10, justifyContent: "center" },
  choiceText: { fontSize: 17, fontWeight: "500" },
  message: { fontSize: 15, lineHeight: 20, marginTop: 2 },
  hint: { fontSize: 13, marginTop: 2 },
  reply: { paddingVertical: 8, paddingRight: 12 },
})
