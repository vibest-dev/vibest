import { LegendList } from "@legendapp/list/react-native"
import { useMutation, useQuery } from "@tanstack/react-query"
import type { Draft } from "@vibest/app-api/api"
import { commandOf, useChat } from "@vibest/app-api/chat"
import { useApp, useLive } from "@vibest/app-api/context"
import { cardOf, useDisconnected, useGroup, useProjectData } from "@vibest/app-api/project-data"
import { sessionKey } from "@vibest/app-api/queries"
import { useRequests } from "@vibest/app-api/requests"
import { type Row as PartRow, rowsOf, useTranscript } from "@vibest/app-api/transcript"
import type { Request } from "@vibest/schema/request"
import { type Delivery, type InboxRow, type QueuedMessage, senderHead } from "@vibest/schema/session"
import type { Transcript as Schema } from "@vibest/schema/transcript"
import { firstBranch } from "@vibest/state/project-focus"
import { relativeTime, shownStatus, statusLabel } from "@vibest/state/vibest-model"
import { Predicate, type Schema as EffectSchema } from "effect"
import { useNavigation } from "expo-router"
import { type ReactNode, useEffect, useState } from "react"
import { Image, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native"
import { initialWindowMetrics } from "react-native-safe-area-context"

import { AgentControls } from "../controls.tsx"
import { Icon } from "../icon.tsx"
import { IOS } from "../platform.ts"
import { RequestCard } from "../request.tsx"
import { useTheme } from "../theme.ts"
import { Body, Ghost, Muted, Note, Row, Screen, Section, Segment, StaleBanner, Status, tap } from "../ui.tsx"

const TOOL_STATE = {
  "input-available": "running",
  "output-available": "done",
  "output-error": "failed",
} as const

const BOTTOM = Math.max(initialWindowMetrics?.insets.bottom ?? 0, 12)

const shown = (value: EffectSchema.Json) => (Predicate.isString(value) ? value : JSON.stringify(value, null, 2))

function PartBody({
  sessionId,
  environmentId,
  partRef,
  version,
}: {
  sessionId: string
  environmentId: string
  partRef: string
  version: string
}) {
  const { api } = useApp()

  const read = useQuery({
    queryKey: ["transcript-part", environmentId, sessionId, partRef, version],
    queryFn: () => api.part(sessionId, environmentId, partRef),
  })

  if (read.isPending) return <Muted>Loading…</Muted>

  if (read.isError) return <Muted>Couldn't read this part.</Muted>

  const part = read.data

  if (part.type === "reasoning") return <Body>{part.text}</Body>

  if (part.type === "file" && part.mediaType.startsWith("image/"))
    return (
      <Image
        accessibilityLabel={part.filename ?? "Picture"}
        resizeMode="contain"
        source={{ uri: part.url }}
        style={styles.picture}
      />
    )

  if (part.type === "file") return <Muted>{part.mediaType}</Muted>

  if (part.type !== "dynamic-tool") return null
  const change = part.callProviderMetadata.vibest.kind === "edit" && part.state === "output-available"

  return (
    <View>
      {change ? null : <Body>{shown(part.input)}</Body>}
      {part.state === "output-available" ? <Body>{shown(part.output)}</Body> : null}
      {part.state === "output-error" ? <Body>{part.errorText}</Body> : null}
    </View>
  )
}

function Fold({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const theme = useTheme()

  return (
    <View>
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        hitSlop={6}
        onPress={() => setOpen(!open)}
        style={styles.fold}
      >
        <Icon
          color={theme.mutedForeground}
          name={
            open
              ? { ios: "chevron.down", android: "expand_more", web: "expand_more" }
              : { ios: "chevron.right", android: "chevron_right", web: "chevron_right" }
          }
          size={12}
        />
        <Muted>{label}</Muted>
      </Pressable>
      {open ? <View style={[styles.foldBody, { backgroundColor: theme.card }]}>{children}</View> : null}
    </View>
  )
}

function PartView({
  row: { part, opens },
  role,
  sender,
  sessionId,
  environmentId,
}: {
  row: PartRow
  role: "user" | "assistant"
  sender: InboxRow["sender"] | undefined
  sessionId: string
  environmentId: string
}) {
  switch (part.type) {
    case "text":
      if (role === "assistant") return <Body>{part.text}</Body>

      return <Bubble {...(sender !== undefined && { note: senderHead(sender) })}>{part.text}</Bubble>
    case "file":
      return (
        <Fold label={part.filename ?? "Picture"}>
          <PartBody
            environmentId={environmentId}
            partRef={part.providerMetadata.vibest.ref}
            sessionId={sessionId}
            version=""
          />
        </Fold>
      )
    case "data-vibest-todos":
      return part.data.items.map((item, i) => (
        <Muted key={i}>
          {item.status === "completed" ? "✓" : "○"} {item.text}
        </Muted>
      ))
    case "reasoning":
      return (
        <Fold label="Reasoning">
          <PartBody
            environmentId={environmentId}
            partRef={part.providerMetadata.vibest.ref}
            sessionId={sessionId}
            version=""
          />
        </Fold>
      )
    case "dynamic-tool": {
      const { title, ref } = part.callProviderMetadata.vibest

      return (
        <Fold label={`${part.toolName}${title === "" ? "" : ` ${title}`} · ${TOOL_STATE[part.state]}`}>
          <PartBody environmentId={environmentId} partRef={ref} sessionId={sessionId} version={part.state} />
        </Fold>
      )
    }

    case "data-vibest-edit": {
      const { path, added, removed, removedUnknown } = part.data
      const label = `${path} +${added}${removedUnknown ? "" : ` −${removed}`}`

      return opens === undefined ? (
        <Muted>{label}</Muted>
      ) : (
        <Fold label={label}>
          <PartBody environmentId={environmentId} partRef={opens} sessionId={sessionId} version="" />
        </Fold>
      )
    }

    case "data-vibest-notice":
    case "data-vibest-background":
      return <Muted>{part.data.text}</Muted>
  }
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

function Queued({
  message: { sender, text, files },
  disabled,
  onEdit,
  onSendNow,
}: {
  message: QueuedMessage
  disabled: boolean
  onEdit: () => void
  onSendNow: () => void
}) {
  return (
    <View style={styles.message}>
      <Bubble note={sender === undefined ? "Queued until the agent is free" : senderHead(sender)}>
        {[text, ...files].filter(Boolean).join("\n")}
      </Bubble>
      {sender === undefined ? (
        <View style={styles.queued}>
          <Ghost disabled={disabled} onPress={onEdit}>
            Edit
          </Ghost>
          <Ghost disabled={disabled} onPress={onSendNow}>
            Send now
          </Ghost>
        </View>
      ) : null}
    </View>
  )
}

type Line =
  | { readonly kind: "message"; readonly key: string; readonly message: Schema.Message }
  | { readonly kind: "writing"; readonly key: string; readonly parts: Schema.Live["parts"] }
  | { readonly kind: "echo"; readonly key: string; readonly text: string }
  | { readonly kind: "queued"; readonly key: string; readonly message: QueuedMessage }
  | { readonly kind: "request"; readonly key: string; readonly request: Request.Info }

export function AgentScreen({
  projectId,
  environmentId,
  sessionId,
}: {
  projectId: string
  environmentId: string
  sessionId: string
}) {
  const { api, seen } = useApp()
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
  const { transcript, writing, queue, failed, loadOlder, echo, unecho } = useTranscript(sessionId, environmentId)
  const requests = useRequests({ sessionId, environmentId })

  const chat = useChat({
    sessionId,
    environmentId,
    harness: card?.session.session.harness ?? "",
    provider: card?.session.session.provider ?? null,
  })

  const [text, setText] = useState("")
  const [files, setFiles] = useState<Draft["files"]>([])
  const [delivery, setDelivery] = useState<Delivery>("queue")
  const session = card?.session.session
  const title = session?.title

  useEffect(() => {
    if (title !== undefined) navigation.setOptions({ title })
  }, [navigation, title])

  useEffect(() => {
    if (session !== undefined) seen.mark(session)
  }, [seen, session])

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

  const putBack = (draft: Draft) => {
    setText((typed) => [draft.text, typed].filter(Boolean).join("\n\n"))
    setFiles((attached) => [...draft.files, ...attached])
  }

  const send = useMutation({
    mutationFn: (message: Draft & { readonly delivery: Delivery }) =>
      api.sendToSession({ sessionId, environmentId, ...message }),
    onMutate: (message) => {
      if (!unsupported && message.text !== "") echo(message.text)
    },
    onError: (_error, message) => {
      unecho(message.text)
      putBack(message)
    },
  })

  const takeBack = useMutation({
    mutationFn: ({ messageId }: { readonly messageId: number; readonly sendNow: boolean }) =>
      api.takeBack({ sessionId, environmentId, messageId }),
    onSuccess: (draft, { sendNow }) => {
      if (sendNow) send.mutate({ ...draft, delivery: "steer" })
      else putBack(draft)
    },
  })

  const answer = useMutation({
    mutationFn: (given: { readonly requestId: string; readonly answer: Request.Answer }) =>
      api.answer({ sessionId, environmentId, ...given }),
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
  const blocked = disconnected || send.isPending || (text.trim() === "" && files.length === 0)

  const conversation: readonly Line[] =
    transcript === null || unsupported
      ? []
      : [
          ...transcript.messages.map((message): Line => ({ kind: "message", key: message.id, message })),
          ...(writing.length === 0 ? [] : [{ kind: "writing", key: "writing", parts: writing } as const]),
          ...transcript.echoes.map((echoed, i): Line => ({ kind: "echo", key: `echo-${i}`, text: echoed })),
          ...queue.map((message): Line => ({ kind: "queued", key: `queued-${message.messageId}`, message })),
        ]

  const rows: readonly Line[] = [
    ...conversation,
    ...requests.map((request): Line => ({ kind: "request", key: request.requestId, request })),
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
        renderItem={({ item }) => {
          if (item.kind === "echo") return <Bubble note="Sent">{item.text}</Bubble>

          if (item.kind === "writing")
            return (
              <View style={styles.message}>
                {item.parts.map((part, i) =>
                  part.type === "text" ? (
                    <Body key={i}>{part.text}</Body>
                  ) : (
                    <Fold key={i} label={i === item.parts.length - 1 ? "Thinking…" : "Reasoning"}>
                      <Body>{part.text}</Body>
                    </Fold>
                  ),
                )}
              </View>
            )

          if (item.kind === "request")
            return (
              <RequestCard
                asked={item.request.asked}
                disabled={disconnected || answer.isPending}
                onAnswer={(given) => answer.mutate({ requestId: item.request.requestId, answer: given })}
              />
            )

          if (item.kind === "queued")
            return (
              <Queued
                disabled={disconnected || takeBack.isPending}
                message={item.message}
                onEdit={() => takeBack.mutate({ messageId: item.message.messageId, sendNow: false })}
                onSendNow={() => takeBack.mutate({ messageId: item.message.messageId, sendNow: true })}
              />
            )

          return (
            <View style={styles.message}>
              {rowsOf(item.message.parts).map((row, i) => (
                <PartView
                  environmentId={environmentId}
                  key={i}
                  role={item.message.role}
                  row={row}
                  sender={item.message.metadata.sender}
                  sessionId={sessionId}
                />
              ))}
            </View>
          )
        }}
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
          {files.length === 0 ? null : <Muted>{files.map((file) => file.name).join(", ")}</Muted>}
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
                const draft = { text: text.trim(), files }
                const command = files.length === 0 ? commandOf(draft.text, chat.commands) : undefined
                setText("")
                setFiles([])

                if (command === undefined) send.mutate({ ...draft, delivery })
                else chat.change.mutate(command, { onError: () => putBack(draft) })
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
          <AgentControls
            chat={chat}
            disabled={disconnected}
            onChange={(control) => chat.change.mutate(control)}
            onCommand={(name) => setText(`/${name} `)}
          />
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
  fold: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 28 },
  foldBody: { borderRadius: 12, padding: 12, marginTop: 4, gap: 8 },
  queued: { flexDirection: "row", justifyContent: "flex-end", gap: 16 },
  picture: { width: "100%", height: 240 },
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
