import { useUnsentText } from "@vibest/app-api/draft"
import { isAsking } from "@vibest/state/project-focus"
import type { InboxGroup } from "@vibest/state/project-status"
import { relativeTime, shownStatus, statusLabel } from "@vibest/state/vibest-model"
import type { ReactNode } from "react"
import { StyleSheet, View } from "react-native"

import { DRAFTS } from "./chat/drafts.ts"
import { type AgentLine, firstLine, inboxOf } from "./home.ts"
import { Icon } from "./icon.tsx"
import { useRowLink } from "./list-place.ts"
import { HarnessIcon, harnessName, TILE_LG, TILE_SM, toneOf } from "./marks.tsx"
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
  draft = false,
  state,
  tone,
  facts,
  saidFacts = facts,
  label = title,
  chosen,
  onPress,
  testID,
}: {
  icon: ReactNode
  before?: ReactNode
  title: string
  at: number | null
  now: number
  text: string
  draft?: boolean
  state?: string
  tone: ToneName | null
  facts: string
  saidFacts?: string
  label?: string
  chosen: boolean
  onPress: () => void
  testID: string
}) {
  const theme = useTheme()

  return (
    <RowPress
      chosen={chosen}
      label={label}
      onPress={onPress}
      says={[state, saidFacts, draft ? `Draft: ${text}` : label === text ? title : text]}
      testID={testID}
    >
      {before}
      {icon}
      <View style={styles.text}>
        <View style={styles.head}>
          <Txt numberOfLines={2} style={styles.title}>
            {title}
          </Txt>
          <Txt kind="small">{relativeTime(at, now)}</Txt>
        </View>
        <Txt
          color={tone === null ? undefined : theme.tones[tone].text}
          kind="small"
          numberOfLines={tone === null ? 2 : 3}
        >
          {draft ? (
            <Txt color={theme.foreground} kind="small">
              {"Draft: "}
            </Txt>
          ) : null}
          {text}
        </Txt>
        {facts === "" ? null : (
          <Txt kind="small" numberOfLines={1} style={styles.facts}>
            {facts}
          </Txt>
        )}
      </View>
    </RowPress>
  )
}

const helpersText = (count: number): string => (count === 1 ? "1 agent working" : `${count} agents working`)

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
  const { session, text, helpers } = line
  const { title, environmentId, projectId, sessionId, harness, activeAt } = session.session
  const link = useRowLink(agentHref(environmentId, projectId, sessionId))
  const status = shownStatus(session)
  const asking = line.asking === true
  const shown = (isAsking(session) || asking) && status !== "error" ? "blocked" : status
  const tone = old ? "idle" : toneOf(shown)
  const waits = !old && (asking || inboxOf(line) === "needs-you")
  const unsent = firstLine(useUnsentText(sessionId, DRAFTS))
  const draft = !waits && unsent !== ""

  const detail = helpers > 0 && !old ? [helpersText(helpers)] : []
  const facts = [...(place ? [line.place] : []), ...detail].join(" · ")
  const saidFacts = [...(place ? [line.place] : [harnessName(harness)]), ...detail].join(" · ")

  return (
    <LineRow
      {...link}
      at={activeAt}
      before={
        depth === 0 ? null : (
          <View style={{ marginLeft: (depth - 1) * INDENT, width: 14 }}>
            <Icon color={theme.faint} name="corner-down-right" size={14} />
          </View>
        )
      }
      draft={draft}
      facts={facts}
      icon={
        depth === 0 ? (
          <HarnessIcon harness={harness} size={TILE_LG} tone={tone} />
        ) : (
          <View style={styles.helperSlot}>
            <HarnessIcon harness={harness} size={TILE_SM} tone={tone} />
          </View>
        )
      }
      now={now}
      saidFacts={saidFacts}
      state={old ? undefined : statusLabel(shown)}
      testID={`agent-${title}`}
      text={draft ? unsent : text}
      title={title}
      tone={waits ? tone : null}
    />
  )
}

const styles = StyleSheet.create({
  helperSlot: { width: 30, alignItems: "center", justifyContent: "center" },
  text: { flex: 1, gap: 2 },
  head: { flexDirection: "row", alignItems: "baseline", gap: space.sm },
  title: { flex: 1 },
  facts: { marginTop: 2 },
})
