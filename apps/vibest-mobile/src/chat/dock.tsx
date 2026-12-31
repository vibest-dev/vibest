import type { AgentChat } from "@vibest/app-api/chat"
import type { Conversation } from "@vibest/app-api/conversation"
import type { Waiting as WaitingItem } from "@vibest/app-api/messages"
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
import { Waiting, WaitingPopover } from "./waiting.tsx"

function Says({ children }: { children: string }) {
  const theme = useTheme()

  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      style={[styles.says, { backgroundColor: theme.raised }]}
    >
      <Icon color={theme.mutedForeground} name={ICONS.details} size={15} />
      <Txt color={theme.mutedForeground} style={styles.words}>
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
  waiting,
  waitingOpen,
  waitingMaxHeight,
  onPillY,
  onToggleWaiting,
  onCloseWaiting,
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
  waiting: { readonly mine: readonly WaitingItem[]; readonly others: readonly WaitingItem[] }
  waitingOpen: boolean
  waitingMaxHeight: number | undefined
  onPillY: (y: number) => void
  onToggleWaiting: () => void
  onCloseWaiting: () => void
  onSent: () => void
  onStop: () => void
  onDetails: () => void
  children?: ReactNode
}) {
  const theme = useTheme()
  const { session } = agent
  const { doing, asks: all = [] } = conversation
  const [ask] = all
  const asks = ask?.id
  const { mine, others } = waiting
  const showProgress = ask === undefined && agent.status !== "blocked"
  const showWaiting = !open && others.length > 0
  const popoverOpen = waitingOpen && showWaiting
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
      <Progress
        agent={agent}
        onAnchorY={onPillY}
        onDetails={() => {
          onCloseWaiting()
          onDetails()
        }}
        onToggleWaiting={onToggleWaiting}
        popover={
          popoverOpen ? (
            <WaitingPopover
              disabled={!connected}
              maxHeight={waitingMaxHeight}
              messages={others}
              onEdit={chat.edit}
              onNow={chat.sendNow}
            />
          ) : null
        }
        showProgress={showProgress}
        todo={conversation.todo}
        waitingCount={showWaiting ? others.length : 0}
        waitingOpen={popoverOpen}
      />
      {open || mine.length === 0 ? null : (
        <View onTouchStart={popoverOpen ? onCloseWaiting : undefined} style={styles.shrink}>
          <Waiting disabled={!connected} messages={mine} onEdit={chat.edit} onNow={chat.sendNow} />
        </View>
      )}
      {conversation.asksUnread && agent.status === "blocked" ? (
        <View style={[styles.says, { backgroundColor: theme.raised }]}>
          <Txt style={styles.words}>Couldn't load the agent's question</Txt>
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
        <View onTouchStart={popoverOpen ? onCloseWaiting : undefined} style={styles.composer}>
          <Composer
            chat={chat}
            connected={connected}
            conversation={conversation}
            harness={session.harness}
            onSent={onSent}
            onStop={onStop}
            title={session.title}
          />
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  dock: { flexShrink: 1, gap: space.sm },
  shrink: { flexShrink: 1 },
  composer: { gap: space.sm },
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
