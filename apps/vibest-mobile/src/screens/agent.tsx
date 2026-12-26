import { LegendList } from "@legendapp/list/react-native"
import { useMutation, useQuery } from "@tanstack/react-query"
import { useApp, useLive } from "@vibest/app-api/context"
import { cardOf, useDisconnected, useGroup, useProjectData } from "@vibest/app-api/project-data"
import { sessionKey } from "@vibest/app-api/queries"
import { useMarkSeen } from "@vibest/app-api/seen"
import { type Message, type Part, useTranscript } from "@vibest/app-api/transcript"
import { type Delivery, senderHead } from "@vibest/schema/session"
import { firstBranch } from "@vibest/state/project-focus"
import { relativeTime, shownStatus, statusLabel } from "@vibest/state/vibest-model"
import { useNavigation } from "expo-router"
import { useEffect, useState } from "react"
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native"
import { initialWindowMetrics } from "react-native-safe-area-context"

import { useAppOpen } from "../app-open.ts"
import { Icon } from "../icon.tsx"
import { IOS } from "../platform.ts"
import { useTheme } from "../theme.ts"
import { Body, Ghost, Muted, Note, Row, Screen, Section, Segment, StaleBanner, Status, tap } from "../ui.tsx"

const TOOL_STATE = {
  "input-available": "running",
  "output-available": "done",
  "output-error": "failed",
} as const

const BOTTOM = Math.max(initialWindowMetrics?.insets.bottom ?? 0, 12)

function PartView({ part, role }: { part: Part; role: Message["role"] }) {
  switch (part.type) {
    case "text":
      return role === "user" ? <Bubble>{part.text}</Bubble> : <Body>{part.text}</Body>
    case "delivered": {
      const { text, sender, files = [] } = part.data

      return (
        <>
          {sender === undefined ? null : <Muted>{senderHead(sender)}</Muted>}
          {text === "" ? null : sender === undefined ? <Bubble>{text}</Bubble> : <Body>{text}</Body>}
          {files.map((file, i) => (
            <PartView key={i} part={file} role={role} />
          ))}
        </>
      )
    }

    case "file":
      return <Muted>{part.filename ?? part.mediaType}</Muted>
    case "reasoning":
      return <Muted>Reasoning</Muted>
    case "dynamic-tool": {
      const { title } = part.callProviderMetadata.vibest

      return <Muted>{`${part.toolName}${title === "" ? "" : ` ${title}`} · ${TOOL_STATE[part.state]}`}</Muted>
    }

    case "data-vibest-edit":
      return (
        <Muted>
          {part.data.path}
          {part.data.added === undefined ? "" : ` +${part.data.added} −${part.data.removed}`}
        </Muted>
      )
    case "data-vibest-notice":
      return <Muted>{part.data.text}</Muted>
  }
}

function MessageView({ message: { parts, role } }: { message: Message }) {
  return (
    <View style={styles.message}>
      {parts.map((part, i) => (
        <PartView key={i} part={part} role={role} />
      ))}
    </View>
  )
}

function Bubble({ children, note }: { children: string; note?: string }) {
  const theme = useTheme()

  return (
    <View style={styles.mine}>
      <View style={[styles.bubble, { backgroundColor: theme.tint }]}>
        <Text style={[styles.bubbleText, { color: theme.onTint }]}>{children}</Text>
      </View>
      {note === undefined ? null : <Muted>{note}</Muted>}
    </View>
  )
}

type Line =
  | { readonly kind: "message"; readonly key: string; readonly message: Message }
  | { readonly kind: "echo"; readonly key: string; readonly text: string }

export function AgentScreen({
  projectId,
  environmentId,
  sessionId,
}: {
  projectId: string
  environmentId: string
  sessionId: string
}) {
  const { api } = useApp()
  const theme = useTheme()
  const navigation = useNavigation()
  const found = useGroup(projectId, environmentId)
  const local = useLive((s) => s.localEnvironmentId)
  const disconnected = useDisconnected(environmentId)

  const live = useLive((state) =>
    state.replies.findLast((r) => r.sessionId === sessionId && r.environmentId === environmentId),
  )

  const { cards, issues } = useProjectData(found)
  const listed = [...cards.active, ...cards.finished].find((c) => c.session.session.sessionId === sessionId)

  const detail = useQuery({
    queryKey: sessionKey(environmentId, sessionId),
    queryFn: () => api.session(sessionId, environmentId),
    enabled: found !== null,
    staleTime: 0,
    refetchOnMount: "always",
  })

  const card = listed ?? (detail.data ? cardOf(detail.data.session, environmentId === local, issues) : undefined)
  const { transcript, failed, loadOlder, echo, unecho } = useTranscript(sessionId, environmentId)
  const [text, setText] = useState("")
  const [delivery, setDelivery] = useState<Delivery>("queue")
  const [sentAs, setSentAs] = useState<ReadonlyMap<string, Delivery>>(new Map())
  const session = card?.session.session
  const title = session?.title

  useEffect(() => {
    if (title !== undefined) navigation.setOptions({ title })
  }, [navigation, title])

  useMarkSeen(session, useAppOpen())

  const unsupported =
    transcript !== null &&
    transcript.before === null &&
    transcript.after === null &&
    transcript.messages.length === 1 &&
    transcript.messages[0]?.id === "unsupported"

  const snapshot = detail.data?.reply
  const fromGet = snapshot !== undefined && snapshot !== null && snapshot.text !== null ? snapshot.text : null
  const summary = session?.execution?.summary.trim() === "" ? null : (session?.execution?.summary ?? null)

  const reply =
    live !== undefined && (snapshot?.endedAt ?? 0) < live.reply.created ? live.reply.reply : (fromGet ?? summary)

  const send = useMutation({
    mutationFn: ({ message, mode }: { message: string; mode: Delivery }) =>
      api.sendToSession({ sessionId, environmentId, text: message, delivery: mode }),
    onMutate: ({ message, mode }) => {
      if (!unsupported) echo(message)
      setSentAs((known) => new Map(known).set(message, mode))
      setText("")
    },
    onError: (_error, { message }) => {
      unecho(message)
      setText(message)
    },
  })

  if (!found || !card) {
    return (
      <Screen>
        <StaleBanner />
        <Note>
          {detail.isPending && found ? "Loading…" : "This agent isn't listed on this machine, or it was archived."}
        </Note>
      </Screen>
    )
  }

  const s = card.session
  const task = detail.data?.session.task ?? s.session.task
  const branch = firstBranch(s.branch)
  const status = shownStatus(s)
  const archived = s.session.state === "archived"
  const blocked = disconnected || send.isPending || text.trim() === ""

  const rows: readonly Line[] =
    transcript === null || unsupported
      ? []
      : [
          ...transcript.messages
            .filter(({ role }) => role !== "system")
            .map((message): Line => ({ kind: "message", key: message.id, message })),
          ...transcript.echoes.map((echoed, i): Line => ({ kind: "echo", key: `echo-${i}`, text: echoed })),
        ]

  const header = (
    <View style={styles.header}>
      <StaleBanner />
      <Row>
        <Status tone={status}>{statusLabel(status)}</Status>
        <Muted>{relativeTime(s.session.activeAt, Date.now())}</Muted>
      </Row>
      <Muted>
        {s.session.harness}
        {card.role === null ? "" : ` · ${card.role}`}
        {branch === "" ? "" : ` · ${branch}`}
      </Muted>
      {failed ? <Muted>Couldn't read the conversation.</Muted> : null}
      {transcript?.before === null || transcript === null ? null : <Ghost onPress={loadOlder}>Older messages</Ghost>}
      {unsupported ? (
        <>
          {task === null || task.trim() === "" ? null : (
            <Section title="Task">
              <View style={styles.block}>
                <Body>{task}</Body>
              </View>
            </Section>
          )}
          <Section title="Latest reply">
            <View style={styles.block}>{reply === null ? <Muted>No reply yet.</Muted> : <Body>{reply}</Body>}</View>
          </Section>
        </>
      ) : null}
      {transcript === null && !failed ? <Muted>Loading…</Muted> : null}
      {transcript !== null && !unsupported && rows.length === 0 ? <Note>No messages yet.</Note> : null}
    </View>
  )

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={8 - BOTTOM}
      style={[styles.fill, { backgroundColor: theme.background }]}
    >
      <LegendList
        alignItemsAtEnd
        contentContainerStyle={styles.list}
        {...(IOS ? { contentInsetAdjustmentBehavior: "automatic" as const } : {})}
        data={rows}
        estimatedItemSize={80}
        initialScrollAtEnd
        keyExtractor={(row) => row.key}
        ListHeaderComponent={header}
        maintainScrollAtEnd
        onStartReached={loadOlder}
        recycleItems={false}
        renderItem={({ item }) =>
          item.kind === "echo" ? (
            <Bubble
              note={
                status === "working" && sentAs.get(item.text) === "queue" ? "Queued until the agent is free" : "Sent"
              }
            >
              {item.text}
            </Bubble>
          ) : (
            <MessageView message={item.message} />
          )
        }
        style={styles.fill}
      />
      {archived ? null : (
        <View style={[styles.composer, { borderTopColor: theme.separator, backgroundColor: theme.bar }]}>
          {disconnected ? null : (
            <Segment
              onChange={(id) => setDelivery(id === "steer" ? "steer" : "queue")}
              options={[
                { id: "queue", label: "Queue" },
                { id: "steer", label: "Steer" },
              ]}
              value={delivery}
            />
          )}
          <View style={styles.compose}>
            <TextInput
              accessibilityLabel={`Message ${s.session.title}`}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!disconnected}
              multiline
              onChangeText={setText}
              placeholder={delivery === "steer" ? "Steer the current turn" : "Message"}
              placeholderTextColor={theme.faint}
              style={[styles.input, { backgroundColor: theme.fill, color: theme.foreground }]}
              value={text}
            />
            <Pressable
              accessibilityLabel="Send"
              accessibilityRole="button"
              accessibilityState={{ disabled: blocked }}
              disabled={blocked}
              hitSlop={6}
              onPress={() => {
                tap()
                send.mutate({ message: text.trim(), mode: delivery })
              }}
              style={[styles.send, { backgroundColor: theme.tint, opacity: blocked ? 0.35 : 1 }]}
            >
              <Icon
                color={theme.onTint}
                name={{ ios: "arrow.up", android: "arrow_upward", web: "arrow_upward" }}
                size={16}
              />
            </Pressable>
          </View>
        </View>
      )}
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: { gap: 12, paddingBottom: 8 },
  list: { padding: 16, gap: 12 },
  message: { gap: 8, paddingVertical: 6 },
  block: { paddingHorizontal: 16, paddingVertical: 11 },
  mine: { alignItems: "flex-end", gap: 4 },
  bubble: { maxWidth: "85%", borderRadius: 18, paddingHorizontal: 14, paddingVertical: 9 },
  bubbleText: { fontSize: 17, lineHeight: 22 },
  composer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: BOTTOM,
    gap: 8,
  },
  compose: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  input: {
    flex: 1,
    fontSize: 17,
    minHeight: 36,
    maxHeight: 140,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 8,
  },
  send: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
})
