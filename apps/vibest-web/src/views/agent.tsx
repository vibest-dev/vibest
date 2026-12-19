import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { firstBranch } from "@vibest/state/project-focus"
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
import { projectLink, rememberProject, useGroup, useProjectData } from "./project-data.ts"
import { IssueIcon, issueLink, latestReply } from "./project.tsx"

const failed = (title: string) => (error: Error) => {
  toastManager.add({ title, description: error.message, type: "error" })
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
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const found = useGroup(projectId, environmentId)
  const note = useLive((s) => s.note)
  const { cards } = useProjectData(found)
  const where = found?.member.environmentId ?? ""
  const card = [...cards.active, ...cards.finished].find((c) => c.session.session.sessionId === sessionId)

  const live = useLive((s) => s.replies.findLast((r) => r.sessionId === sessionId && r.environmentId === where))

  const [text, setText] = useState("")
  const [delivery, setDelivery] = useState<Delivery>("queue")

  const detail = useQuery({
    queryKey: sessionKey(where, sessionId),
    queryFn: () => api.session(sessionId, where),
    enabled: card !== undefined,
  })

  const send = useMutation({
    mutationFn: () => api.sendToSession({ sessionId, environmentId: where, text, delivery }),
    onSuccess: () => setText(""),
    onError: failed("Couldn't send the message"),
  })

  const stop = useMutation({
    mutationFn: () => api.stopSession({ sessionId, environmentId: where }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: sessionKey(where, sessionId) }),
    onError: failed("Couldn't stop the agent"),
  })

  const archive = useMutation({
    mutationFn: () => api.archiveSession({ sessionId, environmentId: where }),
    onSuccess: () => {
      if (!found) return

      const link = projectLink(found.member)

      void navigate({ to: "/p/$project/$tab", params: { ...link.params, tab: "agents" }, search: link.search })
    },
    onError: failed("Couldn't archive the agent"),
  })

  useEffect(() => {
    if (found) rememberProject(projectId)
  }, [found, projectId])

  if (!found) return note === "" ? <NotFound /> : null

  if (!card) return <NotFound description="This agent isn't listed on this machine, or it was archived." />

  const s = card.session
  const snapshot = detail.data?.reply
  const fromGet = snapshot !== undefined && snapshot !== null && snapshot.text !== null ? snapshot.text : null

  const reply =
    live && (snapshot?.endedAt ?? 0) < live.reply.created
      ? live.reply.reply
      : (fromGet ?? latestReply(s.session, undefined))

  const task = detail.data?.session.task ?? s.session.task

  const branch = firstBranch(s.branch)
  const status = shownStatus(s)

  return (
    <Page>
      <Stack gap="lg">
        <Stack gap="sm">
          <Inline gap="sm" wrap>
            <Text size="lg" weight="semibold">
              {s.session.title}
            </Text>
            <StatusWord status={status} />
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
              <Chip key={issue.issueId} render={issueLink(found.member, issue.issueId)}>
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
            {s.local ? null : <Chip>{found.member.label ?? s.session.environmentId}</Chip>}
          </Inline>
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
                  <AlertDialogClose render={<Button variant="ghost" />}>Cancel</AlertDialogClose>
                  <Button disabled={archive.isPending} onClick={() => archive.mutate()} variant="destructive">
                    Archive
                  </Button>
                </AlertDialogFooter>
              </AlertDialogPopup>
            </AlertDialog>
          </Inline>
        </Stack>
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
        <Composer
          delivery={delivery}
          disabled={send.isPending}
          onDeliveryChange={setDelivery}
          onSend={() => send.mutate()}
          onValueChange={setText}
          placeholder={`Message ${s.session.title}`}
          value={text}
        />
      </Stack>
    </Page>
  )
}
