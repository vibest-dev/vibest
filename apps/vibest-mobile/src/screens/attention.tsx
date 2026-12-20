import { useQuery } from "@tanstack/react-query"
import { type QuickReply, quickReplies } from "@vibest/app-api/attention"
import { useApp } from "@vibest/app-api/context"
import { type OpenAsk, useOpenAttention, useResolve } from "@vibest/app-api/project-data"
import { useState } from "react"
import { Pressable, Text } from "react-native"

import { useTheme } from "../theme.ts"
import { Body, Button, Card, Field, Ghost, Muted, Row, Screen, StaleBanner } from "../ui.tsx"

const askerOf = ({ ask, group }: OpenAsk): string | null =>
  group.sessions.find((s) => s.session.sessionId === ask.sessionId && s.session.environmentId === ask.environmentId)
    ?.session.title ?? null

const HOLD_MS = 600

function ReplyChoice({ reply, disabled, onSend }: { reply: QuickReply; disabled: boolean; onSend: () => void }) {
  const theme = useTheme()
  const [hint, setHint] = useState(false)

  return (
    <Pressable
      accessibilityHint={reply.risky ? "Hold to confirm" : undefined}
      accessibilityLabel={reply.label}
      accessibilityRole="button"
      delayLongPress={HOLD_MS}
      disabled={disabled}
      onLongPress={reply.risky ? onSend : undefined}
      onPress={reply.risky ? () => setHint(true) : onSend}
      style={{
        borderWidth: 1,
        borderRadius: 10,
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderColor: reply.risky ? theme.destructive : theme.border,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text style={{ fontSize: 15, color: reply.risky ? theme.destructive : theme.foreground }}>{reply.label}</Text>
      {reply.risky && hint ? <Text style={{ fontSize: 12, color: theme.mutedForeground }}>Hold to confirm</Text> : null}
    </Pressable>
  )
}

function AskCard({ item }: { item: OpenAsk }) {
  const { api } = useApp()
  const resolve = useResolve()
  const [reply, setReply] = useState("")
  const asker = askerOf(item)

  const ui = useQuery({
    queryKey: ["attention-ui", item.ask.environmentId, item.ask.attentionId],
    queryFn: () => api.attentionUi(item.ask),
    enabled: item.ask.ui !== null,
  })

  const choices = ui.data === undefined ? [] : quickReplies(ui.data)
  const answerable = item.ask.sessionId !== null
  const send = (message: string) => resolve.mutate({ item: item.ask, message })

  return (
    <Card>
      <Body>{item.ask.summary}</Body>
      <Muted>
        {item.group.label}
        {asker === null ? "" : ` · From ${asker}`}
      </Muted>
      {answerable && choices.length > 0 ? (
        <Row>
          {choices.map((choice) => (
            <ReplyChoice
              disabled={resolve.isPending}
              key={choice.label}
              onSend={() => send(choice.message)}
              reply={choice}
            />
          ))}
        </Row>
      ) : null}
      {answerable ? <Field label={`Reply to ${asker ?? "the agent"}`} onChange={setReply} value={reply} /> : null}
      <Row>
        {answerable ? (
          <Button disabled={resolve.isPending || reply.trim() === ""} onPress={() => send(reply.trim())}>
            Reply
          </Button>
        ) : null}
        <Ghost disabled={resolve.isPending} onPress={() => resolve.mutate({ item: item.ask })}>
          Dismiss
        </Ghost>
      </Row>
    </Card>
  )
}

export function AttentionScreen() {
  const { loading, open } = useOpenAttention()

  return (
    <Screen>
      <StaleBanner />
      {loading ? <Muted>Loading…</Muted> : null}
      {!loading && open.length === 0 ? <Muted>Requests agents send you, in any project, show up here.</Muted> : null}
      {open.map((item) => (
        <AskCard item={item} key={item.ask.attentionId} />
      ))}
    </Screen>
  )
}
