import { noticeLine, type Said } from "@vibest/app-api/turns"
import { oneLine } from "@vibest/state/attention"
import { sessionKey } from "@vibest/state/vibest-model"
import { useState } from "react"
import { Pressable, StyleSheet, View } from "react-native"

import { Icon } from "../icon.tsx"
import { HarnessIcon, TILE_SM } from "../marks.tsx"
import { IOS } from "../platform.ts"
import { radius, space, useTheme } from "../theme.ts"
import { IconButton, tap, Txt } from "../ui.tsx"
import { useChatPlace, useOpenAgent } from "./context.ts"
import { Markdown } from "./markdown.tsx"
import { Fold } from "./step.tsx"

const LINE = 44

const OWN_LINES = 12

const OTHER_LINES = 6

const linesOf = (text: string) => text.split("\n").reduce((sum, line) => sum + 1 + Math.floor(line.length / LINE), 0)

const beginning = (text: string, lines: number) => {
  const all = text.split("\n")
  let used = 0

  const end = all.findIndex((line) => {
    used += 1 + Math.floor(line.length / LINE)

    return used > lines
  })

  if (end === -1) return text

  return end === 0 ? `${all[0]?.slice(0, lines * LINE)}…` : all.slice(0, end).join("\n")
}

export function ShowAll({ open, onPress }: { open: boolean; onPress: () => void }) {
  const theme = useTheme()

  return (
    <Pressable
      accessibilityRole="button"
      hitSlop={8}
      onPress={() => {
        tap()
        onPress()
      }}
      style={styles.all}
    >
      <Txt color={theme.info} kind="label">
        {open ? "Show less" : "Show all"}
      </Txt>
    </Pressable>
  )
}

const timeOf = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })

function OwnMessage({ said }: { said: Said }) {
  const theme = useTheme()
  const [open, setOpen] = useState(false)
  const long = linesOf(said.text) > OWN_LINES
  const reword = useChatPlace().rewordOf(said.id)

  return (
    <View style={styles.own}>
      {reword === null ? null : (
        <IconButton color={theme.faint} label="Edit message" name="square-pen" onPress={reword} size={15} />
      )}
      <View
        accessibilityLabel={`You: ${said.text}${said.taken ? "" : ", on its way"}`}
        style={[styles.bubble, { backgroundColor: theme.tintFill, opacity: said.taken ? 1 : 0.6 }]}
      >
        <Txt kind="prose" numberOfLines={long && !open ? OWN_LINES : undefined} selectable>
          {said.text}
        </Txt>
        {long ? <ShowAll onPress={() => setOpen(!open)} open={open} /> : null}
      </View>
    </View>
  )
}

function AgentMessage({ said, from }: { said: Said; from: Extract<Said["from"], { readonly type: "session" }> }) {
  const theme = useTheme()
  const { harnesses } = useChatPlace()
  const openAgent = useOpenAgent()
  const [open, setOpen] = useState(false)
  const long = linesOf(said.text) > OTHER_LINES
  const harness = harnesses.get(sessionKey(from)) ?? ""

  return (
    <View style={[styles.agent, { borderColor: theme.separator }]}>
      <Pressable
        accessibilityHint="Opens this agent"
        accessibilityLabel={`From ${from.title}, to this agent`}
        accessibilityRole="button"
        hitSlop={8}
        onPress={() => openAgent(from.environmentId, from.sessionId)}
        style={({ pressed }) => [styles.sender, pressed && IOS ? styles.pressed : null]}
      >
        <View style={styles.senderMark}>
          <HarnessIcon harness={harness} size={TILE_SM} />
        </View>
        <Txt kind="label" numberOfLines={1} style={styles.title}>
          {from.title}
          <Txt kind="small"> to this agent</Txt>
        </Txt>
        {said.sentAt === null ? null : <Txt kind="small">{timeOf(said.sentAt)}</Txt>}
        <Icon color={theme.faint} name="chevron-right" size={13} />
      </Pressable>
      <Markdown text={long && !open ? beginning(said.text, OTHER_LINES) : said.text} />
      {long ? <ShowAll onPress={() => setOpen(!open)} open={open} /> : null}
    </View>
  )
}

function SystemMessage({ said, name }: { said: Said; name: string }) {
  const { open, toggle } = useChatPlace()
  const opened = open.has(said.id)
  const line = oneLine(noticeLine(said.text))

  return (
    <View>
      <Fold
        icon="circle-check"
        label={`${name}: ${line}`}
        onPress={() => toggle(said.id)}
        open={opened}
      >{`${name} · ${line}`}</Fold>
      {opened ? <Markdown quiet text={said.text} /> : null}
    </View>
  )
}

export function Message({ said }: { said: Said }) {
  switch (said.from.type) {
    case "person":
      return <OwnMessage said={said} />
    case "session":
      return <AgentMessage from={said.from} said={said} />
    case "system":
      return <SystemMessage name={said.from.name} said={said} />
  }
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.55 },
  all: { alignSelf: "flex-start", paddingTop: 6 },
  own: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    paddingTop: space.lg,
    paddingBottom: space.sm,
  },
  bubble: {
    maxWidth: "84%",
    borderRadius: radius.bubble,
    borderCurve: "continuous",
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  agent: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    borderCurve: "continuous",
    paddingHorizontal: 14,
    paddingVertical: space.md,
    gap: space.sm,
    marginTop: space.lg,
    marginBottom: space.sm,
  },
  sender: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 28 },
  senderMark: { width: 17, alignItems: "center", justifyContent: "center" },
  title: { flex: 1 },
})
