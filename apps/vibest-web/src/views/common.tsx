import { Link } from "@tanstack/react-router"
import { type AgentStatus } from "@vibest/schema/session"
import { type FocusItem, type VibestAttention, waitsForYou } from "@vibest/state/project-focus"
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

import type { ProjectData } from "./project-data.ts"
import { useResolve } from "./project-data.ts"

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
  const from = asker ?? "the agent"

  return (
    <Alert variant="warning">
      <CircleAlertIcon />
      <AlertTitle>{ask.summary}</AlertTitle>
      <AlertDescription>
        {asker === null ? null : <Text tone="muted">From {from}</Text>}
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

function FocusTile({ item }: { item: FocusItem }) {
  return (
    <Tile>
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

export function Overview({ data, focusId, jumps }: { data: ProjectData; focusId?: string; jumps: React.ReactNode }) {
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
              <FocusTile item={item} key={item.id} />
            )
          })}
        </Stack>
      ) : null}
      {focus.toReview.length > 0 ? (
        <Stack gap="sm">
          <SectionLabel tone="success">Ready to review</SectionLabel>
          {focus.toReview.map((item) => (
            <FocusTile item={item} key={item.id} />
          ))}
        </Stack>
      ) : null}
      <Inline gap="sm">{jumps}</Inline>
    </Stack>
  )
}
