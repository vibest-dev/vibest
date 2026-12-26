import type { AgentChat } from "@vibest/app-api/chat"
import type { Conversation } from "@vibest/app-api/conversation"
import type { VibestSession } from "@vibest/state/vibest-model"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { AccessibilityInfo, Keyboard, StyleSheet, View } from "react-native"

import { warn } from "../haptics.ts"
import { Icon, ICONS } from "../icon.tsx"
import { harnessName } from "../marks.tsx"
import { radius, space, useTheme } from "../theme.ts"
import { Button, StaleBanner, Txt } from "../ui.tsx"
import { AskedCard } from "./asked.tsx"
import { Composer } from "./composer.tsx"
import { Progress } from "./progress.tsx"
import { TerminalCard } from "./terminal-card.tsx"
import { Waiting } from "./waiting.tsx"

function Says({ children }: { children: string }) {
  const theme = useTheme()

  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      style={[styles.says, { backgroundColor: theme.raised }]}
    >
      <Icon color={theme.mutedForeground} name={ICONS.details} size={15} />
      <Txt color={theme.mutedForeground} kind="footnote" style={styles.words}>
        {children}
      </Txt>
    </View>
  )
}

export const useAsked = ({ asks: [ask] = [] }: Conversation, typed: boolean) => {
  const [away, setAway] = useState<ReadonlySet<string>>(new Set())
  const [seen, setSeen] = useState<string>()
  const asks = ask?.id

  if (asks !== undefined && asks !== seen) {
    setSeen(asks)

    if (typed) setAway(new Set([...away, asks]))
  }

  const open = asks !== undefined && !away.has(asks)

  return {
    open,
    toggle: () => {
      if (asks !== undefined)
        setAway(open ? new Set([...away, asks]) : new Set([...away].filter((each) => each !== asks)))
    },
  }
}

export function Dock({
  agent,
  asked: { open, toggle },
  chat,
  conversation,
  connected,
  onSent,
  onStop,
  onDetails,
  children,
}: {
  agent: VibestSession
  asked: ReturnType<typeof useAsked>
  chat: AgentChat
  conversation: Conversation
  connected: boolean
  onSent: () => void
  onStop: () => void
  onDetails: () => void
  children?: ReactNode
}) {
  const theme = useTheme()
  const { session } = agent
  const { doing, asks: all = [], waiting } = conversation
  const [ask] = all
  const asks = ask?.id
  const known = useRef<string | null>(undefined)
  const read = conversation.asks !== undefined

  useEffect(() => {
    if (!read) return
    const before = known.current

    known.current = asks ?? null

    if (before === undefined || asks === undefined || asks === before) return
    warn()
    AccessibilityInfo.announceForAccessibility(`${session.title} asks you something`)
  }, [asks, read, session.title])

  const terminal = doing?.type === "terminal"
  const before = useRef(false)

  useEffect(() => {
    if (terminal && !before.current && chat.draft.text === "") Keyboard.dismiss()
    before.current = terminal
  }, [chat.draft.text, terminal])

  return (
    <View style={styles.dock}>
      {children}
      {[conversation.problem, chat.problem].map((line) => (line === null ? null : <Says key={line}>{line}</Says>))}
      {connected ? null : (
        <View style={[styles.stale, { backgroundColor: theme.raised }]}>
          <StaleBanner environmentId={session.environmentId} />
        </View>
      )}
      {ask !== undefined || agent.status === "blocked" ? null : (
        <Progress agent={agent} onPress={onDetails} todo={conversation.todo} />
      )}
      {open ? null : <Waiting disabled={!connected} messages={waiting} onEdit={chat.edit} onNow={chat.sendNow} />}
      {conversation.asksUnread && agent.status === "blocked" ? (
        <View style={[styles.says, { backgroundColor: theme.raised }]}>
          <Txt kind="subhead" style={styles.words}>
            Couldn't load the agent's question
          </Txt>
          <Button disabled={!connected} kind="secondary" onPress={conversation.readAsks} small>
            Try again
          </Button>
        </View>
      ) : null}
      {terminal ? (
        <TerminalCard
          agent={harnessName(session.harness)}
          environmentId={session.environmentId}
          sessionId={session.sessionId}
        />
      ) : null}
      {ask === undefined ? null : (
        <AskedCard
          ask={ask}
          busy={conversation.replying || !connected}
          directory={session.directory}
          key={ask.id}
          many={all.length}
          onAnswer={(answer) => conversation.reply(ask.id, answer)}
          onToggle={toggle}
          open={open}
        />
      )}
      {open ? null : (
        <Composer
          chat={chat}
          connected={connected}
          conversation={conversation}
          harness={session.harness}
          onSent={onSent}
          onStop={onStop}
          title={session.title}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  dock: { flexShrink: 1, gap: space.sm },
  stale: { borderRadius: radius.group, borderCurve: "continuous", overflow: "hidden" },
  words: { flex: 1 },
  says: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    borderRadius: 14,
    borderCurve: "continuous",
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
})
