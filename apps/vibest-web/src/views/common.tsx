import { Link } from "@tanstack/react-router"
import { type AgentStatus } from "@vibest/schema/session"
import { type FocusItem, type VibestAttention, waitsForYou } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { STATUS_TONE, statusLabel } from "@vibest/state/vibest-model"
import {
  type ActionIcon,
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Chip,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  HarnessTile,
  Icon,
  Inline,
  ReplyBox,
  SectionLabel,
  Stack,
  Text,
  ThingTile,
  Tile,
} from "@vibest/ui"
import type * as React from "react"

import type { PlacedIssue, ProjectData } from "./project-data.ts"
import { useAt, useDisconnected, useResolve } from "./project-data.ts"

const TONE = { idle: "muted", working: "info", blocked: "warning", done: "success", unknown: "muted" } as const

export const statusTone = (status: AgentStatus) => (status === "error" ? "destructive" : TONE[STATUS_TONE[status]])

export function StatusWord({ status }: { status: AgentStatus }) {
  return (
    <Text size="xs" tone={statusTone(status)}>
      {statusLabel(status)}
    </Text>
  )
}

export function EmptyState({
  icon,
  title,
  description,
  children,
}: {
  icon: ActionIcon
  title: string
  description?: string
  children?: React.ReactNode
}) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon name={icon} />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {description ? <EmptyDescription>{description}</EmptyDescription> : null}
      </EmptyHeader>
      {children ? <EmptyContent>{children}</EmptyContent> : null}
    </Empty>
  )
}

export function NotFound({
  description = "This page doesn't exist, or its project is not listed.",
}: {
  description?: string
}) {
  return (
    <EmptyState description={description} icon="attention" title="Not found">
      <Button render={<Link to="/" />} variant="outline">
        Back to Home
      </Button>
    </EmptyState>
  )
}

export function MachineChip({ group, environmentId }: { group: ProjectGroup; environmentId: string }) {
  const label = group.members.find((m) => m.environmentId === environmentId)?.label ?? null

  return label === null ? null : (
    <Chip>
      <ThingTile id="machine" size={14} />
      {label}
    </Chip>
  )
}

export function AttentionCard({
  ask,
  asker,
  machine,
}: {
  ask: VibestAttention
  asker: string | null
  machine?: React.ReactNode
}) {
  const resolve = useResolve()
  const disconnected = useDisconnected(ask.environmentId)
  const at = useAt()(ask.projectId, ask.environmentId)
  const from = asker ?? "the agent"

  return (
    <Alert variant={disconnected ? "default" : "warning"}>
      <Icon name="warning" />
      <AlertTitle>
        <Text tone={disconnected ? "muted" : "default"} weight="medium">
          {ask.summary}
        </Text>
      </AlertTitle>
      <AlertDescription>
        <Inline gap="sm" wrap>
          {machine}
          {disconnected ? <Chip>disconnected</Chip> : null}
          {asker === null || ask.sessionId === null ? null : (
            <Text
              render={
                <Link
                  params={{ ...at.params, sessionId: ask.sessionId }}
                  search={at.search}
                  to="/p/$project/agents/$sessionId"
                />
              }
              tone="muted"
            >
              From {from}
            </Text>
          )}
          {ask.issueId === null ? null : (
            <Text
              render={
                <Link
                  params={{ ...at.params, issueId: ask.issueId }}
                  search={at.search}
                  to="/p/$project/issues/$issueId"
                />
              }
              tone="muted"
            >
              Open the issue
            </Text>
          )}
        </Inline>
        <ReplyBox
          disabled={resolve.isPending || disconnected}
          dismissDescription={
            ask.sessionId === null
              ? `“${ask.summary}” is resolved without an answer.`
              : `“${ask.summary}” is resolved without an answer, and ${from} is told it was dismissed.`
          }
          dismissTitle="Dismiss this request?"
          onDismiss={() => resolve.mutate({ item: ask })}
          {...(ask.sessionId !== null && { onReply: (message: string) => resolve.mutate({ item: ask, message }) })}
          placeholder={`Reply to ${from}…`}
        />
      </AlertDescription>
    </Alert>
  )
}

function FocusTile({ item, group, issues }: { item: FocusItem; group: ProjectGroup; issues: readonly PlacedIssue[] }) {
  const at = useAt()
  const session = item.session?.session
  const issue = item.kind === "issue" ? issues.find((i) => i.issueId === item.id) : undefined
  const own = issue ? at(issue.projectId, issue.environmentId) : null
  const environmentId = issue?.environmentId ?? session?.environmentId

  const link =
    own !== null ? (
      <Link params={{ ...own.params, issueId: item.id }} search={own.search} to="/p/$project/issues/$issueId" />
    ) : session ? (
      (() => {
        const to = at(session.projectId, session.environmentId)

        return (
          <Link
            params={{ ...to.params, sessionId: session.sessionId }}
            search={to.search}
            to="/p/$project/agents/$sessionId"
          />
        )
      })()
    ) : undefined

  return (
    <Tile {...(link !== undefined && { render: link })}>
      <Inline gap="sm">
        {item.kind === "issue" ? (
          <ThingTile id="issue" size={18} />
        ) : session === undefined ? null : (
          <HarnessTile harness={session.harness} size={18} />
        )}
        <Text>{item.title}</Text>
        {environmentId === undefined ? null : <MachineChip environmentId={environmentId} group={group} />}
      </Inline>
      {item.detail ? (
        <Text size="xs" tone="muted" truncate>
          {item.detail}
        </Text>
      ) : null}
    </Tile>
  )
}

const focusedFirst = (items: readonly FocusItem[], focusId: string | undefined): readonly FocusItem[] =>
  focusId === undefined ? items : [...items.filter((i) => i.id === focusId), ...items.filter((i) => i.id !== focusId)]

export function Overview({
  data,
  group,
  focusId,
  jumps,
}: {
  data: ProjectData
  group: ProjectGroup
  focusId?: string
  jumps: React.ReactNode
}) {
  const { focus, attention } = data

  if (data.loading) return <Text tone="muted">Loading…</Text>

  if (focusId !== undefined && !attention.some((a) => a.attentionId === focusId && a.resolvedAt === null))
    return <NotFound description="This request was answered or dismissed, or it doesn't exist." />

  return (
    <Stack gap="lg">
      {waitsForYou(focus.status) ? (
        <Text weight="medium">{focus.headline}</Text>
      ) : (
        <EmptyState icon="circle-check" title={focus.headline} />
      )}
      {focus.needsYou.length > 0 ? (
        <Stack gap="sm">
          <SectionLabel tone="warning">Waiting for you</SectionLabel>
          {focusedFirst(focus.needsYou, focusId).map((item) => {
            const ask = item.kind === "attention" ? attention.find((a) => a.attentionId === item.id) : undefined

            return ask ? (
              <AttentionCard
                ask={ask}
                asker={item.session?.session.title ?? null}
                key={item.id}
                machine={<MachineChip environmentId={ask.environmentId} group={group} />}
              />
            ) : (
              <FocusTile group={group} issues={data.issues} item={item} key={item.id} />
            )
          })}
        </Stack>
      ) : null}
      {focus.toReview.length > 0 ? (
        <Stack gap="sm">
          <SectionLabel tone="success">Ready to review</SectionLabel>
          {focus.toReview.map((item) => (
            <FocusTile group={group} issues={data.issues} item={item} key={item.id} />
          ))}
        </Stack>
      ) : null}
      <Inline gap="sm">{jumps}</Inline>
    </Stack>
  )
}
