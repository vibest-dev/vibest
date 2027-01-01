import { useRouter } from "expo-router"

import { AgentRow } from "../agent-row.tsx"
import { AgentSearch } from "../agent-search.tsx"
import { ComputerStrip } from "../computer-strip.tsx"
import { useDemoExit } from "../demo-mark.tsx"
import { HeaderActions } from "../header-actions"
import type { AgentLine, NeedsYouItem } from "../home.ts"
import { LastSeen } from "../last-seen-section.tsx"
import { useNow } from "../now.ts"
import { IOS } from "../platform.ts"
import { useRefresh } from "../refresh.ts"
import { newAgentHref, SETTINGS } from "../routes.ts"
import { useSearch } from "../search.ts"
import { Button, EmptyState, MARK_ROW_INSET, Screen, Section, StaleBanner, useSome } from "../ui.tsx"
import { useHome } from "../use-home.ts"
import { AskRow } from "./attention.tsx"
import { ADD_PROJECT } from "./projects.tsx"

const FEW = 5

function Overview({ now, onStart, connected }: { now: number; onStart: () => void; connected: boolean }) {
  const { state, home, loading, endedLoading } = useHome()
  const [finished, moreFinished] = useSome(home.finished, FEW)
  const [earlier, moreEarlier] = useSome(home.earlier, FEW)

  const rows = (lines: readonly AgentLine[], old = false) =>
    lines.map((line) => <AgentRow key={line.session.session.sessionId} line={line} now={now} old={old} />)

  const needsRows = (items: readonly NeedsYouItem[], old = false) =>
    items.map((entry) =>
      entry.kind === "ask" ? (
        <AskRow item={entry.item} key={entry.item.ask.attentionId} now={now} old={old} />
      ) : (
        <AgentRow key={entry.line.session.session.sessionId} line={entry.line} now={now} old={old} />
      ),
    )

  const asked = home.needsYou.length > 0

  const empty =
    state.note === "" &&
    !loading &&
    !endedLoading &&
    !asked &&
    state.sessions.length === 0 &&
    home.finished.length === 0 &&
    home.asks.length === 0 &&
    home.stoppedFinished.length === 0

  return (
    <>
      {empty ? (
        <EmptyState
          icon="layers"
          text={
            state.projects.length === 0
              ? ADD_PROJECT
              : "Give an agent its first task. It works there, and you follow it from here."
          }
          title={state.projects.length === 0 ? "No projects yet" : "No agents yet"}
        >
          {state.projects.length === 0 ? null : (
            <Button disabled={!connected} icon="plus" onPress={onStart}>
              New agent
            </Button>
          )}
        </EmptyState>
      ) : null}
      {asked ? (
        <Section inset={MARK_ROW_INSET} title="Needs you">
          {needsRows(home.needsYou)}
        </Section>
      ) : null}
      {home.working.length === 0 ? null : (
        <Section inset={MARK_ROW_INSET} title="Working">
          {rows(home.working)}
        </Section>
      )}
      {home.finished.length === 0 ? null : (
        <Section inset={MARK_ROW_INSET} title="Finished">
          {rows(finished)}
          {moreFinished}
        </Section>
      )}
      {home.earlier.length === 0 ? null : (
        <Section inset={MARK_ROW_INSET} title="Earlier">
          {rows(earlier)}
          {moreEarlier}
        </Section>
      )}
      {home.away.map(({ environment, needsYou, finished, agents }) => (
        <LastSeen environment={environment} key={environment.environmentId} now={now}>
          {[...needsRows(needsYou, true), ...rows(finished, true), ...rows(agents.slice(0, FEW), true)]}
        </LastSeen>
      ))}
    </>
  )
}

export function HomeScreen() {
  const router = useRouter()
  const refresh = useRefresh("lists", "attention", "ended")
  const now = useNow()
  const { state, home } = useHome()
  const query = useSearch("Search by name", home.all.length > 1)
  const connected = state.environments.some(({ status }) => status === "connected")
  const start = () => router.push(newAgentHref())

  return (
    <>
      <HeaderActions
        demo={useDemoExit()}
        left={{ label: "Settings", icon: "settings", onPress: () => router.push(SETTINGS) }}
        right={IOS ? { label: "New agent", icon: "plus", onPress: start, disabled: !connected } : undefined}
      />
      <Screen fab={{ icon: "plus", label: "New agent", onPress: start, disabled: !connected }} onRefresh={refresh}>
        {query === "" ? <ComputerStrip /> : null}
        <StaleBanner />
        {query === "" ? (
          <Overview connected={connected} now={now} onStart={start} />
        ) : (
          <AgentSearch now={now} query={query} />
        )}
      </Screen>
    </>
  )
}
