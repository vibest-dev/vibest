import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { type AgentCard, firstBranch } from "@vibest/state/project-focus"
import type { ProjectMember } from "@vibest/state/project-groups"
import { relativeTime, shownStatus } from "@vibest/state/vibest-model"
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  Chip,
  Composer,
  type Delivery,
  Inline,
  MarkdownView,
  Page,
  SectionLabel,
  Stack,
  Text,
  toastManager,
} from "@vibest/ui"
import { useEffect, useState } from "react"

import { useApp, useLive } from "../app.tsx"
import { sessionKey } from "../queries.ts"
import { NotFound, StatusWord } from "./common.tsx"
import { cardOf, projectLink, rememberProject, useGroup, useProjectData } from "./project-data.ts"
import { IssueIcon, issueLink, latestReply, stateWord } from "./project.tsx"

const failed = (title: string) => (error: Error) => {
  toastManager.add({ title, description: error.message, type: "error" })
}

interface AgentProps {
  readonly card: AgentCard
  readonly member: ProjectMember
}

interface HeaderProps extends AgentProps {
  readonly issuesOn: ProjectMember
}

const idsOf = ({ card }: AgentProps) => ({
  sessionId: card.session.session.sessionId,
  environmentId: card.session.session.environmentId,
})

export function AgentHeader({ card, member, issuesOn }: HeaderProps) {
  const { api } = useApp()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const ids = idsOf({ card, member })
  const s = card.session
  const branch = firstBranch(s.branch)
  const status = shownStatus(s)
  const word = stateWord(s.session.state)
  const archived = s.session.state === "archived"

  const stop = useMutation({
    mutationFn: () => api.stopSession(ids),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: sessionKey(ids.environmentId, ids.sessionId) }),
    onError: failed("Couldn't stop the agent"),
  })

  const archive = useMutation({
    mutationFn: () => api.archiveSession(ids),
    onSuccess: () => {
      const link = projectLink(member)

      void queryClient.invalidateQueries({ queryKey: sessionKey(ids.environmentId, ids.sessionId) })

      void navigate({ to: "/p/$project/$tab", params: { ...link.params, tab: "agents" }, search: link.search })
    },
    onError: failed("Couldn't archive the agent"),
  })

  return (
    <Stack gap="sm">
      <Inline gap="sm" wrap>
        <Text size="lg" weight="semibold">
          {s.session.title}
        </Text>
        {word === null ? (
          <StatusWord status={status} />
        ) : (
          <Text size="xs" tone="muted">
            {word}
          </Text>
        )}
        <Text size="xs" tone="muted">
          {relativeTime(s.session.activeAt, Date.now())}
        </Text>
      </Inline>
      <Inline gap="sm" wrap>
        <Text size="xs" tone="muted">
          {s.session.harness}
        </Text>
        {card.role === null ? null : (
          <Text size="xs" tone="muted">
            {card.role}
          </Text>
        )}
        {card.issues.map((issue) => (
          <Chip key={issue.issueId} render={issueLink(issuesOn, issue.issueId)}>
            <IssueIcon status={issue.status} />
            I-{issue.number}
          </Chip>
        ))}
        {branch === "" ? null : (
          <Text mono size="xs" tone="muted" truncate>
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
      {archived ? null : (
        <Inline gap="sm" wrap>
          <Button
            disabled={stop.isPending || status !== "working"}
            onClick={() => stop.mutate()}
            size="sm"
            variant="outline"
          >
            Stop
          </Button>
          <AlertDialog>
            <AlertDialogTrigger render={<Button size="sm" variant="outline" />}>Archive</AlertDialogTrigger>
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>Archive {s.session.title}?</AlertDialogTitle>
                <AlertDialogDescription>
                  The agent is interrupted, its terminal closes and it leaves the list.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose render={<Button size="sm" variant="ghost" />}>Cancel</AlertDialogClose>
                <Button disabled={archive.isPending} onClick={() => archive.mutate()} size="sm" variant="destructive">
                  Archive
                </Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
        </Inline>
      )}
    </Stack>
  )
}

export function AgentSummary({ card, member }: AgentProps) {
  const { api } = useApp()
  const ids = idsOf({ card, member })
  const s = card.session.session

  const live = useLive((state) =>
    state.replies.findLast((r) => r.sessionId === ids.sessionId && r.environmentId === ids.environmentId),
  )

  const detail = useQuery({
    queryKey: sessionKey(ids.environmentId, ids.sessionId),
    queryFn: () => api.session(ids.sessionId, ids.environmentId),
  })

  const snapshot = detail.data?.reply
  const fromGet = snapshot !== undefined && snapshot !== null && snapshot.text !== null ? snapshot.text : null

  const reply =
    live && (snapshot?.endedAt ?? 0) < live.reply.created ? live.reply.reply : (fromGet ?? latestReply(s, undefined))

  const task = detail.data?.session.task ?? s.task

  return (
    <>
      {task === null || task.trim() === "" ? null : (
        <Stack gap="sm">
          <SectionLabel tone="muted">Task</SectionLabel>
          <MarkdownView source={task} />
        </Stack>
      )}
      <Stack gap="sm">
        <SectionLabel tone="info">Latest reply</SectionLabel>
        {reply === null ? <Text tone="muted">No reply yet.</Text> : <MarkdownView source={reply} />}
      </Stack>
    </>
  )
}

export function AgentComposer({ card, member }: AgentProps) {
  const { api } = useApp()
  const ids = idsOf({ card, member })
  const [text, setText] = useState("")
  const [delivery, setDelivery] = useState<Delivery>("queue")

  const send = useMutation({
    mutationFn: () => api.sendToSession({ ...ids, text, delivery }),
    onSuccess: () => setText(""),
    onError: failed("Couldn't send the message"),
  })

  return (
    <Composer
      delivery={delivery}
      disabled={send.isPending}
      onDeliveryChange={setDelivery}
      onSend={() => send.mutate()}
      onValueChange={setText}
      placeholder={`Message ${card.session.session.title}`}
      value={text}
    />
  )
}

export function AgentView({
  projectId,
  sessionId,
  environmentId,
}: {
  projectId: string
  sessionId: string
  environmentId?: string
}) {
  const { api } = useApp()
  const found = useGroup(projectId, environmentId)
  const note = useLive((s) => s.note)
  const local = useLive((s) => s.localEnvironmentId)
  const { cards, issues } = useProjectData(found)
  const where = found?.member.environmentId ?? ""
  const listed = [...cards.active, ...cards.finished].find((c) => c.session.session.sessionId === sessionId)

  const detail = useQuery({
    queryKey: sessionKey(where, sessionId),
    queryFn: () => api.session(sessionId, where),
    enabled: found !== null,
    staleTime: 0,
    refetchOnMount: "always",
  })

  const card = listed ?? (detail.data ? cardOf(detail.data.session, where === local, issues) : undefined)

  useEffect(() => {
    if (found) rememberProject(projectId)
  }, [found, projectId])

  if (!found) return note === "" ? <NotFound /> : null

  if (!card)
    return detail.isPending ? null : (
      <NotFound description="This agent isn't listed on this machine, or it was archived." />
    )

  const member = found.group.members.find((m) => m.environmentId === card.session.session.environmentId) ?? found.member

  return (
    <Page>
      <Stack gap="lg">
        <AgentHeader card={card} issuesOn={found.member} member={member} />
        <AgentSummary card={card} member={member} />
        {card.session.session.state === "archived" ? null : <AgentComposer card={card} member={member} />}
      </Stack>
    </Page>
  )
}
