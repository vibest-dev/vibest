import { Link } from "@tanstack/react-router"
import {
  type AgentCard,
  firstBranch,
  isClosedIssue,
  ISSUE_ORDER,
  issueLabel,
  openIssueCount,
  type VibestIssue,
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
  TileLink,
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
import { EmptyState, NotFound, Overview, StatusWord } from "./common.tsx"
import { projectLink, rememberProject, useGroup, useProjectData } from "./project-data.ts"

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

function AgentTile({ card, member, now }: { card: AgentCard; member: ProjectMember; now: number }) {
  const s = card.session

  const reply = useLive((state) =>
    state.replies.findLast((r) => r.sessionId === s.session.sessionId && r.environmentId === s.session.environmentId),
  )

  const latest = latestReply(s.session, reply)
  const branch = firstBranch(s.branch)
  const placed = card.issues.length > 0 || branch !== "" || card.startedBy !== null || !s.local

  return (
    <Tile>
      <Inline gap="sm" justify="between">
        <Inline gap="sm">
          <TileLink
            render={
              <Link
                params={{ ...projectLink(member).params, session: s.session.sessionId }}
                search={projectLink(member).search}
                to="/p/$project/agents/$session"
              />
            }
          >
            {s.session.title}
          </TileLink>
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
          <StatusWord status={shownStatus(s)} />
          <Text size="xs" tone="muted">
            {relativeTime(s.session.activeAt, now)}
          </Text>
        </Inline>
      </Inline>
      {placed ? (
        <Inline gap="sm" wrap>
          {card.issues.map((issue) => (
            <Chip key={issue.issueId} render={tabLink(member, "issues")}>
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

function AgentsTab({ group }: { group: ProjectGroup }) {
  const { cards } = useProjectData(group)
  const now = Date.now()

  const memberOf = (card: AgentCard) =>
    group.members.find((m) => m.environmentId === card.session.session.environmentId) ?? group.members[0]!

  const tiles = (list: readonly AgentCard[]) =>
    list.map((card) => <AgentTile card={card} key={card.session.session.sessionId} member={memberOf(card)} now={now} />)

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

function IssueRows({ issues }: { issues: readonly VibestIssue[] }) {
  return (
    <List>
      {issues.map((issue) => (
        <ListRow key={issue.issueId}>
          <IssueIcon status={issue.status} />
          <Text tone="muted">I-{issue.number}</Text>
          <Text truncate>{issue.title}</Text>
        </ListRow>
      ))}
    </List>
  )
}

const byStatus = (issues: readonly VibestIssue[], closed: boolean) =>
  ISSUE_ORDER.filter((status) => isClosedIssue(status) === closed)
    .map((status) => ({ status, issues: issues.filter((i) => i.status === status) }))
    .filter((section) => section.issues.length > 0)

function IssuesTab({ group }: { group: ProjectGroup }) {
  const { issues, loading } = useProjectData(group)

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
          <IssueRows issues={issues} />
        </Stack>
      ))}
      {closedCount > 0 ? (
        <Fold label={`${closedCount} closed`}>
          <IssueRows issues={closed.flatMap((section) => section.issues)} />
        </Fold>
      ) : null}
    </Stack>
  )
}

export function ProjectTabs({ projectId, environmentId }: { projectId: string; environmentId?: string }) {
  const found = useGroup(projectId, environmentId)
  const data = useProjectData(found?.group ?? null)

  if (!found) return null

  const link = projectLink(found.member)

  return (
    <SegmentedControl aria-label="Project sections" render={<nav />}>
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

function Jumps({ group, member }: { group: ProjectGroup; member: ProjectMember }) {
  const { focus, issues } = useProjectData(group)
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
  const data = useProjectData(found?.group ?? null)

  useEffect(() => {
    if (found) rememberProject(projectId)
  }, [found, projectId])

  if (!found) return note === "" ? <NotFound /> : null

  const { group, member } = found

  return (
    <Page width="narrow">
      {tab === "agents" ? <AgentsTab group={group} /> : null}
      {tab === "issues" ? <IssuesTab group={group} /> : null}
      {tab === "overview" ? (
        <Overview
          data={data}
          jumps={<Jumps group={group} member={member} />}
          {...(focusId !== undefined && { focusId })}
        />
      ) : null}
    </Page>
  )
}
