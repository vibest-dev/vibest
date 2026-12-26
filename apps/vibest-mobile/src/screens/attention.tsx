import type { OpenAsk } from "@vibest/state/project-focus"
import { statusLabel, type VibestSession } from "@vibest/state/vibest-model"
import { useRouter } from "expo-router"

import { AgentRow, LineRow } from "../agent-row.tsx"
import { ICONS } from "../icon.tsx"
import { LastSeen } from "../last-seen-section.tsx"
import { HarnessIcon, ProjectMark } from "../marks.tsx"
import { useNow } from "../now.ts"
import { useRefresh } from "../refresh.ts"
import { askHref } from "../routes.ts"
import { EmptyState, Loading, MARK_ROW_INSET, Screen, Section, StaleBanner } from "../ui.tsx"
import { useHome } from "../use-home.ts"

export const askerOf = ({ ask, group }: OpenAsk): VibestSession | undefined =>
  group.sessions.find(
    ({ session }) => session.sessionId === ask.sessionId && session.environmentId === ask.environmentId,
  )

const computerOf = ({ ask, group }: OpenAsk): string | null =>
  group.members.find((member) => member.environmentId === ask.environmentId)?.label ?? null

export const placeOf = (item: OpenAsk): string => [item.group.label, computerOf(item)].filter(Boolean).join(" · ")

export function AskRow({ item, now, old = false }: { item: OpenAsk; now: number; old?: boolean }) {
  const router = useRouter()
  const { ask, group } = item
  const asker = askerOf(item)

  return (
    <LineRow
      at={ask.updatedAt}
      facts={asker === undefined ? (computerOf(item) ?? "") : placeOf(item)}
      icon={
        asker === undefined ? (
          <ProjectMark name={group.label} />
        ) : (
          <HarnessIcon harness={asker.session.harness} tone={old ? "idle" : "needs-you"} />
        )
      }
      label={ask.summary}
      now={now}
      onPress={() => router.push(askHref(ask.environmentId, ask.projectId, ask.attentionId))}
      state={old ? undefined : statusLabel("blocked")}
      testID={`ask-${ask.attentionId}`}
      text={ask.summary}
      title={asker?.session.title ?? group.label}
      tone={old ? null : "needs-you"}
    />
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
      {nothing && loading && state.note === "" ? <Loading /> : null}
      {nothing && !loading && state.note === "" ? (
        <EmptyState
          icon={ICONS.answered}
          text="Agents that need an answer from you, in any project, show up here."
          title="Nothing needs you"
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
