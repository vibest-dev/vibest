import { useLive } from "@vibest/app-api/context"
import { type PlacedIssue, type ProjectPlace, useGroup, useProjectGroupData } from "@vibest/app-api/project-data"
import { ISSUE_ORDER, issueLabel } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { isDisconnected, relativeTime, sessionKey } from "@vibest/state/vibest-model"
import { useRouter } from "expo-router"
import { useState } from "react"
import { StyleSheet, View } from "react-native"

import { AgentRow } from "../agent-row.tsx"
import { useEnded } from "../ended.ts"
import { HeaderActions } from "../header-actions"
import { askKey, stoppedFinishedIn } from "../home.ts"
import { ProjectMark, StatusDot, TILE_LG } from "../marks.tsx"
import { Nothing } from "../nothing.tsx"
import { useNow } from "../now.ts"
import { IOS } from "../platform.ts"
import { ProjectAgents, whereOf } from "../project-agents.tsx"
import { useRefresh } from "../refresh.ts"
import { issueHref, newAgentHref } from "../routes.ts"
import { space, type ToneName } from "../theme.ts"
import {
  Button,
  EmptyState,
  ICON_ROW_INSET,
  ListRow,
  Loading,
  MARK_ROW_INSET,
  Screen,
  Section,
  Segment,
  StaleBanner,
  Txt,
  useSome,
} from "../ui.tsx"
import { useHome } from "../use-home.ts"
import { AskRow } from "./attention.tsx"
import { computersOf } from "./projects.tsx"

export const ISSUE_TONE: Readonly<Record<(typeof ISSUE_ORDER)[number], ToneName>> = {
  in_review: "needs-you",
  blocked: "error",
  in_progress: "working",
  todo: "idle",
  backlog: "idle",
  done: "done",
  canceled: "idle",
}

const FEW = 20

const FEW_EARLIER = 5

const computersIn = ({ members }: ProjectGroup): readonly string[] => members.map(({ environmentId }) => environmentId)

function Agents({ place, onStart, connected }: { place: ProjectPlace; onStart: () => void; connected: boolean }) {
  const { state, home } = useHome()
  const now = useNow()
  const { group } = place
  const stopped = stoppedFinishedIn(group, home)
  const ended = useEnded([group], home.stoppedFinished)
  const liveIds = new Set(group.sessions.map(({ session }) => sessionKey(session)))
  const loose = home.asks.filter((item) => item.group.key === group.key && !liveIds.has(askKey(item.ask)))
  const asking = new Set(loose.map((item) => askKey(item.ask)))
  const over = ended.lines.filter(({ session }) => !asking.has(sessionKey(session.session)))
  const [earlier, moreEarlier] = useSome(over, FEW_EARLIER)

  if (group.sessions.length + stopped.length + over.length + loose.length === 0) {
    return (
      <Nothing
        computers={computersIn(group)}
        icon="layers"
        loading={ended.loading}
        missing={ended.missing}
        what="Agents"
      >
        <EmptyState icon="layers" text="Give an agent its first task in this project." title="No agents yet">
          <Button disabled={!connected} icon="plus" onPress={onStart}>
            New agent
          </Button>
        </EmptyState>
      </Nothing>
    )
  }

  return (
    <>
      {loose.length === 0 ? null : (
        <Section inset={MARK_ROW_INSET} title="Needs you">
          {loose.map((item) => (
            <AskRow item={item} key={item.ask.attentionId} now={now} />
          ))}
        </Section>
      )}
      {group.sessions.length + stopped.length === 0 ? null : <ProjectAgents few={FEW} group={group} />}
      {over.length === 0 ? null : (
        <Section inset={MARK_ROW_INSET} title="Earlier">
          {earlier.map((line) => (
            <AgentRow
              key={sessionKey(line.session.session)}
              line={{ ...line, place: whereOf(state, line.session) ?? group.label }}
              now={now}
              place={group.members.length > 1}
            />
          ))}
          {moreEarlier}
        </Section>
      )}
    </>
  )
}

function IssueSection({ title, issues, now }: { title: string; issues: readonly PlacedIssue[]; now: number }) {
  const router = useRouter()
  const [some, more] = useSome(issues, FEW)

  return (
    <Section inset={ICON_ROW_INSET} title={title}>
      {some.map((issue) => (
        <ListRow
          chevron
          detail={relativeTime(issue.updatedAt, now)}
          key={issue.issueId}
          label={issue.title}
          leading={
            <View style={styles.dot}>
              <StatusDot size={10} tone={ISSUE_TONE[issue.status]} />
            </View>
          }
          onPress={() => router.push(issueHref(issue.environmentId, issue.projectId, issue.issueId))}
          subtitle={`I-${issue.number}`}
          testID={`issue-${issue.number}`}
          title={issue.title}
        />
      ))}
      {more}
    </Section>
  )
}

const SECTIONS = ISSUE_ORDER.map(issueLabel)

function Issues({ place }: { place: ProjectPlace }) {
  const { issues, loading, missing } = useProjectGroupData(place)
  const now = useNow()

  if (issues.length === 0) {
    return (
      <Nothing
        computers={computersIn(place.group)}
        icon="circle-check"
        loading={loading}
        missing={missing}
        what="Issues"
      >
        <EmptyState icon="circle-check" text="Issues filed in this project show up here." title="No issues yet" />
      </Nothing>
    )
  }

  const newest = [...issues].sort((a, b) => b.updatedAt - a.updatedAt)

  return SECTIONS.map((title) => {
    const listed = newest.filter(({ status }) => issueLabel(status) === title)

    return listed.length === 0 ? null : <IssueSection issues={listed} key={title} now={now} title={title} />
  })
}

const TABS = [
  { id: "agents", label: "Agents" },
  { id: "issues", label: "Issues" },
]

export function ProjectScreen({ projectId, environmentId }: { projectId: string; environmentId: string }) {
  const router = useRouter()
  const state = useLive((each) => each)
  const found = useGroup(projectId, environmentId)
  const refresh = useRefresh("lists", "attention", "issues", "ended")
  const [tab, setTab] = useState("agents")

  if (found === null) {
    return (
      <Screen>
        <StaleBanner environmentId={environmentId} />
        {state.projects.length === 0 ? <Loading /> : <EmptyState icon="folder" title="Project not found" />}
      </Screen>
    )
  }

  const { group } = found
  const place = computersOf(state, group)
  const connected = group.members.some(({ environmentId: id }) => !isDisconnected(state, id))
  const start = () => router.push(newAgentHref({ environmentId, projectId }))

  return (
    <>
      {IOS ? (
        <HeaderActions right={{ label: "New agent", icon: "plus", onPress: start, disabled: !connected }} />
      ) : null}
      <Screen
        fab={tab === "agents" ? { icon: "plus", label: "New agent", onPress: start, disabled: !connected } : undefined}
        onRefresh={refresh}
      >
        {group.members.map((member) => (
          <StaleBanner environmentId={member.environmentId} key={member.environmentId} />
        ))}
        <View style={styles.head}>
          <View style={styles.markSlot}>
            <ProjectMark name={group.label} size={TILE_LG} />
          </View>
          <View style={styles.fill}>
            <Txt accessibilityRole="header" kind="title" numberOfLines={2}>
              {group.label}
            </Txt>
            <Txt kind="small" numberOfLines={2}>
              {place === "" ? found.member.project.project.directory : place}
            </Txt>
          </View>
        </View>
        <Segment onChange={setTab} options={TABS} value={tab} />
        {tab === "agents" ? <Agents connected={connected} onStart={start} place={found} /> : <Issues place={found} />}
      </Screen>
    </>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  head: { flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.xs },
  markSlot: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  dot: { width: 28, alignItems: "center" },
})
