import type { OpenAsk } from "@vibest/state/project-focus"
import { relativeTime, type VibestSession } from "@vibest/state/vibest-model"
import { useRouter } from "expo-router"
import { StyleSheet, View } from "react-native"

import { AgentRow } from "../agent-row.tsx"
import { ICONS } from "../icon.tsx"
import { LastSeen } from "../last-seen-section.tsx"
import { HarnessIcon, ProjectMark } from "../marks.tsx"
import { useNow } from "../now.ts"
import { useRefresh } from "../refresh.ts"
import { askHref } from "../routes.ts"
import { space, useTheme } from "../theme.ts"
import { EmptyState, Loading, MARK_ROW_INSET, RowPress, Screen, Section, StaleBanner, Txt } from "../ui.tsx"
import { useHome } from "../use-home.ts"

export const askerOf = ({ ask, group }: OpenAsk): VibestSession | undefined =>
  group.sessions.find(
    ({ session }) => session.sessionId === ask.sessionId && session.environmentId === ask.environmentId,
  )

const computerOf = ({ ask, group }: OpenAsk): string | null =>
  group.members.find((member) => member.environmentId === ask.environmentId)?.label ?? null

export const placeOf = (item: OpenAsk): string =>
  [askerOf(item)?.session.title, item.group.label, computerOf(item)].filter(Boolean).join(" · ")

export function AskRow({ item, now, old = false }: { item: OpenAsk; now: number; old?: boolean }) {
  const theme = useTheme()
  const router = useRouter()
  const { ask, group } = item
  const asker = askerOf(item)

  return (
    <RowPress
      label={ask.summary}
      onPress={() => router.push(askHref(ask.environmentId, ask.projectId, ask.attentionId))}
      testID={`ask-${ask.attentionId}`}
    >
      {asker === undefined ? (
        <ProjectMark name={group.label} />
      ) : (
        <HarnessIcon harness={asker.session.harness} tone={old ? "idle" : "needs-you"} />
      )}
      <View style={styles.text}>
        <Txt numberOfLines={3} style={styles.summary}>
          {ask.summary}
        </Txt>
        <View style={styles.facts}>
          <Txt color={theme.mutedForeground} kind="footnote" numberOfLines={1} style={styles.text}>
            {placeOf(item)}
          </Txt>
          <Txt color={theme.mutedForeground} kind="footnote">
            {relativeTime(ask.updatedAt, now)}
          </Txt>
        </View>
      </View>
    </RowPress>
  )
}

export function AttentionScreen() {
  const { state, home, loading } = useHome()
  const refresh = useRefresh("lists", "attention")
  const now = useNow()
  const nothing = home.asks.length + home.waiting.length === 0

  const rows = (asks: readonly OpenAsk[], old = false) =>
    asks.map((item) => <AskRow item={item} key={item.ask.attentionId} now={now} old={old} />)

  return (
    <Screen onRefresh={refresh}>
      <StaleBanner />
      {nothing && loading ? <Loading /> : null}
      {nothing && !loading && state.note === "" ? (
        <EmptyState
          icon={ICONS.answered}
          text="Agents that need an answer from you, in any project, show up here."
          title="Nothing waits for you"
        />
      ) : null}
      <Section inset={MARK_ROW_INSET}>
        {rows(home.asks)}
        {home.waiting.map((line) => (
          <AgentRow key={line.session.session.sessionId} line={line} now={now} />
        ))}
      </Section>
      {home.away.map(({ environment, asks }) => (
        <LastSeen environment={environment} key={environment.environmentId} now={now}>
          {rows(asks, true)}
        </LastSeen>
      ))}
    </Screen>
  )
}

const styles = StyleSheet.create({
  text: { flex: 1, gap: space.xs },
  summary: { fontWeight: "600" },
  facts: { flexDirection: "row", gap: space.sm },
})
