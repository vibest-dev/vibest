import { Link } from "@tanstack/react-router"
import type { ProjectData } from "@vibest/app-api/project-data"
import { useResolve } from "@vibest/app-api/project-data"
import { type AgentStatus } from "@vibest/schema/session"
import { type FocusItem, type VibestAttention, waitsForYou } from "@vibest/state/project-focus"
import type { ProjectMember } from "@vibest/state/project-groups"
import { STATUS_TONE, statusLabel } from "@vibest/state/vibest-model"
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Inline,
  ReplyBox,
  SectionLabel,
  Stack,
  Text,
  Tile,
} from "@vibest/ui"
import { CircleAlertIcon, CircleCheckIcon, InboxIcon } from "lucide-react"
import type * as React from "react"

import { projectLink, useAt } from "./project-data.ts"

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
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: React.ComponentType
  title: string
  description?: string
  children?: React.ReactNode
}) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon />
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
    <EmptyState description={description} icon={InboxIcon} title="Not found">
      <Button render={<Link to="/" />} variant="outline">
        Back to Home
      </Button>
    </EmptyState>
  )
}

export function AttentionCard({ ask, asker }: { ask: VibestAttention; asker: string | null }) {
  const resolve = useResolve()
  const at = useAt()(ask.projectId, ask.environmentId)
  const from = asker ?? "the agent"

  return (
    <Alert variant="warning">
      <CircleAlertIcon />
      <AlertTitle>{ask.summary}</AlertTitle>
      <AlertDescription>
        <Inline gap="sm" wrap>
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
          disabled={resolve.isPending}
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

function FocusTile({ item, member }: { item: FocusItem; member: ProjectMember }) {
  const at = useAt()
  const session = item.session?.session
  const own = projectLink(member)

  const link =
    item.kind === "issue" ? (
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
      <Text>{item.title}</Text>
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
  member,
  focusId,
  jumps,
}: {
  data: ProjectData
  member: ProjectMember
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
        <EmptyState icon={CircleCheckIcon} title={focus.headline} />
      )}
      {focus.needsYou.length > 0 ? (
        <Stack gap="sm">
          <SectionLabel tone="warning">Waiting for you</SectionLabel>
          {focusedFirst(focus.needsYou, focusId).map((item) => {
            const ask = item.kind === "attention" ? attention.find((a) => a.attentionId === item.id) : undefined

            return ask ? (
              <AttentionCard ask={ask} asker={item.session?.session.title ?? null} key={item.id} />
            ) : (
              <FocusTile item={item} key={item.id} member={member} />
            )
          })}
        </Stack>
      ) : null}
      {focus.toReview.length > 0 ? (
        <Stack gap="sm">
          <SectionLabel tone="success">Ready to review</SectionLabel>
          {focus.toReview.map((item) => (
            <FocusTile item={item} key={item.id} member={member} />
          ))}
        </Stack>
      ) : null}
      <Inline gap="sm">{jumps}</Inline>
    </Stack>
  )
}
