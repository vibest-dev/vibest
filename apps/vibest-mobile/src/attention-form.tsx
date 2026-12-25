import { useQuery } from "@tanstack/react-query"
import {
  chosen,
  copyData,
  type Drawn,
  fieldsOf,
  type Json,
  layout,
  setAt,
  type Surface,
  surfaceOf,
} from "@vibest/a2ui/surface"
import { useApp } from "@vibest/app-api/context"
import { useDisconnected, useOpenAttention, useResolve } from "@vibest/app-api/project-data"
import type { VibestAttention } from "@vibest/state/project-focus"
import { useRouter } from "expo-router"
import { type ReactNode, useMemo, useState } from "react"
import { StyleSheet, View } from "react-native"

import { Markdown } from "./chat/markdown.tsx"
import { press, tap, warn } from "./haptics.ts"
import { Icon, ICONS } from "./icon.tsx"
import { IOS } from "./platform.ts"
import { askHref } from "./routes.ts"
import { radius, space, useTheme } from "./theme.ts"
import { Toggle } from "./toggle"
import { Button, Chip, Field, ListRow, Loading, RowPress, Section, Txt } from "./ui.tsx"

interface Host {
  readonly set: (path: string | null, value: Json) => void
  readonly send: (node: Extract<Drawn, { kind: "button" }>) => void
  readonly tried: boolean
  readonly locked: boolean
  readonly sending: string | null
}

function Problem({ text }: { text: string | null }) {
  const theme = useTheme()

  return text === null || text === "" ? null : (
    <Txt accessibilityRole="alert" color={theme.destructive} kind="footnote">
      {text}
    </Txt>
  )
}

function Labelled({ label, error, children }: { label: string; error: string | null; children: ReactNode }) {
  return (
    <View style={styles.labelled}>
      {label === "" ? null : (
        <Txt kind="subhead" style={styles.label}>
          {label}
        </Txt>
      )}
      {children}
      <Problem text={error} />
    </View>
  )
}

function Choice({ node, host }: { node: Extract<Drawn, { kind: "choice" }>; host: Host }) {
  const theme = useTheme()
  const pick = (value: string) => host.set(node.path, chosen(node, value))

  if (node.chips) {
    return (
      <View style={styles.chips}>
        {node.options.map(({ label, value, on }) => (
          <Chip disabled={host.locked} key={value} onPress={() => pick(value)} selected={on}>
            {label}
          </Chip>
        ))}
      </View>
    )
  }

  const icons = node.many ? [ICONS.boxOn, ICONS.boxOff] : [ICONS.radioOn, ICONS.radioOff]

  return (
    <Section>
      {node.options.map(({ label, value, on }) => (
        <RowPress
          checked={on}
          disabled={host.locked}
          key={value}
          label={label}
          onPress={() => {
            tap()
            pick(value)
          }}
        >
          <Icon color={on ? theme.tint : theme.faint} name={icons[on ? 0 : 1]!} size={22} />
          <Txt style={styles.fill}>{label}</Txt>
        </RowPress>
      ))}
    </Section>
  )
}

function Node({ node, host }: { node: Drawn; host: Host }) {
  const theme = useTheme()

  switch (node.kind) {
    case "column":
      return (
        <View style={styles.column}>
          {node.children.map((child, i) => (
            <Node host={host} key={i} node={child} />
          ))}
        </View>
      )
    case "row":
      return (
        <View style={styles.row}>
          {node.children.map((child, i) => (
            <View key={i} style={child.kind === "button" ? styles.button : styles.cell}>
              <Node host={host} node={child} />
            </View>
          ))}
        </View>
      )
    case "card":
      return (
        <View style={[styles.card, { backgroundColor: theme.fill }]}>
          <Node host={host} node={node.child} />
        </View>
      )
    case "divider":
      return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: theme.separator }} />
    case "text":
      return node.caption ? (
        <Txt color={theme.mutedForeground} kind="footnote">
          {node.text}
        </Txt>
      ) : (
        <Markdown text={node.text} />
      )
    case "field":
      return (
        <Labelled error={host.tried ? node.error : null} label={node.label}>
          <Section>
            <Field
              label={node.label}
              multiline={node.long}
              onChange={(value) => host.set(node.path, value)}
              placeholder={node.placeholder}
              prose
              value={node.value}
            />
          </Section>
        </Labelled>
      )
    case "check":
      return (
        <Labelled error={host.tried ? node.error : null} label="">
          <Section>
            <ListRow
              title={node.label}
              trailing={
                <Toggle
                  disabled={host.locked}
                  label={node.label}
                  onChange={(on) => host.set(node.path, on)}
                  value={node.on}
                />
              }
            />
          </Section>
        </Labelled>
      )
    case "choice":
      return (
        <Labelled error={host.tried ? node.error : null} label={node.label}>
          <Choice host={host} node={node} />
        </Labelled>
      )
    case "button":
      return (
        <Button
          busy={host.sending === node.id}
          disabled={host.locked || node.reply === null}
          kind={node.primary ? "primary" : "secondary"}
          onPress={() => host.send(node)}
        >
          {node.label}
        </Button>
      )
  }
}

type Send = (message: string) => void

function OwnWords({ locked, onSend }: { locked: boolean; onSend: Send }) {
  const [text, setText] = useState("")

  return (
    <View style={styles.column}>
      <Section>
        <Field label="Your answer" multiline onChange={setText} prose value={text} />
      </Section>
      <Button disabled={locked || text.trim() === ""} onPress={() => onSend(text.trim())}>
        Send
      </Button>
    </View>
  )
}

function Form({ surface, locked, onSend }: { surface: Surface; locked: boolean; onSend: Send }) {
  const [data, setData] = useState(() => copyData(surface.data))
  const [blocked, setBlocked] = useState<string | null>(null)
  const [sending, setSending] = useState<string | null>(null)
  const drawn = layout(surface, data)

  if (drawn === null) return <OwnWords locked={locked} onSend={onSend} />

  const host: Host = {
    locked,
    sending: locked ? sending : null,
    tried: blocked !== null,
    set: (path, value) => {
      if (path === null) return

      const next = copyData(data)

      setAt(next, path, value)
      setData(next)
    },
    send: (button) => {
      setBlocked(button.blocked)

      if (button.blocked !== null) warn()
      else if (button.reply !== null) {
        press()
        setSending(button.id)
        onSend(button.reply)
      }
    },
  }

  return (
    <View style={styles.column}>
      <Node host={host} node={drawn} />
      <Problem text={blocked} />
      {fieldsOf(drawn).length > 0 ? null : <OwnWords locked={locked} onSend={onSend} />}
    </View>
  )
}

export function AskForm({ item, onSent }: { item: VibestAttention; onSent: () => void }) {
  const { api } = useApp()
  const resolve = useResolve()
  const away = useDisconnected(item.environmentId)
  const locked = away || resolve.isPending || resolve.isSuccess

  const ui = useQuery({
    queryKey: ["attention-ui", item.environmentId, item.attentionId, item.updatedAt],
    queryFn: () => api.attentionUi(item),
    enabled: item.ui !== null,
  })

  const surface = useMemo(() => (ui.data === undefined ? null : surfaceOf(ui.data.messages)), [ui.data])
  const send: Send = (message) => resolve.mutate({ item, message }, { onSuccess: onSent })

  return (
    <View style={styles.form}>
      {item.ui !== null && ui.isPending && !away ? <Loading /> : null}
      {surface === null ? null : <Form key={item.updatedAt} locked={locked} onSend={send} surface={surface} />}
      {surface === null && item.sessionId !== null && (item.ui === null || !ui.isPending || away) ? (
        <OwnWords locked={locked} onSend={send} />
      ) : null}
      <Button disabled={locked} kind="plain" onPress={() => resolve.mutate({ item }, { onSuccess: onSent })}>
        Dismiss
      </Button>
    </View>
  )
}

export function SessionAsks({ environmentId, sessionId }: { environmentId: string; sessionId: string }) {
  const theme = useTheme()
  const router = useRouter()
  const { open } = useOpenAttention()

  const asks = open.filter(({ ask }) => ask.sessionId === sessionId && ask.environmentId === environmentId)

  if (asks.length === 0) return null

  return (
    <View style={styles.asks}>
      {asks.map(({ ask }) => (
        <View key={ask.attentionId} style={[styles.ask, { backgroundColor: theme.tones["needs-you"].fill }]}>
          <RowPress
            label={`Answer: ${ask.summary}`}
            onPress={() => router.push(askHref(environmentId, ask.projectId, ask.attentionId))}
            testID="session-ask"
          >
            <Icon color={theme.tones["needs-you"].text} name={ICONS.attention} size={20} />
            <Txt kind="subhead" numberOfLines={2} style={styles.askText}>
              {ask.summary}
            </Txt>
            <Txt color={theme.tones["needs-you"].text} kind="subhead" style={styles.label}>
              Answer
            </Txt>
          </RowPress>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  form: { gap: space.lg },
  column: { gap: space.lg },
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  button: { flexGrow: 1, flexBasis: "40%" },
  cell: { flexGrow: 1, flexShrink: 1 },
  card: { borderRadius: radius.group, borderCurve: "continuous", padding: space.lg },
  labelled: { gap: space.sm },
  label: { fontWeight: "600" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  asks: { gap: space.sm },
  ask: { borderRadius: IOS ? radius.group : radius.control, borderCurve: "continuous", overflow: "hidden" },
  askText: { flex: 1, fontWeight: "600" },
})
