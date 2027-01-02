import { useLive } from "@vibest/app-api/context"
import { noticeLine, type Said } from "@vibest/app-api/turns"
import { oneLine } from "@vibest/state/attention"
import { environmentPlace, sessionKey } from "@vibest/state/vibest-model"
import { useState } from "react"
import { Pressable, StyleSheet, View } from "react-native"

import { Icon } from "../icon.tsx"
import { HarnessIcon, TILE_SM } from "../marks.tsx"
import { IOS } from "../platform.ts"
import { radius, space, useTheme } from "../theme.ts"
import { tap, Txt } from "../ui.tsx"
import { useChatPlace, useOpenAgent } from "./context.ts"
import { FilesRow } from "./files.tsx"
import { Markdown } from "./markdown.tsx"
import { Fold } from "./step.tsx"

const LINE = 44

const OWN_LINES = 12

const linesOf = (text: string) => text.split("\n").reduce((sum, line) => sum + 1 + Math.floor(line.length / LINE), 0)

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

  return (
    <View style={styles.own}>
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
  const { environmentId, harnesses, open, toggle } = useChatPlace()

  const computerElsewhere = useLive((state) =>
    from.environmentId === environmentId ? null : environmentPlace(state, from.environmentId).label,
  )

  const openAgent = useOpenAgent()
  const opened = open.has(said.id)
  const harness = harnesses.get(sessionKey(from)) ?? ""
  const files = said.files ?? []

  const press = () => {
    tap()
    toggle(said.id)
  }

  const pressed = ({ pressed }: { pressed: boolean }) => (pressed && IOS ? styles.pressed : null)

  return (
    <View>
      <View style={styles.agent}>
        <Pressable accessible={false} onPress={press} style={(state) => [styles.sender, pressed(state)]}>
          <HarnessIcon harness={harness} size={TILE_SM} />
        </Pressable>
        <Pressable
          accessibilityHint="Opens this agent"
          accessibilityLabel={from.title}
          accessibilityRole="button"
          onPress={() => {
            tap()
            openAgent(from.environmentId, from.sessionId)
          }}
          style={(state) => [styles.sender, styles.title, pressed(state)]}
        >
          <Txt kind="label" numberOfLines={1}>
            {from.title}
          </Txt>
        </Pressable>
        {computerElsewhere === null ? null : (
          <Txt kind="small" numberOfLines={1}>
            {computerElsewhere}
          </Txt>
        )}
        <Pressable
          accessibilityLabel={`From ${from.title}`}
          accessibilityRole="button"
          accessibilityState={{ expanded: opened }}
          aria-expanded={opened}
          onPress={press}
          style={(state) => [styles.sender, styles.rest, pressed(state)]}
        >
          {said.sentAt === null ? null : <Txt kind="small">{timeOf(said.sentAt)}</Txt>}
          <View style={opened ? styles.turned : null}>
            <Icon color={theme.faint} name="chevron-down" size={13} />
          </View>
        </Pressable>
      </View>
      {opened ? (
        <>
          <Markdown quiet text={said.text} />
          {files.length === 0 ? null : <FilesRow files={files} mine={false} />}
        </>
      ) : null}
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
  own: { alignItems: "flex-end", paddingTop: space.lg, paddingBottom: space.sm },
  bubble: {
    maxWidth: "84%",
    borderRadius: radius.bubble,
    borderCurve: "continuous",
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  agent: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 40 },
  sender: { flexDirection: "row", alignItems: "center", alignSelf: "stretch", gap: space.sm },
  title: { flexShrink: 1 },
  rest: { flex: 1, justifyContent: "flex-end" },
  turned: { transform: [{ rotate: "180deg" }] },
})
