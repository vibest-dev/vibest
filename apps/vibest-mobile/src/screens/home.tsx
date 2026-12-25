import { useLive } from "@vibest/app-api/context"
import { CONNECTING } from "@vibest/app-api/live"
import { useGroups, useOpenAttention } from "@vibest/app-api/project-data"
import { ago } from "@vibest/state/automations"
import { useRouter } from "expo-router"
import { useMemo, useState } from "react"

import { AgentRow } from "../agent-row.tsx"
import { computerLook } from "../computer-state.ts"
import { ComputerStrip } from "../computer-strip.tsx"
import { useComputers } from "../computers.ts"
import { HeaderActions } from "../header-actions"
import { type AgentLine, homeOf } from "../home.ts"
import { ICONS } from "../icon.tsx"
import { useNow } from "../now.ts"
import { IOS } from "../platform.ts"
import { useRefresh } from "../refresh.ts"
import { newAgentHref, SETTINGS } from "../routes.ts"
import { Button, Callout, EmptyState, ListRow, Loading, MARK_ROW_INSET, Screen, Section, StaleBanner } from "../ui.tsx"
import { AskRow } from "./attention.tsx"
import { ADD_PROJECT } from "./projects.tsx"

const FEW = 5

export function HomeScreen() {
  const router = useRouter()
  const state = useLive((each) => each)
  const groups = useGroups()
  const { open } = useOpenAttention()
  const { lastAnswer } = useComputers()
  const refresh = useRefresh()
  const now = useNow()
  const [all, setAll] = useState(false)
  const home = useMemo(() => homeOf(state, groups, open), [state, groups, open])
  const start = () => router.push(newAgentHref())

  const rows = (lines: readonly AgentLine[], old = false) =>
    lines.map((line) => <AgentRow key={line.session.session.sessionId} line={line} now={now} old={old} />)

  const nothing = state.sessions.length === 0
  const calm = !nothing && state.note === "" && home.needsYou.length + home.loose.length === 0

  return (
    <>
      <HeaderActions
        left={{ label: "Settings", icon: ICONS.settings, onPress: () => router.push(SETTINGS) }}
        right={IOS ? { label: "New agent", icon: ICONS.add, onPress: start } : undefined}
      />
      <Screen fab={{ icon: ICONS.add, label: "New agent", onPress: start }} onRefresh={refresh}>
        <ComputerStrip />
        <StaleBanner />
        {nothing && state.note === CONNECTING ? <Loading label="Connecting" /> : null}
        {nothing && state.note === "" ? (
          <EmptyState
            icon={ICONS.agents}
            text={
              state.projects.length === 0
                ? ADD_PROJECT
                : "Give an agent its first task. It works on your computer, and you follow it from here."
            }
            title={state.projects.length === 0 ? "No projects yet" : "No agents yet"}
          >
            {state.projects.length === 0 ? null : (
              <Button icon={ICONS.add} onPress={start}>
                New agent
              </Button>
            )}
          </EmptyState>
        ) : null}
        {calm ? <Callout icon={ICONS.answered} title="Nothing needs you" tone="done" /> : null}
        {home.needsYou.length + home.loose.length === 0 ? null : (
          <Section inset={MARK_ROW_INSET} title="Needs you">
            {home.loose.map((item) => (
              <AskRow item={item} key={item.ask.attentionId} now={now} />
            ))}
            {rows(home.needsYou)}
          </Section>
        )}
        {home.working.length === 0 ? null : (
          <Section inset={MARK_ROW_INSET} title="Working">
            {rows(home.working)}
          </Section>
        )}
        {home.finished.length === 0 ? null : (
          <Section inset={MARK_ROW_INSET} title="Finished">
            {rows(home.finished)}
          </Section>
        )}
        {home.earlier.length === 0 ? null : (
          <Section inset={MARK_ROW_INSET} title="Earlier">
            {rows(all ? home.earlier : home.earlier.slice(0, FEW))}
            {all || home.earlier.length <= FEW ? null : (
              <ListRow onPress={() => setAll(true)} title={`Show ${home.earlier.length - FEW} more`} />
            )}
          </Section>
        )}
        {home.away.map(({ environment, agents }) => {
          const seen = lastAnswer(environment.environmentId)
          const { text } = computerLook(environment.status)

          return (
            <Section
              footer={seen === null ? text : `${text}. Last seen ${ago(seen, now)}.`}
              inset={MARK_ROW_INSET}
              key={environment.environmentId}
              title={environment.name}
            >
              {rows(agents.slice(0, FEW), true)}
            </Section>
          )
        })}
      </Screen>
    </>
  )
}
