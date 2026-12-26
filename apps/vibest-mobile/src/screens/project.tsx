import { useLive } from "@vibest/app-api/context"
import { type PlacedIssue, type ProjectPlace, useGroup, useProjectGroupData } from "@vibest/app-api/project-data"
import { isClosedIssue, ISSUE_ORDER, issueLabel } from "@vibest/state/project-focus"
import { type AgentRow as TreeRow, type ProjectGroup } from "@vibest/state/project-groups"
import { agentInbox, inboxRank } from "@vibest/state/project-status"
import {
  environmentPlace,
  relativeTime,
  sessionKey,
  type VibestSession,
  type VibestState,
} from "@vibest/state/vibest-model"
import { useRouter } from "expo-router"
import { useMemo, useState } from "react"
import { StyleSheet, View } from "react-native"

import { AgentRow } from "../agent-row.tsx"
import { useEnded } from "../ended.ts"
import { HeaderActions } from "../header-actions"
import { ICONS } from "../icon.tsx"
import { ProjectMark, StatusDot } from "../marks.tsx"
import { Nothing } from "../nothing.tsx"
import { useNow } from "../now.ts"
import { IOS } from "../platform.ts"
import { useRefresh } from "../refresh.ts"
import { issueHref, newAgentHref } from "../routes.ts"
import { space, type ToneName, useTheme } from "../theme.ts"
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
import { useLineText } from "../use-home.ts"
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

const MAX_DEPTH = 3

const FEW = 20

const FEW_EARLIER = 5

const treeOf = (group: ProjectGroup): readonly TreeRow[] => {
  const helpers = new Map<string, VibestSession[]>()

  for (const each of [...group.sessions].sort(byUrgency)) {
    const key = `${each.session.environmentId}:${each.parent}`
    const known = helpers.get(key)

    if (known === undefined) helpers.set(key, [each])
    else known.push(each)
  }

  const under = (session: VibestSession, depth: number): readonly TreeRow[] => [
    { session, depth: Math.min(depth, MAX_DEPTH) },
    ...(helpers.get(sessionKey(session.session)) ?? []).flatMap((each) => under(each, depth + 1)),
  ]

  return [...group.tops].sort(byUrgency).flatMap((top) => under(top, 0))
}

const whereOf = (state: VibestState, { session }: VibestSession): string | null =>
  environmentPlace(state, session.environmentId).label

const computersIn = ({ members }: ProjectGroup): readonly string[] => members.map(({ environmentId }) => environmentId)

function Agents({ place, onStart }: { place: ProjectPlace; onStart: () => void }) {
  const state = useLive((each) => each)
  const textOf = useLineText()
  const now = useNow()
  const { group } = place
  const rows = useMemo(() => treeOf(group), [group])
  const [some, more] = useSome(rows, FEW)

  const ended = useEnded([group])
  const [earlier, moreEarlier] = useSome(ended.lines, FEW_EARLIER)
  const several = group.members.length > 1

  if (rows.length + ended.lines.length === 0) {
    return (
      <Nothing
        computers={computersIn(group)}
        icon={ICONS.agents}
        loading={ended.loading}
        missing={ended.missing}
        what="Agents"
      >
        <EmptyState icon={ICONS.agents} text="Give an agent its first task in this project." title="No agents yet">
          <Button icon={ICONS.add} onPress={onStart}>
            New agent
          </Button>
        </EmptyState>
      </Nothing>
    )
  }

  return (
    <>
      {rows.length === 0 ? null : (
        <Section inset={MARK_ROW_INSET}>
          {some.map(({ session, depth }) => {
            const line = {
              session,
              text: textOf(session),
              place: whereOf(state, session) ?? group.label,
              helpers: 0,
            }

            return <AgentRow depth={depth} key={sessionKey(session.session)} line={line} now={now} place={several} />
          })}
          {more}
        </Section>
      )}
      {ended.lines.length === 0 ? null : (
        <Section inset={MARK_ROW_INSET} title="Earlier">
          {earlier.map((line) => (
            <AgentRow
              key={sessionKey(line.session.session)}
              line={{ ...line, place: whereOf(state, line.session) ?? group.label }}
              now={now}
              place={several}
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

const sectionOf = (status: PlacedIssue["status"]): string => (isClosedIssue(status) ? "Closed" : issueLabel(status))

const SECTIONS = [...new Set(ISSUE_ORDER.map(sectionOf))]

function Issues({ place }: { place: ProjectPlace }) {
  const { issues, loading, missing } = useProjectGroupData(place)
  const now = useNow()

  if (issues.length === 0) {
    return (
      <Nothing
        computers={computersIn(place.group)}
        icon={ICONS.issue}
        loading={loading}
        missing={missing}
        what="Issues"
      >
        <EmptyState icon={ICONS.issue} text="Issues filed in this project show up here." title="No issues yet" />
      </Nothing>
    )
  }

  const newest = [...issues].sort((a, b) => b.updatedAt - a.updatedAt)

  return SECTIONS.map((title) => {
    const listed = newest.filter(({ status }) => sectionOf(status) === title)

    return listed.length === 0 ? null : <IssueSection issues={listed} key={title} now={now} title={title} />
  })
}

const TABS = [
  { id: "agents", label: "Agents" },
  { id: "issues", label: "Issues" },
]

export function ProjectScreen({ projectId, environmentId }: { projectId: string; environmentId: string }) {
  const theme = useTheme()
  const router = useRouter()
  const state = useLive((each) => each)
  const found = useGroup(projectId, environmentId)
  const refresh = useRefresh("lists", "attention", "issues", "ended")
  const [tab, setTab] = useState("agents")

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
      {IOS ? <HeaderActions right={{ label: "New agent", icon: ICONS.add, onPress: start }} /> : null}
      <Screen
        fab={tab === "agents" ? { icon: ICONS.add, label: "New agent", onPress: start } : undefined}
        onRefresh={refresh}
      >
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
    </>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  head: { flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.xs },
  dot: { width: 28, alignItems: "center" },
})
