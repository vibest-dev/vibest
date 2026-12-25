import { agentInbox, type InboxGroup } from "@vibest/state/project-status"
import { relativeTime, shownStatus } from "@vibest/state/vibest-model"
import { useRouter } from "expo-router"
import { StyleSheet, View } from "react-native"

import type { AgentLine } from "./home.ts"
import { Icon, ICONS } from "./icon.tsx"
import { HarnessIcon, harnessName, toneOf } from "./marks.tsx"
import { agentHref } from "./routes.ts"
import { space, type ToneName, useTheme } from "./theme.ts"
import { RowPress, Txt } from "./ui.tsx"

const INDENT = 22

export const INBOX_TONE: Readonly<Record<InboxGroup, ToneName>> = {
  "needs-you": "needs-you",
  done: "done",
  working: "working",
  idle: "idle",
}

const helpersText = (count: number): string => (count === 1 ? "1 helper works" : `${count} helpers work`)

export function AgentRow({
  line,
  now,
  depth = 0,
  old = false,
  place = true,
}: {
  line: AgentLine
  now: number
  depth?: number
  old?: boolean
  place?: boolean
}) {
  const theme = useTheme()
  const router = useRouter()
  const { session, text, helpers } = line
  const { title, environmentId, projectId, sessionId, harness, activeAt } = session.session
  const status = shownStatus(session)
  const tone = old ? "idle" : toneOf(status)
  const waits = !old && agentInbox(session) === "needs-you"

  const facts = [
    ...(place ? [line.place] : [harnessName(harness)]),
    ...(helpers > 0 && !old ? [helpersText(helpers)] : []),
  ].join(" · ")

  return (
    <RowPress
      label={title}
      onPress={() => router.push(agentHref(environmentId, projectId, sessionId))}
      testID={`agent-${title}`}
    >
      {depth === 0 ? null : (
        <View style={{ marginLeft: (depth - 1) * INDENT, width: 14 }}>
          <Icon color={theme.faint} name={ICONS.helper} size={14} />
        </View>
      )}
      <HarnessIcon harness={harness} size={depth === 0 ? 36 : 30} tone={tone} />
      <View style={styles.text}>
        <View style={styles.head}>
          <Txt kind="body" numberOfLines={2} style={styles.title}>
            {title}
          </Txt>
          <Txt color={theme.mutedForeground} kind="footnote">
            {relativeTime(activeAt, now)}
          </Txt>
        </View>
        <Txt
          color={waits ? theme.tones[tone].text : theme.mutedForeground}
          kind="subhead"
          numberOfLines={waits ? 3 : 2}
        >
          {text}
        </Txt>
        <Txt color={theme.mutedForeground} kind="footnote" numberOfLines={1} style={styles.facts}>
          {facts}
        </Txt>
      </View>
    </RowPress>
  )
}

const styles = StyleSheet.create({
  text: { flex: 1, gap: 2 },
  head: { flexDirection: "row", alignItems: "baseline", gap: space.sm },
  title: { flex: 1, fontWeight: "600" },
  facts: { marginTop: 2 },
})
