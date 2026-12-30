import { sessionKey } from "@vibest/state/vibest-model"
import { usePathname, useRouter } from "expo-router"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native"
import Animated, { FadeInUp, FadeOutUp } from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { warn } from "./haptics.ts"
import type { AgentLine } from "./home.ts"
import { ICONS } from "./icon.tsx"
import { HarnessIcon } from "./marks.tsx"
import { agentHref } from "./routes.ts"
import { motion, radius, READABLE_WIDTH, space, useTheme } from "./theme.ts"
import { IconButton, Txt } from "./ui.tsx"
import { useHome } from "./use-home.ts"

const SHOWN_FOR = 6000

interface Before {
  readonly computers: ReadonlySet<string>
  readonly waiting: ReadonlySet<string>
}

const hrefOf = ({ session: { session } }: AgentLine): string =>
  agentHref(session.environmentId, session.projectId, session.sessionId)

interface Newcomer {
  readonly begun: AgentLine | null
  readonly line: AgentLine | null
}

const useNewcomer = (): Newcomer => {
  const {
    state: { environments },
    home: { needsYou },
  } = useHome()

  const agents = useMemo(() => needsYou.flatMap((entry) => (entry.kind === "agent" ? [entry.line] : [])), [needsYou])

  const path = usePathname()
  const before = useRef<Before | null>(null)
  const [begun, setBegun] = useState<AgentLine | null>(null)

  useEffect(() => {
    const known = before.current

    before.current = {
      computers: new Set(
        environments.filter(({ status }) => status === "connected").map(({ environmentId }) => environmentId),
      ),
      waiting: new Set(agents.map(({ session }) => sessionKey(session.session))),
    }

    const next = agents.find(
      (line) =>
        known?.computers.has(line.session.session.environmentId) === true &&
        !known.waiting.has(sessionKey(line.session.session)) &&
        hrefOf(line) !== path,
    )

    if (next !== undefined) setBegun(next)
  }, [agents, path, environments])

  const line = agents.find(({ session }) => session.session.sessionId === begun?.session.session.sessionId) ?? begun

  return { begun, line }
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
      style={[styles.place, { top: insets.top }]}
    >
      <View style={[styles.banner, { backgroundColor: theme.card, borderColor: theme.separator }]}>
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
            <Txt kind="label" numberOfLines={1}>
              {title} needs you
            </Txt>
            <Txt kind="small" numberOfLines={1}>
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
  const { begun, line } = useNewcomer()
  const [closed, setClosed] = useState<AgentLine | null>(null)
  const close = useCallback(() => setClosed(begun), [begun])

  return line === null || begun === closed ? null : (
    <Shown key={sessionKey(line.session.session)} line={line} onDone={close} />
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
  },
  inner: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  text: { flex: 1 },
})
