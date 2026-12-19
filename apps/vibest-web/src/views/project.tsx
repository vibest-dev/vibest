import { Link } from "@tanstack/react-router"
import type { AgentCard } from "@vibest/state/project-focus"
import type { ProjectGroup, ProjectMember } from "@vibest/state/project-groups"
import type { SessionReply, VibestSession } from "@vibest/state/vibest-model"
import {
  Card,
  CardAction,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
  Fold,
  Grid,
  Page,
  PageHeader,
  SegmentedControl,
  SegmentedControlItem,
  Stack,
  Text,
} from "@vibest/ui"
import { UsersIcon } from "lucide-react"

import { useLive } from "../app.tsx"
import { EmptyState, FocusSections, NotFound, StatusBadge } from "./common.tsx"
import { projectLink, useGroup, useProjectData } from "./project-data.ts"

export type ProjectTab = "overview" | "agents"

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

function AgentCardView({ card, member }: { card: AgentCard; member: ProjectMember }) {
  const s = card.session

  const reply = useLive((state) =>
    state.replies.findLast((r) => r.sessionId === s.session.sessionId && r.environmentId === s.session.environmentId),
  )

  const latest = latestReply(s.session, reply)

  const meta = [
    s.session.harness,
    s.branch,
    ...card.issues.map((issue) => `I-${issue.number}`),
    ...(member.label === null ? [] : [member.label]),
  ].filter((part) => part !== "")

  return (
    <Card>
      <CardHeader>
        <CardTitle>{s.session.title}</CardTitle>
        <CardDescription>{meta.join(" · ")}</CardDescription>
        <CardAction>
          <StatusBadge session={s} />
        </CardAction>
      </CardHeader>
      <CardPanel>
        <Text tone="muted">{latest === null ? "No reply yet" : `“${snippet(latest)}”`}</Text>
      </CardPanel>
    </Card>
  )
}

function AgentsTab({ group }: { group: ProjectGroup }) {
  const { cards } = useProjectData(group)

  const memberOf = (card: AgentCard) =>
    group.members.find((m) => m.environmentId === card.session.session.environmentId) ?? group.members[0]!

  const grid = (list: readonly AgentCard[]) => (
    <Grid>
      {list.map((card) => (
        <AgentCardView card={card} key={card.session.session.sessionId} member={memberOf(card)} />
      ))}
    </Grid>
  )

  if (cards.active.length + cards.finished.length === 0)
    return <EmptyState description="Agents started in this project show up here." icon={UsersIcon} title="No agents" />

  return (
    <Stack>
      {grid(cards.active)}
      {cards.finished.length > 0 ? (
        <Fold label={`Finished (${cards.finished.length})`}>{grid(cards.finished)}</Fold>
      ) : null}
    </Stack>
  )
}

function OverviewTab({ group, focusId }: { group: ProjectGroup; focusId?: string }) {
  const data = useProjectData(group)

  return (
    <Card>
      <CardHeader>
        <CardDescription>{data.loading ? "Loading…" : data.focus.headline}</CardDescription>
      </CardHeader>
      <CardPanel>
        <FocusSections data={data} {...(focusId !== undefined && { focusId })} />
      </CardPanel>
    </Card>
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

  if (!found)
    return note === "" ? (
      <NotFound />
    ) : (
      <Page>
        <Text tone="muted">{note}</Text>
      </Page>
    )

  const { group, member } = found
  const link = projectLink(member)

  return (
    <Page>
      <PageHeader
        description={[member.project.project.directory, member.label].filter((part) => part !== null).join(" · ")}
        title={group.label}
      />
      <SegmentedControl aria-label="Project sections" render={<nav />}>
        <SegmentedControlItem render={<Link activeOptions={{ exact: true }} to="/p/$project" {...link} />}>
          Overview
        </SegmentedControlItem>
        <SegmentedControlItem
          render={<Link params={{ ...link.params, tab: "agents" }} search={link.search} to="/p/$project/$tab" />}
        >
          Agents
        </SegmentedControlItem>
      </SegmentedControl>
      {tab === "agents" ? (
        <AgentsTab group={group} />
      ) : (
        <OverviewTab group={group} {...(focusId !== undefined && { focusId })} />
      )}
    </Page>
  )
}
