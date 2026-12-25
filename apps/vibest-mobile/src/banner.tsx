import { useLive } from "@vibest/app-api/context"
import { useGroups, useOpenAttention } from "@vibest/app-api/project-data"
import { sessionKey } from "@vibest/state/vibest-model"
import { usePathname, useRouter } from "expo-router"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native"
import Animated, { FadeInUp, FadeOutUp } from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { warn } from "./haptics.ts"
import { type AgentLine, homeOf } from "./home.ts"
import { ICONS } from "./icon.tsx"
import { HarnessIcon } from "./marks.tsx"
import { agentHref } from "./routes.ts"
import { motion, radius, READABLE_WIDTH, space, useTheme } from "./theme.ts"
import { IconButton, Txt } from "./ui.tsx"

const SHOWN_FOR = 6000

interface Before {
  readonly computers: ReadonlySet<string>
  readonly waiting: ReadonlySet<string>
}

const hrefOf = ({ session: { session } }: AgentLine): string =>
  agentHref(session.environmentId, session.projectId, session.sessionId)

const useNewcomer = (): AgentLine | null => {
  const state = useLive((each) => each)
  const groups = useGroups()
  const { open } = useOpenAttention()
  const path = usePathname()
  const before = useRef<Before | null>(null)
  const [newcomer, setNewcomer] = useState<AgentLine | null>(null)
  const { needsYou } = useMemo(() => homeOf(state, groups, open), [state, groups, open])

  useEffect(() => {
    const known = before.current

    before.current = {
      computers: new Set(
        state.environments.filter(({ status }) => status === "connected").map(({ environmentId }) => environmentId),
      ),
      waiting: new Set(needsYou.map(({ session }) => sessionKey(session.session))),
    }

    const next = needsYou.find(
      (line) =>
        known?.computers.has(line.session.session.environmentId) === true &&
        !known.waiting.has(sessionKey(line.session.session)) &&
        hrefOf(line) !== path,
    )

    if (next !== undefined) setNewcomer(next)
  }, [needsYou, path, state.environments])

  return newcomer
}

function Shown({ line, onDone }: { line: AgentLine; onDone: () => void }) {
  const theme = useTheme()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const { title, harness } = line.session.session

  useEffect(() => {
    warn()
    AccessibilityInfo.announceForAccessibility(`${title} needs you`)

    const timer = setTimeout(onDone, SHOWN_FOR)

    return () => clearTimeout(timer)
  }, [onDone, title])

  return (
    <Animated.View
      entering={FadeInUp.duration(motion.enter)}
      exiting={FadeOutUp.duration(motion.exit)}
      style={[styles.place, { top: insets.top + space.sm }]}
    >
      <View style={[styles.banner, { backgroundColor: theme.raised, borderColor: theme.separator }]}>
        <Pressable
          accessibilityLabel={`${title} needs you`}
          accessibilityRole="button"
          onPress={() => {
            onDone()
            router.push(hrefOf(line))
          }}
          style={styles.inner}
          testID="banner"
        >
          <HarnessIcon harness={harness} tone="needs-you" />
          <View style={styles.text}>
            <Txt kind="subhead" numberOfLines={1} style={styles.title}>
              {title} needs you
            </Txt>
            <Txt color={theme.mutedForeground} kind="footnote" numberOfLines={2}>
              {line.text}
            </Txt>
          </View>
        </Pressable>
        <IconButton color={theme.mutedForeground} label="Close" name={ICONS.close} onPress={onDone} />
      </View>
    </Animated.View>
  )
}

export function Banner() {
  const newcomer = useNewcomer()
  const [closed, setClosed] = useState<AgentLine | null>(null)
  const close = useCallback(() => setClosed(newcomer), [newcomer])

  return newcomer === null || newcomer === closed ? null : (
    <Shown key={sessionKey(newcomer.session.session)} line={newcomer} onDone={close} />
  )
}

const styles = StyleSheet.create({
  place: { position: "absolute", left: space.md, right: space.md, alignItems: "center" },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    width: "100%",
    maxWidth: READABLE_WIDTH,
    borderRadius: radius.bubble,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    paddingRight: space.xs,
    boxShadow: "0 8px 28px rgba(0, 0, 0, 0.18)",
  },
  inner: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md },
  text: { flex: 1 },
  title: { fontWeight: "600" },
})
