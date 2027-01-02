import { useQuery } from "@tanstack/react-query"
import type { SessionDetail } from "@vibest/app-api/api"
import { useChat } from "@vibest/app-api/chat"
import { CHAT_SINCE } from "@vibest/app-api/connection-problem"
import { useApp, useLive } from "@vibest/app-api/context"
import { useConversation } from "@vibest/app-api/conversation"
import { RETRY_MS } from "@vibest/app-api/live"
import { waitingShown } from "@vibest/app-api/messages"
import { cardOf, useDisconnected } from "@vibest/app-api/project-data"
import { sessionKey } from "@vibest/app-api/queries"
import { useMarkSeen } from "@vibest/app-api/seen"
import { sessionKey as sessionRefKey, shownStatus, statusLabel, type VibestSession } from "@vibest/state/vibest-model"
import { useNavigation } from "expo-router"
import { useHeaderHeight, useIsFocused } from "expo-router/react-navigation"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AccessibilityInfo,
  BackHandler,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native"
import { KeyboardStickyView, useKeyboardState } from "react-native-keyboard-controller"
import { useSharedValue } from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { useAppOpen } from "../app-open.ts"
import { SessionAsks } from "../attention-form.tsx"
import { AboutSheet } from "../chat/about.tsx"
import { ChatPlaceProvider, type Shown } from "../chat/context.ts"
import { Dock, useAsked } from "../chat/dock.tsx"
import { DRAFTS, useDraftFiles } from "../chat/drafts.ts"
import { ConversationList, type ConversationListRef } from "../chat/list.tsx"
import { type KeptModel, rememberedModel, rememberModel } from "../chat/models.ts"
import { Spinner } from "../chat/spinner.tsx"
import { ToEnd } from "../chat/to-end.tsx"
import { Unsupported } from "../chat/unsupported.tsx"
import { popoverBox, WaitingPopover } from "../chat/waiting.tsx"
import { useComputers } from "../computers.ts"
import { HarnessIcon, harnessName, StatusDot, TILE_LG, toneOf } from "../marks.tsx"
import { IOS } from "../platform.ts"
import { Sheet } from "../sheet.tsx"
import { READABLE_WIDTH, space, useTheme } from "../theme.ts"
import { Button, EmptyState, IconButton, Loading, press, Screen, Txt, useAfter } from "../ui.tsx"
import { useWide } from "../wide.ts"

const BOTTOM_GAP = 10

const FIRST_HEIGHT = 130

const UNDER_FIELD = 24

const BESIDE_TITLE = IOS ? 76 : 60

const BAR_GROWS = IOS ? 1.15 : 1.3

const SLIDES_IN = 1000

function HeaderTitle({ agent }: { agent: VibestSession }) {
  const window = useWindowDimensions()
  const width = useWide()?.page ?? window.width
  const status = shownStatus(agent)

  return (
    <View
      accessibilityLabel={`${agent.session.title}, ${harnessName(agent.session.harness)}, ${statusLabel(status)}`}
      accessibilityRole="header"
      accessible
      style={[styles.title, { maxWidth: width - 2 * BESIDE_TITLE }]}
    >
      <Txt kind="label" maxFontSizeMultiplier={BAR_GROWS} numberOfLines={1}>
        {agent.session.title}
      </Txt>
      <View style={styles.status}>
        <StatusDot size={7} tone={toneOf(status)} />
        <Txt kind="small" maxFontSizeMultiplier={BAR_GROWS} numberOfLines={1}>
          {statusLabel(status)} · {harnessName(agent.session.harness)}
        </Txt>
      </View>
    </View>
  )
}

const useStatusSaid = (agent: VibestSession) => {
  const status = statusLabel(shownStatus(agent))
  const before = useRef(status)

  useEffect(() => {
    if (before.current === status) return
    before.current = status
    AccessibilityInfo.announceForAccessibility(status)
  }, [status])
}

function Conversation({ agent, detail }: { agent: VibestSession; detail: SessionDetail | undefined }) {
  const theme = useTheme()
  const navigation = useNavigation()
  const insets = useSafeAreaInsets()
  const headerHeight = useHeaderHeight()
  const top = IOS ? headerHeight : 0
  const bottom = Math.max(insets.bottom, BOTTOM_GAP)
  const underKeyboard = bottom - space.sm
  const keyboard = useKeyboardState(({ isVisible, height }) => (isVisible ? height - underKeyboard : 0))
  const [page, setPage] = useState<number>()
  const [dockRoom, setDockRoom] = useState<number>()
  const [pillY, setPillY] = useState(0)
  const { session } = agent
  const { sessionId, environmentId, directory } = session
  const connected = !useDisconnected(environmentId)
  const list = useRef<ConversationListRef>(null)
  const dockHeight = useSharedValue(FIRST_HEIGHT)
  const [above, setAbove] = useState(false)
  const [about, setAbout] = useState(false)
  const [waitingOpen, setWaitingOpen] = useState(false)
  const [shown, setShown] = useState<Shown | null>(null)
  const status = agent.status === "unknown" && session.state === "running" ? "working" : agent.status
  const appOpen = useAppOpen()
  const { hostName, wake } = useComputers()
  const focused = useIsFocused()
  const watched = focused && appOpen
  const archived = session.state === "archived"

  const hasRemote = useLive(
    ({ projects }) =>
      projects
        .find((each) => each.environmentId === environmentId && each.project.projectId === session.projectId)
        ?.project.repositories.some(({ identity }) => identity !== null) ?? false,
  )

  const conversation = useConversation({ sessionId, environmentId }, status, {
    above,
    watched,
    connected,
    unpublished: hasRemote && agent.published === false && !archived,
  })

  const { rows, open, toggle, newest, transcript, failed, tooOld, unsupported, loadOlder } = conversation

  const name = useLive(({ environments }) => environments.find((each) => each.environmentId === environmentId)?.name)
  const old = tooOld === "computer" ? name : hostName(environmentId)
  const needs = tooOld === null ? null : `Chat needs Vibest ${CHAT_SINCE} or newer on ${old}.`

  const current = detail?.session ?? session
  const modelKey = sessionRefKey(current)
  const lastModel = useRef<KeptModel | null>(null)

  if (current.model !== null)
    lastModel.current = { provider: current.provider, model: current.model, variant: current.variant }

  useEffect(() => {
    if (current.model !== null) rememberModel(modelKey, current)
  }, [current, modelKey])

  const keptModel = current.model === null ? (lastModel.current ?? rememberedModel(modelKey)) : null
  const chatSession = keptModel === null ? current : { ...current, ...keptModel }

  const rawChat = useChat(chatSession, conversation, DRAFTS)

  const chat =
    keptModel === null && current.state !== "stopped"
      ? rawChat
      : {
          ...rawChat,
          missing: null,
          settings: rawChat.settings.map((setting) => ({ ...setting, options: [] })),
        }

  useDraftFiles(sessionId, chat.draft.files, chat.attach)

  const { say } = chat
  const { canReword, reword } = rawChat
  const { rewordable } = conversation

  const rewordOf = useCallback(
    (itemId: string) => {
      const said = canReword && connected && !archived ? rewordable.get(itemId) : undefined

      return said === undefined ? null : () => reword(said)
    },
    [archived, canReword, connected, reword, rewordable],
  )

  const dbg = `r=${canReword} c=${connected} a=${archived} k=${[...rewordable.keys()].join(",")}`
  const asked = useAsked(conversation, chat.draft.text !== "")
  const waiting = waitingShown(conversation.waiting)
  const hasWaitingOthers = !asked.open && waiting.others.length > 0
  const waitingPopoverOpen = waitingOpen && hasWaitingOthers && focused && !about
  const waitingBox = popoverBox({ page, top, keyboard, dock: dockRoom, pillY })
  const [leftAt, setLeftAt] = useState(newest)

  if (waitingOpen && (!hasWaitingOthers || !focused || about)) setWaitingOpen(false)

  if (!above && leftAt !== newest) setLeftAt(newest)

  const openAbout = useCallback(() => {
    setWaitingOpen(false)
    setAbout(true)
  }, [])

  const toggleWaiting = useCallback(() => {
    const next = !waitingPopoverOpen

    if (next) Keyboard.dismiss()
    setWaitingOpen(next)
  }, [waitingPopoverOpen])

  useEffect(() => {
    if (!waitingPopoverOpen) return

    if (Platform.OS === "android") {
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        setWaitingOpen(false)

        return true
      })

      return () => subscription.remove()
    }

    if (Platform.OS === "web") {
      const onKey = (event: KeyboardEvent) => {
        if (event.key !== "Escape") return
        event.preventDefault()
        setWaitingOpen(false)
      }

      window.addEventListener("keydown", onKey)

      return () => window.removeEventListener("keydown", onKey)
    }

    return undefined
  }, [waitingPopoverOpen])

  useMarkSeen(session, useAfter(SLIDES_IN) && watched && connected && needs === null && transcript !== null)

  useEffect(() => {
    if (connected || !watched) return
    const timer = setInterval(wake, RETRY_MS)

    return () => clearInterval(timer)
  }, [connected, wake, watched])

  useStatusSaid(agent)

  useEffect(() => {
    navigation.setOptions({
      headerTitle: () => <HeaderTitle agent={agent} />,
      headerRight: () => <IconButton label="About this agent" name="info" onPress={openAbout} />,
    })
  }, [agent, navigation, openAbout])

  const sessions = useLive((state) => state.sessions)

  const harnesses = useMemo(
    () => new Map(sessions.map(({ session }) => [sessionRefKey(session), session.harness])),
    [sessions],
  )

  const place = useMemo(
    () => ({
      environmentId,
      sessionId,
      directory,
      harnesses,
      open,
      toggle,
      show: setShown,
      say: connected ? say : null,
      rewordOf,
    }),
    [connected, directory, environmentId, harnesses, open, rewordOf, say, sessionId, toggle],
  )

  const toEnd = useCallback(() => list.current?.toEnd(), [])

  const stop = () => {
    press()
    chat.stop()
  }

  const header = (
    <View style={{ paddingTop: top + space.sm }}>
      {transcript?.before === null || transcript === null ? null : (
        <Spinner accessibilityLabel="Loading older messages" style={styles.older} />
      )}
    </View>
  )

  const body = () => {
    if (needs !== null || transcript === null)
      return (
        <View style={[styles.middle, { paddingTop: top, paddingBottom: FIRST_HEIGHT + keyboard }]}>
          {failed ? (
            <EmptyState icon={needs === null ? "wifi-off" : "monitor"} title={needs ?? "Couldn't load this chat"}>
              <Button icon="refresh-cw" kind="secondary" onPress={conversation.readNewer}>
                Try again
              </Button>
            </EmptyState>
          ) : (
            <Loading label="Loading the chat" />
          )}
        </View>
      )

    if (unsupported !== null && detail !== undefined)
      return <Unsupported bottom={FIRST_HEIGHT + bottom} detail={detail} top={top} why={unsupported} />

    if (rows.length === 0)
      return (
        <View style={[styles.middle, { paddingTop: top, paddingBottom: FIRST_HEIGHT + keyboard }]}>
          <HarnessIcon harness={session.harness} size={TILE_LG} />
          <Txt color={theme.mutedForeground} style={styles.centered}>
            Nothing has been said yet.
          </Txt>
        </View>
      )

    return (
      <ConversationList
        dockHeight={dockHeight}
        header={header}
        loadOlder={loadOlder}
        onAbove={setAbove}
        open={open}
        ref={list}
        rows={rows}
        sessionId={sessionId}
        top={top}
        underKeyboard={underKeyboard}
      />
    )
  }

  const asks = <SessionAsks environmentId={environmentId} sessionId={sessionId} />

  const foot = () => {
    if (archived)
      return (
        <Txt color={theme.mutedForeground} style={styles.centered}>
          This agent is archived.
        </Txt>
      )

    if (needs !== null) return asks

    return (
      <Dock
        agent={agent}
        asked={asked}
        chat={{ ...chat, problem: dbg }}
        connected={connected}
        conversation={conversation}
        onCloseWaiting={() => setWaitingOpen(false)}
        onDetails={openAbout}
        onPillY={setPillY}
        onSent={toEnd}
        onStop={stop}
        onToggleWaiting={toggleWaiting}
        waiting={waiting}
        waitingOpen={waitingPopoverOpen}
      >
        {asks}
      </Dock>
    )
  }

  return (
    <ChatPlaceProvider value={place}>
      <View
        onLayout={({ nativeEvent }) => {
          if (nativeEvent.layout.height > 0) setPage(nativeEvent.layout.height)
        }}
        style={[styles.fill, { backgroundColor: IOS ? theme.bar : theme.background }]}
      >
        {body()}
        <View
          pointerEvents="none"
          style={[
            styles.head,
            { height: top + StyleSheet.hairlineWidth, backgroundColor: theme.bar, borderBottomColor: theme.separator },
          ]}
        />
        {waitingPopoverOpen ? (
          <Pressable
            accessibilityLabel="Close waiting messages"
            onPress={() => setWaitingOpen(false)}
            style={StyleSheet.absoluteFill}
            testID="waiting-backdrop"
          />
        ) : null}
        <KeyboardStickyView
          offset={{ closed: 0, opened: underKeyboard }}
          pointerEvents="box-none"
          style={styles.sticky}
        >
          {above && !asked.open && !waitingPopoverOpen ? <ToEnd fresh={leftAt !== newest} onPress={toEnd} /> : null}
          {IOS ? (
            <View
              pointerEvents="none"
              style={[styles.under, { height: bottom + UNDER_FIELD, backgroundColor: theme.bar }]}
            />
          ) : null}
          <View
            onLayout={({ nativeEvent }) => {
              list.current?.dockChanges()
              dockHeight.value = nativeEvent.layout.height

              if (nativeEvent.layout.height > 0) setDockRoom(nativeEvent.layout.height)
            }}
            style={[
              styles.dock,
              { paddingBottom: bottom, backgroundColor: IOS ? "transparent" : theme.background },
              page === undefined ? null : { maxHeight: page - top - keyboard },
            ]}
          >
            {foot()}
          </View>
        </KeyboardStickyView>
        {waitingPopoverOpen ? (
          <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.popoverLayer]}>
            <View pointerEvents="box-none" style={styles.popoverFrame}>
              <WaitingPopover
                bottom={waitingBox.bottom}
                disabled={!connected}
                maxHeight={waitingBox.maxHeight}
                messages={waiting.others}
                onEdit={chat.edit}
                onNow={chat.sendNow}
              />
            </View>
          </View>
        ) : null}
      </View>
      <AboutSheet
        agent={agent}
        onClose={() => setAbout(false)}
        open={about}
        task={detail?.session.task ?? session.task}
        todo={conversation.todo}
      />
      <Sheet onClose={() => setShown(null)} open={shown !== null} tall="whole" title={shown?.title ?? ""}>
        {shown?.body}
      </Sheet>
    </ChatPlaceProvider>
  )
}

export function AgentScreen({ environmentId, sessionId }: { environmentId: string; sessionId: string }) {
  const { api } = useApp()
  const local = useLive((state) => state.localEnvironmentId)

  const listed = useLive((state) =>
    state.sessions.find(({ session }) => session.sessionId === sessionId && session.environmentId === environmentId),
  )

  const { data, isPending } = useQuery({
    queryKey: sessionKey(environmentId, sessionId),
    queryFn: () => api.session(sessionId, environmentId),
    staleTime: 0,
    refetchOnMount: "always",
  })

  const agent = listed ?? (data && cardOf(data.session, environmentId === local, []).session)

  if (agent !== undefined) return <Conversation agent={agent} detail={data} key={sessionId} />

  return (
    <Screen>
      {isPending ? (
        <Loading />
      ) : (
        <EmptyState icon="archive" text="It is not here, or it was archived." title="This agent isn't here" />
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  title: { alignItems: IOS ? "center" : "flex-start" },
  status: { flexDirection: "row", alignItems: "center", gap: 5 },
  head: { position: "absolute", top: 0, left: 0, right: 0, borderBottomWidth: StyleSheet.hairlineWidth },
  under: { position: "absolute", bottom: 0, left: 0, right: 0 },
  older: { paddingVertical: space.md },
  middle: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.md },
  centered: { textAlign: "center" },
  sticky: { position: "absolute", left: 0, right: 0, bottom: 0 },
  dock: {
    width: "100%",
    maxWidth: READABLE_WIDTH,
    alignSelf: "center",
    paddingHorizontal: space.md,
    paddingTop: space.sm,
  },
  popoverLayer: { alignItems: "center" },
  popoverFrame: { flex: 1, width: "100%", maxWidth: READABLE_WIDTH },
})
