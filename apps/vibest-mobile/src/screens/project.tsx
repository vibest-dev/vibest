import { useLive } from "@vibest/app-api/context"
import { type PlacedIssue, type ProjectPlace, useGroup, useProjectGroupData } from "@vibest/app-api/project-data"
import { isClosedIssue, ISSUE_ORDER, issueLabel } from "@vibest/state/project-focus"
import { type AgentRow as TreeRow, agentTree, type ProjectGroup } from "@vibest/state/project-groups"
import { agentInbox, inboxRank } from "@vibest/state/project-status"
import {
  environmentPlace,
  relativeTime,
  sessionKey,
  type VibestSession,
  type VibestState,
} from "@vibest/state/vibest-model"
import { useNavigation, useRouter } from "expo-router"
import { useEffect, useState } from "react"
import { StyleSheet, View } from "react-native"

import { AgentRow } from "../agent-row.tsx"
import { HeaderActions } from "../header-actions"
import { askKey, lineOf } from "../home.ts"
import { ICONS } from "../icon.tsx"
import { ProjectMark, StatusDot } from "../marks.tsx"
import { useNow } from "../now.ts"
import { useRefresh } from "../refresh.ts"
import { issueHref, newAgentHref } from "../routes.ts"
import { space, type ToneName, useTheme } from "../theme.ts"
import {
  Button,
  EmptyState,
  Fab,
  ICON_ROW_INSET,
  ListRow,
  Loading,
  MARK_ROW_INSET,
  Screen,
  Section,
  Segment,
  StaleBanner,
  Txt,
} from "../ui.tsx"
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

const byUrgency = (a: VibestSession, b: VibestSession): number =>
  inboxRank(agentInbox(a)) - inboxRank(agentInbox(b)) || (b.session.activeAt ?? 0) - (a.session.activeAt ?? 0)

const treeOf = (group: ProjectGroup): readonly TreeRow[] => {
  const sorted = [...group.sessions].sort(byUrgency)

  return [...group.tops]
    .sort(byUrgency)
    .flatMap((session) => [{ session, depth: 0 }, ...agentTree(sorted, session.session, 1)])
}

const whereOf = (state: VibestState, { session }: VibestSession): string | null =>
  environmentPlace(state, session.environmentId).label

function Agents({ place, onStart }: { place: ProjectPlace; onStart: () => void }) {
  const state = useLive((each) => each)
  const { attention } = useProjectGroupData(place)
  const now = useNow()
  const { group } = place
  const asks = new Map(attention.filter((ask) => ask.resolvedAt === null).map((ask) => [askKey(ask), ask]))
  const replies = new Map(state.replies.map((each) => [sessionKey(each), each.reply.reply]))
  const rows = treeOf(group)

  if (rows.length === 0) {
    return (
      <EmptyState icon={ICONS.agents} text="Agents started in this project show up here." title="No agents yet">
        <Button icon={ICONS.add} onPress={onStart}>
          New agent
        </Button>
      </EmptyState>
    )
  }

  const several = group.members.length > 1

  return (
    <Section inset={MARK_ROW_INSET}>
      {rows.map(({ session, depth }) => {
        const key = sessionKey(session.session)

        const line = {
          session,
          text: lineOf(session, asks.get(key), replies.get(key)),
          place: whereOf(state, session) ?? group.label,
          helpers: 0,
        }

        return <AgentRow depth={depth} key={key} line={line} now={now} place={several} />
      })}
    </Section>
  )
}

function Issues({ place }: { place: ProjectPlace }) {
  const router = useRouter()
  const { issues, loading } = useProjectGroupData(place)
  const now = useNow()

  if (loading && issues.length === 0) return <Loading />

  if (issues.length === 0) {
    return <EmptyState icon={ICONS.issue} text="Issues filed in this project show up here." title="No issues yet" />
  }

  const newest = [...issues].sort((a, b) => b.updatedAt - a.updatedAt)

  const row = (issue: PlacedIssue) => (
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
  )

  const closed = newest.filter(({ status }) => isClosedIssue(status))

  return (
    <>
      {ISSUE_ORDER.map((status) => {
        const list = isClosedIssue(status) ? [] : newest.filter((issue) => issue.status === status)

        return list.length === 0 ? null : (
          <Section inset={ICON_ROW_INSET} key={status} title={issueLabel(status)}>
            {list.map(row)}
          </Section>
        )
      })}
      {closed.length === 0 ? null : (
        <Section inset={ICON_ROW_INSET} title="Closed">
          {closed.map(row)}
        </Section>
      )}
    </>
  )
}

const TABS = [
  { id: "agents", label: "Agents" },
  { id: "issues", label: "Issues" },
]

export function ProjectScreen({ projectId, environmentId }: { projectId: string; environmentId: string }) {
  const theme = useTheme()
  const router = useRouter()
  const navigation = useNavigation()
  const state = useLive((each) => each)
  const found = useGroup(projectId, environmentId)
  const refresh = useRefresh()
  const [tab, setTab] = useState("agents")
  const label = found?.group.label

  useEffect(() => {
    if (label !== undefined) navigation.setOptions({ title: label })
  }, [navigation, label])

  if (found === null) {
    return (
      <Screen>
        <StaleBanner environmentId={environmentId} />
        {state.projects.length === 0 ? <Loading /> : <EmptyState icon={ICONS.projects} title="Project not found" />}
      </Screen>
    )
  }

  const { group } = found
  const place = computersOf(state, group)
  const start = () => router.push(newAgentHref({ environmentId, projectId }))

  return (
    <>
      <HeaderActions right={{ label: "New agent", icon: ICONS.add, onPress: start }} />
      <Screen onRefresh={refresh}>
        {group.members.map((member) => (
          <StaleBanner environmentId={member.environmentId} key={member.environmentId} />
        ))}
        <View style={styles.head}>
          <ProjectMark name={group.label} size={48} />
          <View style={styles.fill}>
            <Txt accessibilityRole="header" kind="title" numberOfLines={2}>
              {group.label}
            </Txt>
            <Txt color={theme.mutedForeground} kind="subhead" numberOfLines={2}>
              {place === "" ? found.member.project.project.directory : place}
            </Txt>
          </View>
        </View>
        <Segment onChange={setTab} options={TABS} value={tab} />
        {tab === "agents" ? <Agents onStart={start} place={found} /> : <Issues place={found} />}
      </Screen>
      <Fab icon={ICONS.add} label="New agent" onPress={start} />
    </>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  head: { flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.xs },
  dot: { width: 28, alignItems: "center" },
})
