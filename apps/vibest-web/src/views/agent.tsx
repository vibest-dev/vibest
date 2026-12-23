import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import type { Draft } from "@vibest/app-api/api"
import { commandOf, useChat } from "@vibest/app-api/chat"
import { useApp, useLive } from "@vibest/app-api/context"
import { sessionKey } from "@vibest/app-api/queries"
import { useRequests } from "@vibest/app-api/requests"
import { type Row, rowsOf, type Transcript as Loaded, useTranscript } from "@vibest/app-api/transcript"
import type { Chat } from "@vibest/schema/chat"
import type { Request } from "@vibest/schema/request"
import { type InboxRow, type QueuedMessage, senderHead } from "@vibest/schema/session"
import type { Transcript as Schema } from "@vibest/schema/transcript"
import { type AgentCard, firstBranch, type VibestIssue } from "@vibest/state/project-focus"
import type { ProjectMember } from "@vibest/state/project-groups"
import { relativeTime, shownStatus, statusLabel, type VibestSession } from "@vibest/state/vibest-model"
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
  ChatFold,
  ChatLine,
  ChatMarkdown,
  ChatTurn,
  ChatView,
  Chip,
  CodeBlock,
  Composer,
  type Delivery,
  Glyph,
  Inline,
  MarkdownView,
  Message,
  SectionLabel,
  Stack,
  TaskCard,
  TaskPill,
  TaskRow,
  Text,
  toastManager,
} from "@vibest/ui"
import type { Schema as EffectSchema } from "effect"
import { Predicate } from "effect"
import {
  ArchiveIcon,
  BrainIcon,
  CheckIcon,
  CircleIcon,
  FilePenIcon,
  GitBranchIcon,
  GlobeIcon,
  InfoIcon,
  PaperclipIcon,
  SparkleIcon,
  SquareIcon,
  WrenchIcon,
} from "lucide-react"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import type * as React from "react"

import { NotFound, StatusWord } from "./common.tsx"
import { AgentControls } from "./controls.tsx"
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
import { RequestCard } from "./request.tsx"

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
  readonly removedUnknown: boolean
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
              <Glyph icon={GitBranchIcon} />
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
              {edits.removedUnknown ? null : (
                <Text mono nowrap size="xs" tone="destructive">
                  −{edits.removed}
                </Text>
              )}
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
                <SquareIcon />
              </Button>
              <AlertDialog>
                <AlertDialogTrigger
                  disabled={disconnected}
                  render={<Button aria-label="Archive" size="icon-sm" title="Archive" variant="ghost" />}
                >
                  <ArchiveIcon />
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
            <GlobeIcon />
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

interface Where {
  readonly sessionId: string
  readonly environmentId: string
}

const TOOL_STATE = {
  "input-available": { label: "running", tone: "info" },
  "output-available": { label: "done", tone: "muted" },
  "output-error": { label: "failed", tone: "destructive" },
} as const

const shown = (value: EffectSchema.Json) => (Predicate.isString(value) ? value : JSON.stringify(value, null, 2))

function PartContent({ where, partRef, version }: { where: Where; partRef: string; version: string }) {
  const { api } = useApp()

  const read = useQuery({
    queryKey: ["transcript-part", where.environmentId, where.sessionId, partRef, version],
    queryFn: () => api.part(where.sessionId, where.environmentId, partRef),
  })

  if (read.isPending) return <Text tone="muted">Loading…</Text>

  if (read.isError) return <Text tone="destructive">Couldn't read this part.</Text>

  const part = read.data

  if (part.type === "reasoning") return <CodeBlock>{part.text}</CodeBlock>

  if (part.type === "file" && part.mediaType.startsWith("image/"))
    return <img alt={part.filename ?? "Picture"} src={part.url} />

  if (part.type === "file") return <Text tone="muted">{part.mediaType}</Text>

  if (part.type !== "dynamic-tool") return null
  const change = part.callProviderMetadata.vibest.kind === "edit" && part.state === "output-available"

  return (
    <Stack gap="xs">
      {change ? null : <CodeBlock>{shown(part.input)}</CodeBlock>}
      {part.state === "output-available" ? <CodeBlock>{shown(part.output)}</CodeBlock> : null}
      {part.state === "output-error" ? <CodeBlock>{part.errorText}</CodeBlock> : null}
    </Stack>
  )
}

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
          icon={<SparkleIcon />}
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
        <Glyph icon={SparkleIcon} />
        {title}
      </TaskPill>
      {child === undefined ? null : <Helper child={child} delegation={delegation} title={title} />}
    </>
  )
}

interface PartProps {
  readonly row: Row
  readonly role: "user" | "assistant"
  readonly sender: InboxRow["sender"] | undefined
  readonly where: Where
}

function PartView({ row: { part, opens }, role, sender, where }: PartProps) {
  switch (part.type) {
    case "text":
      if (role === "assistant") return <ChatMarkdown source={part.text} />

      return sender === undefined ? (
        <Message from="me">{part.text}</Message>
      ) : (
        <Message from="agent" meta={senderHead(sender)}>
          {part.text}
        </Message>
      )
    case "file":
      return (
        <ChatFold
          label={
            <>
              <Glyph icon={PaperclipIcon} />
              <Text tone="muted">{part.filename ?? "Picture"}</Text>
            </>
          }
        >
          <PartContent partRef={part.providerMetadata.vibest.ref} version="" where={where} />
        </ChatFold>
      )
    case "data-vibest-todos":
      return part.data.items.map((item, i) => (
        <ChatLine data-kind="todo" key={i}>
          <Glyph icon={item.status === "completed" ? CheckIcon : CircleIcon} />
          <Text size="xs" tone={item.status === "in_progress" ? "info" : "muted"}>
            {item.text}
          </Text>
        </ChatLine>
      ))
    case "reasoning":
      return (
        <ChatFold
          label={
            <>
              <Glyph icon={BrainIcon} />
              <Text tone="muted">Reasoning</Text>
            </>
          }
        >
          <PartContent partRef={part.providerMetadata.vibest.ref} version="" where={where} />
        </ChatFold>
      )
    case "dynamic-tool": {
      const { title, ref } = part.callProviderMetadata.vibest
      const state = TOOL_STATE[part.state]

      return (
        <ChatFold
          label={
            <>
              <Glyph icon={WrenchIcon} />
              <Text weight="medium">{part.toolName}</Text>
              {title === "" ? null : (
                <Text mono size="xs" tone="muted" truncate>
                  {title}
                </Text>
              )}
              <Text size="xs" tone={state.tone}>
                {state.label}
              </Text>
            </>
          }
        >
          <PartContent partRef={ref} version={part.state} where={where} />
        </ChatFold>
      )
    }

    case "data-vibest-edit": {
      const label = (
        <>
          <Glyph icon={FilePenIcon} />
          <Text mono size="xs" truncate>
            {part.data.path}
          </Text>
          <Text size="xs" tone="success">
            +{part.data.added}
          </Text>
          {part.data.removedUnknown ? null : (
            <Text size="xs" tone="destructive">
              −{part.data.removed}
            </Text>
          )}
        </>
      )

      return opens === undefined ? (
        <ChatLine data-kind="edit">{label}</ChatLine>
      ) : (
        <ChatFold label={label}>
          <PartContent partRef={opens} version="" where={where} />
        </ChatFold>
      )
    }

    case "data-vibest-notice":
    case "data-vibest-background":
      return (
        <ChatLine data-kind="notice">
          <Glyph icon={InfoIcon} />
          <Text size="xs" tone="muted">
            {part.data.text}
          </Text>
        </ChatLine>
      )
  }
}

function MessageView({
  message,
  where,
  delegation,
}: {
  message: Schema.Message
  where: Where
  delegation: Delegation
}) {
  const groups: Row[][] = []

  for (const row of rowsOf(message.parts)) {
    const last = groups.at(-1)

    if (row.part.type === "data-vibest-session" || last === undefined || last[0]!.part.type === "data-vibest-session")
      groups.push([row])
    else last.push(row)
  }

  return groups.map((rows, g) => {
    const first = rows[0]!.part

    return first.type === "data-vibest-session" ? (
      <Launched delegation={delegation} key={g} launch={first.data} where={where} />
    ) : (
      <ChatTurn key={g} role={message.role}>
        {rows.map((row, i) => (
          <PartView key={i} role={message.role} row={row} sender={message.metadata.sender} where={where} />
        ))}
      </ChatTurn>
    )
  })
}

function WritingView({ parts }: { parts: Schema.Live["parts"] }) {
  return (
    <ChatTurn role="assistant">
      {parts.map((part, i) =>
        part.type === "text" ? (
          <ChatMarkdown key={i} source={part.text} />
        ) : (
          <ChatFold
            key={i}
            label={
              <>
                <Glyph icon={BrainIcon} />
                <Text tone="muted">{i === parts.length - 1 ? "Thinking…" : "Reasoning"}</Text>
              </>
            }
          >
            <CodeBlock>{part.text}</CodeBlock>
          </ChatFold>
        ),
      )}
    </ChatTurn>
  )
}

function Waiting({
  message,
  disabled,
  onEdit,
  onSendNow,
}: {
  message: QueuedMessage
  disabled: boolean
  onEdit: () => void
  onSendNow: () => void
}) {
  const { sender, text, files } = message

  return (
    <ChatTurn role="user">
      <Message
        from={sender === undefined ? "me" : "agent"}
        meta={sender === undefined ? "Waiting" : senderHead(sender)}
      >
        {[text, ...files].filter(Boolean).join("\n")}
      </Message>
      {sender === undefined ? (
        <Inline gap="xs" justify="end">
          <Button disabled={disabled} onClick={onEdit} size="xs" variant="ghost">
            Edit
          </Button>
          <Button disabled={disabled} onClick={onSendNow} size="xs" variant="ghost">
            Send now
          </Button>
        </Inline>
      ) : null}
    </ChatTurn>
  )
}

const noReader = (loaded: Loaded | null) =>
  loaded !== null &&
  loaded.before === null &&
  loaded.after === null &&
  loaded.messages.length === 1 &&
  loaded.messages[0]?.id === "unsupported"

type Named = Pick<VibestSession["session"], "title" | "harness" | "provider">

function useConversation(
  where: Where,
  { title, harness, provider }: Named,
  readOnly: boolean,
  summary: React.ReactNode,
  delegation: Delegation,
) {
  const { api } = useApp()
  const disconnected = useDisconnected(where.environmentId)

  const {
    transcript,
    writing,
    queue,
    failed: unread,
    loadOlder,
    echo,
    unecho,
  } = useTranscript(where.sessionId, where.environmentId)

  const requests = useRequests(where)
  const chat = useChat({ ...where, harness, provider })
  const [text, setText] = useState("")
  const [files, setFiles] = useState<Draft["files"]>([])
  const [delivery, setDelivery] = useState<Delivery>("queue")
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const seen = useRef<{ first: string | null; height: number }>({ first: null, height: 0 })
  const unsupported = noReader(transcript)

  const putBack = (draft: Draft) => {
    setText((typed) => [draft.text, typed].filter(Boolean).join("\n\n"))
    setFiles((attached) => [...draft.files, ...attached])
  }

  const send = useMutation({
    mutationFn: (message: Draft & { readonly delivery: Delivery }) => api.sendToSession({ ...where, ...message }),
    onMutate: (message) => {
      if (!unsupported && message.text !== "") echo(message.text)
    },
    onError: (error, message) => {
      unecho(message.text)
      putBack(message)
      failed("Couldn't send the message")(error)
    },
  })

  const takeBack = useMutation({
    mutationFn: ({ messageId }: { readonly messageId: number; readonly sendNow: boolean }) =>
      api.takeBack({ ...where, messageId }),
    onSuccess: (draft, { sendNow }) => {
      if (sendNow) send.mutate({ ...draft, delivery: "steer" })
      else putBack(draft)
    },
    onError: failed("Couldn't take the message back"),
  })

  const answer = useMutation({
    mutationFn: (given: { readonly requestId: string; readonly answer: Request.Answer }) =>
      api.answer({ ...where, ...given }),
    onError: failed("Couldn't answer the agent"),
  })

  const control = (given: Chat.Control, draft?: Draft) =>
    chat.change.mutate(given, {
      onError: (error) => {
        if (draft !== undefined) putBack(draft)
        failed("Couldn't change the agent")(error)
      },
    })

  const attach = async (added: readonly File[]) => {
    const read = await Promise.all(
      added.map(async (file) => ({ name: file.name, content: new Uint8Array(await file.arrayBuffer()) })),
    )

    setFiles((attached) => [...attached, ...read])
  }

  useLayoutEffect(() => {
    const el = scroller.current

    if (el === null || transcript === null) return

    const first = transcript.messages[0]?.id ?? null

    if (seen.current.first !== null && first !== seen.current.first)
      el.scrollTop += el.scrollHeight - seen.current.height
    else if (atBottom.current) el.scrollTop = el.scrollHeight

    seen.current = { first, height: el.scrollHeight }
  }, [transcript, writing, queue, requests])

  const onScroll = () => {
    const el = scroller.current!

    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
    seen.current.height = el.scrollHeight

    if (el.scrollTop < 200) loadOlder()
  }

  const edited = (transcript?.messages ?? []).flatMap((m) =>
    m.parts.flatMap((part) => (part.type === "data-vibest-edit" ? [part.data] : [])),
  )

  const edits = {
    added: edited.reduce((n, e) => n + e.added, 0),
    removed: edited.reduce((n, e) => n + e.removed, 0),
    removedUnknown: edited.some((e) => e.removedUnknown),
    partial: transcript !== null && transcript.before !== null,
  }

  const conversation = (
    <>
      {unread ? <Text tone="destructive">Couldn't read the conversation.</Text> : null}
      {transcript === null ? (
        unread ? null : (
          <Text tone="muted">Loading…</Text>
        )
      ) : transcript.messages.length + transcript.echoes.length + queue.length === 0 ? (
        <Text tone="muted">No messages yet.</Text>
      ) : null}
      {transcript?.messages.map((message) => (
        <MessageView delegation={delegation} key={message.id} message={message} where={where} />
      ))}
      {writing.length === 0 ? null : <WritingView parts={writing} />}
      {transcript?.echoes.map((message, i) => (
        <ChatTurn key={i} role="user">
          <Message from="me" meta="Sent">
            {message}
          </Message>
        </ChatTurn>
      ))}
      {queue.map((message) => (
        <Waiting
          disabled={disconnected || takeBack.isPending}
          key={message.messageId}
          message={message}
          onEdit={() => takeBack.mutate({ messageId: message.messageId, sendNow: false })}
          onSendNow={() => takeBack.mutate({ messageId: message.messageId, sendNow: true })}
        />
      ))}
    </>
  )

  return {
    edits,
    onScroll,
    scroller,
    footer: readOnly ? null : (
      <Stack gap="xs">
        <Composer
          delivery={delivery}
          disabled={send.isPending || disconnected}
          files={files.map((file) => file.name)}
          onDeliveryChange={setDelivery}
          onFileRemove={(index) => setFiles(files.filter((_, i) => i !== index))}
          onFilesAdd={(added) => void attach(added)}
          onSend={() => {
            const draft = { text: text.trim(), files }
            const command = files.length === 0 ? commandOf(draft.text, chat.commands) : undefined
            setText("")
            setFiles([])

            if (command === undefined) send.mutate({ ...draft, delivery })
            else control(command, draft)
          }}
          onValueChange={setText}
          placeholder={`Message ${title}`}
          value={text}
        />
        <AgentControls
          chat={chat}
          disabled={disconnected}
          onChange={(given) => control(given)}
          onCommand={(name) => setText(`/${name} `)}
        />
      </Stack>
    ),
    body: (
      <>
        {unsupported ? summary : conversation}
        {requests.map(({ requestId, asked }) => (
          <RequestCard
            asked={asked}
            disabled={disconnected || answer.isPending}
            key={requestId}
            onAnswer={(given) => answer.mutate({ requestId, answer: given })}
          />
        ))}
      </>
    ),
  }
}

function Conversation({
  where,
  session,
  header,
  summary,
  readOnly,
  delegation,
}: {
  where: Where
  session: Named
  header: (edits: Edits) => React.ReactNode
  summary: React.ReactNode
  readOnly: boolean
  delegation: Delegation
}) {
  const chat = useConversation(where, session, readOnly, summary, delegation)

  return (
    <ChatView footer={chat.footer} header={header(chat.edits)} onScroll={chat.onScroll} scrollRef={chat.scroller}>
      {chat.body}
    </ChatView>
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
      key={sessionId}
      readOnly={card.session.session.state === "archived"}
      summary={<AgentSummary card={card} member={member} />}
      session={card.session.session}
      where={idsOf({ card, member })}
    />
  )
}
