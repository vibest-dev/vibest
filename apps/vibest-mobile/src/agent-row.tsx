import { agentInbox, type InboxGroup } from "@vibest/state/project-status"
import { relativeTime, shownStatus } from "@vibest/state/vibest-model"
import { useRouter } from "expo-router"
import type { ReactNode } from "react"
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

export function LineRow({
  icon,
  before,
  title,
  at,
  now,
  text,
  tone,
  facts,
  label = title,
  onPress,
  testID,
}: {
  icon: ReactNode
  before?: ReactNode
  title: string
  at: number | null
  now: number
  text: string
  tone: ToneName | null
  facts: string
  label?: string
  onPress: () => void
  testID: string
}) {
  const theme = useTheme()

  return (
    <RowPress label={label} onPress={onPress} testID={testID}>
      {before}
      {icon}
      <View style={styles.text}>
        <View style={styles.head}>
          <Txt numberOfLines={2} style={styles.title}>
            {title}
          </Txt>
          <Txt color={theme.mutedForeground} kind="footnote">
            {relativeTime(at, now)}
          </Txt>
        </View>
        <Txt
          color={tone === null ? theme.mutedForeground : theme.tones[tone].text}
          kind="subhead"
          numberOfLines={tone === null ? 2 : 3}
        >
          {text}
        </Txt>
        {facts === "" ? null : (
          <Txt color={theme.mutedForeground} kind="footnote" numberOfLines={1} style={styles.facts}>
            {facts}
          </Txt>
        )}
      </View>
    </RowPress>
  )
}

const helpersText = (count: number): string => (count === 1 ? "1 helper working" : `${count} helpers working`)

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
    <LineRow
      at={activeAt}
      before={
        depth === 0 ? null : (
          <View style={{ marginLeft: (depth - 1) * INDENT, width: 14 }}>
            <Icon color={theme.faint} name={ICONS.helper} size={14} />
          </View>
        )
      }
      facts={facts}
      icon={<HarnessIcon harness={harness} size={depth === 0 ? 36 : 30} tone={tone} />}
      now={now}
      onPress={() => router.push(agentHref(environmentId, projectId, sessionId))}
      testID={`agent-${title}`}
      text={text}
      title={title}
      tone={waits ? tone : null}
    />
  )
}

const styles = StyleSheet.create({
  text: { flex: 1, gap: 2 },
  head: { flexDirection: "row", alignItems: "baseline", gap: space.sm },
  title: { flex: 1 },
  facts: { marginTop: 2 },
})
