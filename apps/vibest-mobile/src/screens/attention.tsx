import type { Session } from "@vibest/schema/session"
import type { OpenAsk } from "@vibest/state/project-focus"
import { statusLabel, type VibestSession } from "@vibest/state/vibest-model"

import { AgentRow, LineRow } from "../agent-row.tsx"
import { useDemoExit } from "../demo-mark.tsx"
import { HeaderActions } from "../header-actions"
import { askKey, waitingIn } from "../home.ts"
import { LastSeen } from "../last-seen-section.tsx"
import { useRowLink } from "../list-place.ts"
import { HarnessIcon, ProjectMark } from "../marks.tsx"
import { NotificationsCard } from "../notifications.tsx"
import { useNow } from "../now.ts"
import { useRefresh } from "../refresh.ts"
import { askHref } from "../routes.ts"
import { EmptyState, Loading, MARK_ROW_INSET, Screen, Section, StaleBanner } from "../ui.tsx"
import { useHome } from "../use-home.ts"

export const askerOf = (
  { ask, group }: OpenAsk,
  ended?: ReadonlyMap<string, Session.Info>,
): VibestSession["session"] | undefined =>
  group.sessions.find(
    ({ session }) => session.sessionId === ask.sessionId && session.environmentId === ask.environmentId,
  )?.session ?? (ask.sessionId === null ? undefined : ended?.get(askKey(ask)))

const computerOf = ({ ask, group }: OpenAsk): string | null =>
  group.members.find((member) => member.environmentId === ask.environmentId)?.label ?? null

export const placeOf = (item: OpenAsk): string => [item.group.label, computerOf(item)].filter(Boolean).join(" · ")

export function AskRow({ item, now, old = false }: { item: OpenAsk; now: number; old?: boolean }) {
  const { ask, group } = item
  const { askers } = useHome()
  const link = useRowLink(askHref(ask.environmentId, ask.projectId, ask.attentionId))
  const asker = askerOf(item, askers)

  return (
    <LineRow
      {...link}
      at={ask.updatedAt}
      facts={asker === undefined ? (computerOf(item) ?? "") : placeOf(item)}
      icon={
        asker === undefined ? (
          <ProjectMark name={group.label} />
        ) : (
          <HarnessIcon harness={asker.harness} tone={old ? "idle" : "needs-you"} />
        )
      }
      label={ask.summary}
      now={now}
      state={old ? undefined : statusLabel("blocked")}
      testID={`ask-${ask.attentionId}`}
      text={ask.summary}
      title={asker?.title ?? group.label}
      tone={old ? null : "needs-you"}
    />
  )
}

export function AttentionScreen() {
  const { state, home, loading } = useHome()
  const refresh = useRefresh("lists", "attention")
  const now = useNow()
  const awayIds = new Set(home.away.map(({ environment }) => environment.environmentId))
  const liveAsks = home.asks.filter(({ ask }) => !awayIds.has(ask.environmentId))
  const liveWaiting = home.waiting.filter(({ session }) => !awayIds.has(session.session.environmentId))
  const nothing = waitingIn(home) === 0

  const rows = (asks: readonly OpenAsk[], old = false) =>
    asks.map((item) => <AskRow item={item} key={item.ask.attentionId} now={now} old={old} />)

  return (
    <Screen onRefresh={refresh}>
      <HeaderActions demo={useDemoExit()} />
      <StaleBanner />
      <NotificationsCard />
      {nothing && loading && state.note === "" ? <Loading /> : null}
      {nothing && !loading && state.note === "" ? (
        <EmptyState
          icon="circle-check"
          text="Agents that need an answer from you, in any project, show up here."
          title="Nothing needs you"
        />
      ) : null}
      {liveAsks.length + liveWaiting.length === 0 ? null : (
        <Section inset={MARK_ROW_INSET}>
          {rows(liveAsks)}
          {liveWaiting.map((line) => (
            <AgentRow key={line.session.session.sessionId} line={line} now={now} />
          ))}
        </Section>
      )}
      {home.away.map(({ environment, asks, waiting }) => (
        <LastSeen environment={environment} key={environment.environmentId} now={now}>
          {[
            ...rows(asks, true),
            ...waiting.map((line) => <AgentRow key={line.session.session.sessionId} line={line} now={now} old />),
          ]}
        </LastSeen>
      ))}
    </Screen>
  )
}
