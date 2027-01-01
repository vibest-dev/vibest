import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useApp, useLive } from "@vibest/app-api/context"
import { sessionKey } from "@vibest/app-api/queries"
import { useMarkSeen } from "@vibest/app-api/seen"
import { type Message as Said, type Part, type Transcript as Loaded, useTranscript } from "@vibest/app-api/transcript"
import { senderHead } from "@vibest/schema/session"
import type { Transcript as Schema } from "@vibest/schema/transcript"
import { type AgentCard, firstBranch, type VibestIssue } from "@vibest/state/project-focus"
import type { ProjectMember } from "@vibest/state/project-groups"
import { failureOf, relativeTime, shownStatus, statusLabel, type VibestSession } from "@vibest/state/vibest-model"
import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
  AlertDialogTrigger,
  AlertTitle,
  Button,
  ChatLine,
  ChatMarkdown,
  ChatTurn,
  ChatView,
  Chip,
  Composer,
  type Delivery,
  FileTile,
  Glyph,
  HarnessTile,
  Icon,
  IconSlot,
  Inline,
  MarkdownView,
  Message,
  SectionLabel,
  Stack,
  TaskCard,
  TaskPill,
  TaskRow,
  Text,
  ThingTile,
  toastManager,
} from "@vibest/ui"
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react"
import type * as React from "react"

import { NotFound, StatusWord } from "./common.tsx"
import {
  cardOf,
  issueOwner,
  ownerOf,
  projectLink,
  rememberProject,
  useDisconnected,
  useGroup,
  useProjectData,
} from "./project-data.ts"
import { agentLink, IssueIcon, issueLink, latestReply, stateWord } from "./project.tsx"

const failed = (title: string) => (error: Error) => {
  toastManager.add({ title, description: error.message, type: "error" })
}

interface AgentProps {
  readonly card: AgentCard
  readonly member: ProjectMember
}

interface Edits {
  readonly added: number
  readonly removed: number
  readonly partial: boolean
}

interface HeaderProps extends AgentProps {
  readonly issuesOn: (issue: VibestIssue) => ProjectMember
  readonly edits: Edits
}

const idsOf = ({ card }: AgentProps) => ({
  sessionId: card.session.session.sessionId,
  environmentId: card.session.session.environmentId,
})

export function AgentHeader({ card, member, issuesOn, edits }: HeaderProps) {
  const { api } = useApp()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const ids = idsOf({ card, member })
  const s = card.session
  const branch = firstBranch(s.branch)
  const status = shownStatus(s)
  const word = stateWord(s.session.state)
  const archived = s.session.state === "archived"
  const disconnected = useDisconnected(ids.environmentId)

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
    <Stack gap="xs">
      <Inline gap="sm" justify="between" wrap>
        <Inline gap="sm">
          <Text size="lg" truncate weight="semibold">
            {s.session.title}
          </Text>
          {word === null ? (
            <StatusWord status={status} />
          ) : (
            <Text size="xs" tone="muted">
              {word}
            </Text>
          )}
        </Inline>
        <Inline data-slot="agent-header-meta" gap="sm" wrap>
          {branch === "" ? null : (
            <Inline gap="xs">
              <Glyph icon="git-branch" />
              <Text mono size="xs" tone="muted" truncate>
                {branch}
              </Text>
            </Inline>
          )}
          {edits.added + edits.removed === 0 ? null : (
            <Inline gap="xs">
              {edits.partial ? (
                <Text nowrap size="xs" tone="muted">
                  In loaded messages
                </Text>
              ) : null}
              <Text mono nowrap size="xs" tone="success">
                +{edits.added}
              </Text>
              <Text mono nowrap size="xs" tone="destructive">
                −{edits.removed}
              </Text>
            </Inline>
          )}
          {archived ? null : (
            <>
              <Button
                aria-label="Stop"
                disabled={disconnected || stop.isPending || status !== "working"}
                onClick={() => stop.mutate()}
                size="icon-sm"
                title="Stop"
                variant="ghost"
              >
                <Icon name="square" />
              </Button>
              <AlertDialog>
                <AlertDialogTrigger
                  disabled={disconnected}
                  render={<Button aria-label="Archive" size="icon-sm" title="Archive" variant="ghost" />}
                >
                  <Icon name="archive" />
                </AlertDialogTrigger>
                <AlertDialogPopup>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Archive {s.session.title}?</AlertDialogTitle>
                    <AlertDialogDescription>
                      The agent is interrupted, its terminal closes and it leaves the list.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogClose render={<Button size="sm" variant="ghost" />}>Cancel</AlertDialogClose>
                    <Button
                      disabled={disconnected || archive.isPending}
                      onClick={() => archive.mutate()}
                      size="sm"
                      variant="destructive"
                    >
                      Archive
                    </Button>
                  </AlertDialogFooter>
                </AlertDialogPopup>
              </AlertDialog>
            </>
          )}
        </Inline>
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
        <Text size="xs" tone="muted">
          {relativeTime(s.session.activeAt, Date.now())}
        </Text>
        {card.issues.map((issue) => (
          <Chip key={issue.issueId} render={issueLink(issuesOn(issue), issue.issueId)}>
            <IssueIcon status={issue.status} />
            I-{issue.number}
          </Chip>
        ))}
        {card.startedBy === null ? null : (
          <Text size="xs" tone="muted">
            from {card.startedBy}
          </Text>
        )}
        {s.local ? null : (
          <Chip>
            <ThingTile id="machine" size={14} />
            {member.label ?? s.session.environmentId}
          </Chip>
        )}
      </Inline>
    </Stack>
  )
}

function AgentSummary({ card, member }: AgentProps) {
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

  const listed = failureOf(s) === null ? latestReply(s, undefined) : null
  const reply = live && (snapshot?.endedAt ?? 0) < live.reply.created ? live.reply.reply : (fromGet ?? listed)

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

interface Where {
  readonly sessionId: string
  readonly environmentId: string
}

const TOOL_STATE = {
  "input-available": { label: "running", tone: "info" },
  "output-available": { label: "done", tone: "muted" },
  "output-error": { label: "failed", tone: "destructive" },
  "output-denied": { label: "not run", tone: "muted" },
} as const

const OUTCOME = {
  completed: "Done",
  failed: "Failed",
  interrupted: "Interrupted",
  lost: "Lost",
  not_started: "Not started",
} as const

const STATE = { stopped: "Stopped", archived: "Archived" } as const

const elapsed = (ms: number) => {
  const seconds = Math.max(0, Math.round(ms / 1000))

  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

interface Delegation {
  readonly sessions: readonly VibestSession[]
  readonly memberOf: (session: VibestSession) => ProjectMember
}

function Helper({ title, child, delegation }: { title: string; child: VibestSession; delegation: Delegation }) {
  const status = shownStatus(child)
  const working = status === "working"
  const execution = child.session.execution
  const state = child.session.state
  const queued = !working && state === "queued"
  const finished = !working && !queued && execution?.outcome === "completed"
  const took = elapsed((working ? Date.now() : child.session.activeAt) - child.session.createdAt)

  const word = working
    ? "Working"
    : queued
      ? "Queued"
      : state === "archived" || state === "stopped"
        ? STATE[state]
        : finished
          ? `Done in ${took}`
          : execution?.outcome
            ? OUTCOME[execution.outcome]
            : statusLabel(status)

  return (
    <TaskCard
      footer={working ? "Working…" : finished ? execution?.summary || "Finished" : word}
      rows={
        <TaskRow
          chip={child.session.harness}
          icon={<HarnessTile harness={child.session.harness} size={18} />}
          link={agentLink(delegation.memberOf(child), child.session.sessionId)}
          time={took}
          title={child.session.title}
        />
      }
      state={working ? "working" : finished ? "done" : "stopped"}
      status={word}
      title={title}
    />
  )
}

function Launched({ launch, where, delegation }: { launch: Schema.Launch; where: Where; delegation: Delegation }) {
  const { api } = useApp()
  const environmentId = launch.environmentId ?? where.environmentId

  const listed = delegation.sessions.find(
    (s) => s.session.sessionId === launch.sessionId && s.session.environmentId === environmentId,
  )

  const fetched = useQuery({
    queryKey: sessionKey(environmentId, launch.sessionId),
    queryFn: () => api.session(launch.sessionId, environmentId),
    enabled: listed === undefined,
    staleTime: 0,
  })

  const session = fetched.data?.session

  const child: VibestSession | undefined =
    listed ??
    (session && {
      session,
      local: false,
      parent: session.parentSessionId,
      address: null,
      status: "unknown",
      branch: "",
    })

  const title = launch.title ?? child?.session.title ?? "Delegated task"

  return (
    <>
      <TaskPill>
        <IconSlot>
          <HarnessTile harness={child?.session.harness ?? ""} size={18} />
        </IconSlot>
        {title}
      </TaskPill>
      {child === undefined ? null : <Helper child={child} delegation={delegation} title={title} />}
    </>
  )
}

function PartView({ part, role }: { part: Part; role: "user" | "assistant" }) {
  switch (part.type) {
    case "text":
      return role === "user" ? <Message from="me">{part.text}</Message> : <ChatMarkdown source={part.text} />
    case "delivered": {
      const { text, sender, files = [] } = part.data

      return (
        <>
          {text === "" ? null : (
            <Message from={sender === undefined ? "me" : "agent"} meta={sender && senderHead(sender)}>
              {text}
            </Message>
          )}
          {files.map((file, i) => (
            <PartView key={i} part={file} role={role} />
          ))}
        </>
      )
    }

    case "reasoning":
      return (
        <ChatLine data-kind="reasoning">
          <Glyph icon="lightbulb" />
          <Text tone="muted">Reasoning</Text>
        </ChatLine>
      )
    case "dynamic-tool": {
      const { title, kind } = part.callProviderMetadata.vibest
      const whole = kind === "other" && title !== ""
      const state = TOOL_STATE[part.state]
      const reason = part.state === "output-denied" ? part.approval.reason : undefined

      return (
        <ChatLine data-kind="step">
          <Glyph icon="wrench" />
          <Text weight="medium">{whole ? title : part.toolName}</Text>
          {whole || title === "" ? null : (
            <Text mono size="xs" tone="muted" truncate>
              {title}
            </Text>
          )}
          <Text size="xs" tone={state.tone}>
            {state.label}
          </Text>
          {reason ? (
            <Text size="xs" tone="muted" truncate>
              {reason}
            </Text>
          ) : null}
        </ChatLine>
      )
    }

    case "data-vibest-edit":
      return (
        <ChatLine data-kind="edit">
          <IconSlot>
            <FileTile path={part.data.path} size={14} />
          </IconSlot>
          <Text mono size="xs" truncate>
            {part.data.path}
          </Text>
          {part.data.added === undefined ? null : (
            <>
              <Text size="xs" tone="success">
                +{part.data.added}
              </Text>
              <Text size="xs" tone="destructive">
                −{part.data.removed}
              </Text>
            </>
          )}
        </ChatLine>
      )
    case "data-vibest-notice":
      return (
        <ChatLine data-kind="notice">
          <Glyph icon="info" />
          <Text size="xs" tone="muted">
            {part.data.text}
          </Text>
        </ChatLine>
      )
    case "file":
      return (
        <ChatLine data-kind="file">
          <IconSlot>
            <FileTile path={part.filename ?? ""} size={14} />
          </IconSlot>
          <Text mono size="xs" truncate>
            {part.filename ?? part.mediaType}
          </Text>
        </ChatLine>
      )
  }
}

function MessageView({ message, where, delegation }: { message: Said; where: Where; delegation: Delegation }) {
  const { role } = message

  if (role === "system") return null
  const groups: Part[][] = []

  for (const part of message.parts) {
    const last = groups.at(-1)

    if (part.type === "data-vibest-session" || last === undefined || last[0]!.type === "data-vibest-session")
      groups.push([part])
    else last.push(part)
  }

  return groups.map((parts, g) => {
    const first = parts[0]!

    return first.type === "data-vibest-session" ? (
      <Launched delegation={delegation} key={g} launch={first.data} where={where} />
    ) : (
      <ChatTurn key={g} role={role}>
        {parts.map((part, i) => (
          <PartView key={i} part={part} role={role} />
        ))}
      </ChatTurn>
    )
  })
}

const noReader = (loaded: Loaded | null) =>
  loaded !== null &&
  loaded.before === null &&
  loaded.after === null &&
  loaded.messages.length === 1 &&
  loaded.messages[0]?.id === "unsupported"

function useConversation(
  where: Where,
  title: string,
  readOnly: boolean,
  summary: React.ReactNode,
  delegation: Delegation,
) {
  const { api } = useApp()
  const disconnected = useDisconnected(where.environmentId)
  const { transcript, failed: unread, loadOlder, echo, unecho } = useTranscript(where.sessionId, where.environmentId)
  const [text, setText] = useState("")
  const [delivery, setDelivery] = useState<Delivery>("queue")
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const seen = useRef<{ first: string | null; height: number }>({ first: null, height: 0 })
  const unsupported = noReader(transcript)

  const send = useMutation({
    mutationFn: (message: string) => api.sendToSession({ ...where, text: message, delivery }),
    onMutate: (message) => {
      if (!unsupported) echo(message)
      setText("")
    },
    onError: (error, message) => {
      unecho(message)
      setText(message)
      failed("Couldn't send the message")(error)
    },
  })

  useLayoutEffect(() => {
    const el = scroller.current

    if (el === null || transcript === null) return

    const first = transcript.messages[0]?.id ?? null

    if (seen.current.first !== null && first !== seen.current.first)
      el.scrollTop += el.scrollHeight - seen.current.height
    else if (atBottom.current) el.scrollTop = el.scrollHeight

    seen.current = { first, height: el.scrollHeight }
  }, [transcript])

  const onScroll = () => {
    const el = scroller.current!

    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
    seen.current.height = el.scrollHeight

    if (el.scrollTop < 200) loadOlder()
  }

  const edited = (transcript?.messages ?? []).flatMap((m) =>
    m.parts.flatMap((part) => (part.type === "data-vibest-edit" ? [part.data] : [])),
  )

  const counted = edited.some((e) => e.added === undefined) ? [] : edited

  const edits = {
    added: counted.reduce((n, e) => n + (e.added ?? 0), 0),
    removed: counted.reduce((n, e) => n + (e.removed ?? 0), 0),
    partial: transcript !== null && transcript.before !== null,
  }

  return {
    edits,
    onScroll,
    scroller,
    footer: readOnly ? null : (
      <Composer
        delivery={delivery}
        disabled={send.isPending || disconnected}
        onDeliveryChange={setDelivery}
        onSend={() => send.mutate(text.trim())}
        onValueChange={setText}
        placeholder={`Message ${title}`}
        value={text}
      />
    ),
    body: unsupported ? (
      summary
    ) : (
      <>
        {unread ? <Text tone="destructive">Couldn't read the conversation.</Text> : null}
        {transcript === null ? (
          unread ? null : (
            <Text tone="muted">Loading…</Text>
          )
        ) : transcript.messages.length + transcript.echoes.length === 0 ? (
          <Text tone="muted">No messages yet.</Text>
        ) : null}
        {transcript?.messages.map((message) => (
          <MessageView delegation={delegation} key={message.id} message={message} where={where} />
        ))}
        {transcript?.echoes.map((message, i) => (
          <ChatTurn key={i} role="user">
            <Message from="me" meta="Sent">
              {message}
            </Message>
          </ChatTurn>
        ))}
      </>
    ),
  }
}

function Conversation({
  where,
  title,
  header,
  summary,
  failure,
  readOnly,
  delegation,
}: {
  where: Where
  title: string
  header: (edits: Edits) => React.ReactNode
  summary: React.ReactNode
  failure: string | null
  readOnly: boolean
  delegation: Delegation
}) {
  const chat = useConversation(where, title, readOnly, summary, delegation)

  const footer =
    failure === null ? (
      chat.footer
    ) : (
      <Stack gap="sm">
        <Alert variant="error">
          <Icon name="status-blocked" />
          <AlertTitle>Stopped with an error</AlertTitle>
          {failure === "" ? null : <AlertDescription>{failure}</AlertDescription>}
        </Alert>
        {chat.footer}
      </Stack>
    )

  return (
    <ChatView footer={footer} header={header(chat.edits)} onScroll={chat.onScroll} scrollRef={chat.scroller}>
      {chat.body}
    </ChatView>
  )
}

const pageShown = () => document.visibilityState === "visible"

const onPageShown = (listener: () => void) => {
  document.addEventListener("visibilitychange", listener)

  return () => document.removeEventListener("visibilitychange", listener)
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

  useMarkSeen(card?.session.session, useSyncExternalStore(onPageShown, pageShown))

  if (!found) return note === "" ? <NotFound /> : null

  if (!card)
    return detail.isPending ? null : (
      <NotFound description="This agent isn't listed on this machine, or it was archived." />
    )

  const member = ownerOf(found.group, card.session.session)

  return (
    <Conversation
      header={(edits) => (
        <AgentHeader card={card} edits={edits} issuesOn={issueOwner(found.group, issues)} member={member} />
      )}
      delegation={{
        sessions: found.group.sessions,
        memberOf: (s) => ownerOf(found.group, s.session),
      }}
      failure={failureOf(card.session.session)}
      key={sessionId}
      readOnly={card.session.session.state === "archived"}
      summary={<AgentSummary card={card} member={member} />}
      title={card.session.session.title}
      where={idsOf({ card, member })}
    />
  )
}
