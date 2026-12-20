import { LegendList } from "@legendapp/list/react-native"
import { useMutation, useQuery } from "@tanstack/react-query"
import { useApp, useLive } from "@vibest/app-api/context"
import { cardOf, useGroup, useProjectData } from "@vibest/app-api/project-data"
import { sessionKey } from "@vibest/app-api/queries"
import { useTranscript } from "@vibest/app-api/transcript"
import type { Delivery } from "@vibest/schema/session"
import type { Transcript as Schema } from "@vibest/schema/transcript"
import { firstBranch } from "@vibest/state/project-focus"
import { relativeTime, shownStatus, statusLabel } from "@vibest/state/vibest-model"
import { Predicate, type Schema as EffectSchema } from "effect"
import { useNavigation } from "expo-router"
import { type ReactNode, useEffect, useState } from "react"
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, View } from "react-native"

import { useTheme } from "../theme.ts"
import { Body, Button, Card, Field, Ghost, Muted, Row, Screen, Segment, StaleBanner, Status } from "../ui.tsx"

const TOOL_STATE = {
  "input-available": "running",
  "output-available": "done",
  "output-error": "failed",
} as const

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

  if (part.type !== "dynamic-tool") return null

  return (
    <View>
      <Body>{shown(part.input)}</Body>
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
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => setOpen(!open)}>
        <Muted>
          {open ? "▾ " : "▸ "}
          {label}
        </Muted>
      </Pressable>
      {open ? (
        <View style={{ paddingLeft: 8, borderLeftWidth: 1, borderLeftColor: theme.border }}>{children}</View>
      ) : null}
    </View>
  )
}

function PartView({
  part,
  role,
  sessionId,
  environmentId,
}: {
  part: Schema.Part
  role: "user" | "assistant"
  sessionId: string
  environmentId: string
}) {
  switch (part.type) {
    case "text":
      return role === "user" ? (
        <Card>
          <Body>{part.text}</Body>
        </Card>
      ) : (
        <Body>{part.text}</Body>
      )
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

    case "data-vibest-edit":
      return (
        <Muted>
          {part.data.path} +{part.data.added} −{part.data.removed}
        </Muted>
      )
    case "data-vibest-notice":
      return <Muted>{part.data.text}</Muted>
  }
}

type Line =
  | { readonly kind: "message"; readonly key: string; readonly message: Schema.Message }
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
  const { api, seen } = useApp()
  const theme = useTheme()
  const navigation = useNavigation()
  const found = useGroup(projectId, environmentId)
  const local = useLive((s) => s.localEnvironmentId)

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

  const send = useMutation({
    mutationFn: (message: string) => api.sendToSession({ sessionId, environmentId, text: message, delivery }),
    onMutate: (message) => {
      if (!unsupported) echo(message)
      setText("")
    },
    onError: (_error, message) => {
      unecho(message)
      setText(message)
    },
  })

  if (!found || !card) {
    return (
      <Screen>
        <StaleBanner />
        <Muted>
          {detail.isPending && found ? "Loading…" : "This agent isn't listed on this machine, or it was archived."}
        </Muted>
      </Screen>
    )
  }

  const s = card.session
  const task = detail.data?.session.task ?? s.session.task
  const branch = firstBranch(s.branch)
  const status = shownStatus(s)
  const archived = s.session.state === "archived"

  const rows: readonly Line[] =
    transcript === null || unsupported
      ? []
      : [
          ...transcript.messages.map((message): Line => ({ kind: "message", key: message.id, message })),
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
            <Card>
              <Muted>Task</Muted>
              <Body>{task}</Body>
            </Card>
          )}
          <Muted>Latest reply</Muted>
          {reply === null ? <Muted>No reply yet.</Muted> : <Body>{reply}</Body>}
        </>
      ) : null}
      {transcript === null && !failed ? <Muted>Loading…</Muted> : null}
      {transcript !== null && !unsupported && rows.length === 0 ? <Muted>No messages yet.</Muted> : null}
    </View>
  )

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={96}
      style={[styles.fill, { backgroundColor: theme.background }]}
    >
      <LegendList
        alignItemsAtEnd
        contentContainerStyle={styles.list}
        contentInsetAdjustmentBehavior="automatic"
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
            <Card>
              <Body>{item.text}</Body>
              <Muted>{status === "working" && delivery === "queue" ? "Queued until the agent is free" : "Sent"}</Muted>
            </Card>
          ) : (
            <View style={styles.message}>
              {item.message.parts.map((part, i) => (
                <PartView
                  environmentId={environmentId}
                  key={i}
                  part={part}
                  role={item.message.role}
                  sessionId={sessionId}
                />
              ))}
            </View>
          )
        }
        style={styles.fill}
      />
      {archived ? null : (
        <View style={[styles.composer, { borderTopColor: theme.border, backgroundColor: theme.card }]}>
          <Segment
            onChange={(id) => setDelivery(id === "steer" ? "steer" : "queue")}
            options={[
              { id: "queue", label: "Queue" },
              { id: "steer", label: "Steer" },
            ]}
            value={delivery}
          />
          <Field label={`Message ${s.session.title}`} multiline onChange={setText} value={text} />
          <Button disabled={send.isPending || text.trim() === ""} onPress={() => send.mutate(text.trim())}>
            Send
          </Button>
        </View>
      )}
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: { gap: 8, paddingBottom: 8 },
  list: { padding: 16, gap: 12 },
  message: { gap: 6, paddingVertical: 6 },
  composer: { borderTopWidth: 1, padding: 12, gap: 8 },
})
