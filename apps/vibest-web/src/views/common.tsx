import { Link } from "@tanstack/react-router"
import type { FocusItem, VibestAttention } from "@vibest/state/project-focus"
import { shownStatus, STATUS_TONE, statusLabel, type VibestSession } from "@vibest/state/vibest-model"
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  List,
  ListRow,
  ReplyBox,
  SectionLabel,
  Stack,
  StatusDot,
  Text,
} from "@vibest/ui"
import { CircleAlertIcon, InboxIcon } from "lucide-react"
import type * as React from "react"

import type { ProjectData } from "./project-data.ts"
import { useResolve } from "./project-data.ts"

const BADGE = {
  idle: "outline",
  working: "info",
  blocked: "warning",
  done: "success",
  unknown: "outline",
} as const

const DOT = { idle: "muted", working: "info", blocked: "warning", done: "success", unknown: "muted" } as const

export function StatusBadge({ session }: { session: VibestSession }) {
  const status = shownStatus(session)

  return <Badge variant={BADGE[STATUS_TONE[status]]}>{statusLabel(status)}</Badge>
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

function AttentionCard({ ask, item }: { ask: VibestAttention; item: FocusItem }) {
  const resolve = useResolve()
  const from = item.session?.session.title ?? "the agent"

  return (
    <Alert variant="warning">
      <CircleAlertIcon />
      <AlertTitle>{ask.summary}</AlertTitle>
      <AlertDescription>
        {item.session ? <Text tone="muted">From {from}</Text> : null}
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

function SessionRow({ item }: { item: FocusItem }) {
  const session = item.session

  return (
    <ListRow>
      <StatusDot tone={session ? DOT[STATUS_TONE[shownStatus(session)]] : "muted"} />
      <Text truncate>{item.title}</Text>
      {session ? <Text tone="muted">{session.session.harness}</Text> : null}
      {item.detail ? <Text tone="muted">{item.detail}</Text> : null}
      {session ? <StatusBadge session={session} /> : null}
    </ListRow>
  )
}

const focusedFirst = (items: readonly FocusItem[], focusId: string | undefined): readonly FocusItem[] =>
  focusId === undefined ? items : [...items.filter((i) => i.id === focusId), ...items.filter((i) => i.id !== focusId)]

export function FocusSections({ data, focusId }: { data: ProjectData; focusId?: string }) {
  const { focus, attention } = data

  if (data.loading) return <Text tone="muted">Loading…</Text>

  if (focusId !== undefined && !attention.some((a) => a.attentionId === focusId && a.resolvedAt === null))
    return <NotFound description="This request was answered or dismissed, or it doesn't exist." />

  if (focus.needsYou.length + focus.toReview.length + focus.working.length === 0)
    return <Text tone="muted">Nothing needs you.</Text>

  return (
    <Stack gap="sm">
      {focus.needsYou.length > 0 ? <SectionLabel tone="warning">Waiting for you</SectionLabel> : null}
      {focusedFirst(focus.needsYou, focusId).map((item) => {
        const ask = item.kind === "attention" ? attention.find((a) => a.attentionId === item.id) : undefined

        return ask ? <AttentionCard ask={ask} item={item} key={item.id} /> : <SessionRow item={item} key={item.id} />
      })}
      {focus.toReview.length > 0 ? <SectionLabel tone="success">Ready to review</SectionLabel> : null}
      <List>
        {focus.toReview.map((item) => (
          <ListRow key={item.id}>
            <Text truncate>{item.title}</Text>
            <Badge variant="warning">In review</Badge>
          </ListRow>
        ))}
      </List>
      {focus.working.length > 0 ? <SectionLabel tone="info">Working</SectionLabel> : null}
      <List>
        {focus.working.map((item) => (
          <SessionRow item={item} key={item.id} />
        ))}
      </List>
    </Stack>
  )
}
