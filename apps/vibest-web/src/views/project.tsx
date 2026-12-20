import { Link } from "@tanstack/react-router"
import {
  type AgentCard,
  firstBranch,
  isClosedIssue,
  ISSUE_ORDER,
  issueLabel,
  openIssueCount,
  type VibestIssueStatus,
} from "@vibest/state/project-focus"
import type { ProjectGroup, ProjectMember } from "@vibest/state/project-groups"
import { relativeTime, type SessionReply, shownStatus, type VibestSession } from "@vibest/state/vibest-model"
import {
  Chip,
  Fold,
  Glyph,
  Inline,
  List,
  ListRow,
  Page,
  SegmentedControl,
  SegmentedControlItem,
  Stack,
  Text,
  Tile,
} from "@vibest/ui"
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotDashedIcon,
  CircleDotIcon,
  CircleIcon,
  CircleXIcon,
  LayersIcon,
  MonitorIcon,
  UsersIcon,
} from "lucide-react"
import { useEffect } from "react"

import { useLive } from "../app.tsx"
import { EmptyState, MachineChip, NotFound, Overview, StatusWord } from "./common.tsx"
import {
  memberOn,
  type PlacedIssue,
  type ProjectPlace,
  projectLink,
  rememberProject,
  useGroup,
  useProjectData,
} from "./project-data.ts"

export type ProjectTab = "overview" | "agents" | "issues"

const SNIPPET = 160

const snippet = (text: string): string => {
  const line = text.replace(/\s+/g, " ").trim()

  return line.length > SNIPPET ? `${line.slice(0, SNIPPET - 1)}…` : line
}

export const latestReply = (session: VibestSession["session"], live: SessionReply | undefined): string | null => {
  const last = session.execution
  const fromSnapshot = last !== null && last.summary.trim() !== "" ? last : null

  if (live && (fromSnapshot === null || live.reply.created > (fromSnapshot.endedAt ?? 0))) return live.reply.reply

  return fromSnapshot?.summary ?? null
}

const ISSUE_ICON = {
  backlog: { icon: CircleDashedIcon, tone: "muted" },
  todo: { icon: CircleIcon, tone: "muted" },
  in_progress: { icon: CircleDotIcon, tone: "success" },
  in_review: { icon: CircleDotDashedIcon, tone: "info" },
  blocked: { icon: CircleAlertIcon, tone: "destructive" },
  done: { icon: CircleCheckIcon, tone: "muted" },
  canceled: { icon: CircleXIcon, tone: "muted" },
} as const satisfies Record<VibestIssueStatus, { icon: typeof CircleIcon; tone: string }>

export function IssueIcon({ status }: { status: VibestIssueStatus }) {
  return <Glyph icon={ISSUE_ICON[status].icon} label={issueLabel(status)} tone={ISSUE_ICON[status].tone} />
}

const tabLink = (member: ProjectMember, tab: "agents" | "issues") => {
  const link = projectLink(member)

  return <Link params={{ ...link.params, tab }} search={link.search} to="/p/$project/$tab" />
}

const STATE_WORD: Partial<Record<VibestSession["session"]["state"], string>> = {
  stopped: "Stopped",
  archived: "Archived",
}

export const stateWord = (state: VibestSession["session"]["state"]): string | null => STATE_WORD[state] ?? null

export function AgentTile({
  card,
  member,
  issuesOn,
  now,
}: {
  card: AgentCard
  member: ProjectMember
  issuesOn: (issueId: string) => ProjectMember
  now: number
}) {
  const s = card.session

  const reply = useLive((state) =>
    state.replies.findLast((r) => r.sessionId === s.session.sessionId && r.environmentId === s.session.environmentId),
  )

  const latest = latestReply(s.session, reply)
  const branch = firstBranch(s.branch)
  const placed = card.issues.length > 0 || branch !== "" || card.startedBy !== null || !s.local

  return (
    <Tile>
      <Inline gap="sm" justify="between" wrap>
        <Inline gap="sm">
          <Text render={agentLink(member, s.session.sessionId)} truncate weight="medium">
            {s.session.title}
          </Text>
          <Text size="xs" tone="muted">
            {s.session.harness}
          </Text>
          {card.role === null ? null : (
            <Text size="xs" tone="muted">
              {card.role}
            </Text>
          )}
        </Inline>
        <Inline gap="sm">
          {stateWord(s.session.state) ?? <StatusWord status={shownStatus(s)} />}
          <Text size="xs" tone="muted">
            {relativeTime(s.session.activeAt, now)}
          </Text>
        </Inline>
      </Inline>
      {placed ? (
        <Inline gap="sm" wrap>
          {card.issues.map((issue) => (
            <Chip key={issue.issueId} render={issueLink(issuesOn(issue.issueId), issue.issueId)}>
              <IssueIcon status={issue.status} />
              I-{issue.number}
            </Chip>
          ))}
          {branch === "" ? null : (
            <Text size="xs" tone="muted" truncate>
              {branch}
            </Text>
          )}
          {card.startedBy === null ? null : (
            <Text size="xs" tone="muted">
              from {card.startedBy}
            </Text>
          )}
          {s.local ? null : <Chip>{member.label ?? s.session.environmentId}</Chip>}
        </Inline>
      ) : null}
      {latest === null ? null : (
        <Text size="xs" tone="muted" truncate>
          {snippet(latest)}
        </Text>
      )}
    </Tile>
  )
}

function AgentsTab({ place }: { place: ProjectPlace }) {
  const { group } = place
  const { cards, issues } = useProjectData(place)
  const now = Date.now()

  const issuesOn = (issueId: string) =>
    memberOn(group, issues.find((i) => i.issueId === issueId)?.environmentId ?? place.member.environmentId)

  const tiles = (list: readonly AgentCard[]) =>
    list.map((card) => (
      <AgentTile
        card={card}
        issuesOn={issuesOn}
        key={card.session.session.sessionId}
        member={memberOn(group, card.session.session.environmentId)}
        now={now}
      />
    ))

  if (cards.active.length + cards.finished.length === 0)
    return <EmptyState description="Agents started in this project show up here." icon={UsersIcon} title="No agents" />

  const folding = cards.active.length > 0 && cards.finished.length > 1

  return (
    <Stack gap="sm">
      {tiles(cards.active)}
      {folding ? (
        <Fold label={`${cards.finished.length} finished`}>{<Stack gap="sm">{tiles(cards.finished)}</Stack>}</Fold>
      ) : (
        tiles(cards.finished)
      )}
    </Stack>
  )
}

export const agentLink = (member: ProjectMember, sessionId: string) => {
  const link = projectLink(member)

  return <Link params={{ ...link.params, sessionId }} search={link.search} to="/p/$project/agents/$sessionId" />
}

export const issueLink = (member: ProjectMember, issueId: string) => {
  const link = projectLink(member)

  return <Link params={{ ...link.params, issueId }} search={link.search} to="/p/$project/issues/$issueId" />
}

function IssueRows({ issues, group }: { issues: readonly PlacedIssue[]; group: ProjectGroup }) {
  return (
    <List>
      {issues.map((issue) => (
        <ListRow key={issue.issueId} render={issueLink(memberOn(group, issue.environmentId), issue.issueId)}>
          <IssueIcon status={issue.status} />
          <Text nowrap tone="muted">
            I-{issue.number}
          </Text>
          <Text truncate>{issue.title}</Text>
          <MachineChip environmentId={issue.environmentId} group={group} />
        </ListRow>
      ))}
    </List>
  )
}

const byStatus = (issues: readonly PlacedIssue[], closed: boolean) =>
  ISSUE_ORDER.filter((status) => isClosedIssue(status) === closed)
    .map((status) => ({ status, issues: issues.filter((i) => i.status === status) }))
    .filter((section) => section.issues.length > 0)

function IssuesTab({ place }: { place: ProjectPlace }) {
  const { group } = place
  const { issues, loading } = useProjectData(place)

  if (loading) return <Text tone="muted">Loading…</Text>

  if (issues.length === 0)
    return (
      <EmptyState description="Issues filed in this project show up here." icon={CircleDotIcon} title="No issues" />
    )

  const closed = byStatus(issues, true)
  const closedCount = issues.length - openIssueCount(issues)

  return (
    <Stack gap="md">
      {byStatus(issues, false).map(({ status, issues }) => (
        <Stack gap="xs" key={status}>
          <Inline gap="sm">
            <IssueIcon status={status} />
            <Text size="xs" tone="muted" weight="medium">
              {issueLabel(status)} {issues.length}
            </Text>
          </Inline>
          <IssueRows group={group} issues={issues} />
        </Stack>
      ))}
      {closedCount > 0 ? (
        <Fold label={`${closedCount} closed`}>
          <IssueRows group={group} issues={closed.flatMap((section) => section.issues)} />
        </Fold>
      ) : null}
    </Stack>
  )
}

export function ProjectTabs({ projectId, environmentId }: { projectId: string; environmentId?: string }) {
  const found = useGroup(projectId, environmentId)
  const data = useProjectData(found)

  if (!found) return null

  const link = projectLink(found.member)

  return (
    <SegmentedControl aria-label="Project sections" render={<nav />} size="sm">
      <SegmentedControlItem render={<Link activeOptions={{ exact: true }} to="/p/$project" {...link} />}>
        <MonitorIcon />
        Overview
      </SegmentedControlItem>
      <SegmentedControlItem render={tabLink(found.member, "agents")}>
        <LayersIcon />
        Agents
        <Text size="xs" tone="muted">
          {data.cards.active.length + data.cards.finished.length}
        </Text>
      </SegmentedControlItem>
      <SegmentedControlItem render={tabLink(found.member, "issues")}>
        <CircleCheckIcon />
        Issues
        <Text size="xs" tone="muted">
          {openIssueCount(data.issues)}
        </Text>
      </SegmentedControlItem>
    </SegmentedControl>
  )
}

function Jumps({ place }: { place: ProjectPlace }) {
  const { member } = place
  const { focus, issues } = useProjectData(place)
  const open = openIssueCount(issues)

  return (
    <>
      {focus.working.length > 0 ? (
        <Text render={tabLink(member, "agents")} size="xs" tone="muted">
          {focus.working.length} working
        </Text>
      ) : null}
      {focus.working.length > 0 && open > 0 ? (
        <Text size="xs" tone="muted">
          ·
        </Text>
      ) : null}
      {open > 0 ? (
        <Text render={tabLink(member, "issues")} size="xs" tone="muted">
          {open === 1 ? "1 open issue" : `${open} open issues`}
        </Text>
      ) : null}
    </>
  )
}

export function ProjectView({
  projectId,
  environmentId,
  tab,
  focusId,
}: {
  projectId: string
  environmentId?: string
  tab: ProjectTab
  focusId?: string
}) {
  const found = useGroup(projectId, environmentId)
  const note = useLive((s) => s.note)
  const data = useProjectData(found)

  useEffect(() => {
    if (found) rememberProject(projectId)
  }, [found, projectId])

  if (!found) return note === "" ? <NotFound /> : null

  return (
    <Page>
      {tab === "agents" ? <AgentsTab place={found} /> : null}
      {tab === "issues" ? <IssuesTab place={found} /> : null}
      {tab === "overview" ? (
        <Overview
          data={data}
          jumps={<Jumps place={found} />}
          group={found.group}
          {...(focusId !== undefined && { focusId })}
        />
      ) : null}
    </Page>
  )
}
