import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import type { Transcript as Schema } from "@vibest/schema/transcript"
import { type AgentCard, firstBranch } from "@vibest/state/project-focus"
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
import { Option, Predicate, Schema as EffectSchema } from "effect"
import {
  ArchiveIcon,
  BrainIcon,
  FilePenIcon,
  GitBranchIcon,
  GlobeIcon,
  InfoIcon,
  SparkleIcon,
  SquareIcon,
  WrenchIcon,
} from "lucide-react"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import type * as React from "react"

import { useApp, useLive } from "../app.tsx"
import { sessionKey } from "../queries.ts"
import { NotFound, StatusWord } from "./common.tsx"
import { cardOf, projectLink, rememberProject, useGroup, useProjectData } from "./project-data.ts"
import { agentLink, IssueIcon, issueLink, latestReply, stateWord } from "./project.tsx"
import { type Transcript as Loaded, useTranscript } from "./transcript.ts"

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
  readonly issuesOn: ProjectMember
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
              <Text mono nowrap size="xs" tone="destructive">
                −{edits.removed}
              </Text>
            </Inline>
          )}
          {archived ? null : (
            <>
              <Button
                aria-label="Stop"
                disabled={stop.isPending || status !== "working"}
                onClick={() => stop.mutate()}
                size="icon-sm"
                title="Stop"
                variant="ghost"
              >
                <SquareIcon />
              </Button>
              <AlertDialog>
                <AlertDialogTrigger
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
                      disabled={archive.isPending}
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
          <Chip key={issue.issueId} render={issueLink(issuesOn, issue.issueId)}>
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

type Part = Schema.Part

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

  if (part.type !== "dynamic-tool") return null

  return (
    <Stack gap="xs">
      <CodeBlock>{shown(part.input)}</CodeBlock>
      {part.state === "output-available" ? <CodeBlock>{shown(part.output)}</CodeBlock> : null}
      {part.state === "output-error" ? <CodeBlock>{part.errorText}</CodeBlock> : null}
    </Stack>
  )
}

function ToolView({ part, where }: { part: Schema.ToolPart; where: Where }) {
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

const RUN = /^\s*vibest\s+run\b/

const RUN_TITLE = /--title\s+(?:"([^"]+)"|'([^']+)')/

const runCommand = (part: Part): string | null => {
  if (part.type !== "dynamic-tool" || part.state !== "output-available") return null

  const command = Predicate.isObject(part.input) && "command" in part.input ? part.input.command : undefined

  return Predicate.isString(command) && RUN.test(command) ? command : null
}

const Ack = EffectSchema.Struct({
  sessionId: EffectSchema.String,
  environmentId: EffectSchema.optional(EffectSchema.NullOr(EffectSchema.String)),
})

const decodeAck = EffectSchema.decodeUnknownOption(Ack)

const decodeAckLine = EffectSchema.decodeUnknownOption(EffectSchema.fromJsonString(Ack))

const ackOf = (output: EffectSchema.Json) =>
  Predicate.isString(output)
    ? output
        .split("\n")
        .map((line) => Option.getOrUndefined(decodeAckLine(line.trim())))
        .findLast(Predicate.isNotUndefined)
    : Option.getOrUndefined(decodeAck(output))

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

function DelegatedRun({
  part,
  command,
  where,
  delegation,
}: {
  part: Schema.ToolPart
  command: string
  where: Where
  delegation: Delegation
}) {
  const { api } = useApp()
  const ref = part.callProviderMetadata.vibest.ref

  const read = useQuery({
    queryKey: ["transcript-part", where.environmentId, where.sessionId, ref, part.state],
    queryFn: () => api.part(where.sessionId, where.environmentId, ref),
  })

  const full = read.data
  const ack = full?.type === "dynamic-tool" && full.state === "output-available" ? ackOf(full.output) : undefined
  const environmentId = ack?.environmentId ?? where.environmentId

  const listed = delegation.sessions.find(
    (s) => s.session.sessionId === ack?.sessionId && s.session.environmentId === environmentId,
  )

  const fetched = useQuery({
    queryKey: sessionKey(environmentId, ack?.sessionId ?? ""),
    queryFn: () => api.session(ack!.sessionId, environmentId),
    enabled: ack !== undefined && listed === undefined,
  })

  if (!read.isPending && ack === undefined)
    return (
      <ChatTurn role="assistant">
        <ToolView part={part} where={where} />
      </ChatTurn>
    )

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

  const quoted = RUN_TITLE.exec(command)
  const title = quoted?.[1] ?? quoted?.[2] ?? child?.session.title ?? "Delegated task"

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

function PartView({ part, role, where }: { part: Part; role: "user" | "assistant"; where: Where }) {
  switch (part.type) {
    case "text":
      return role === "user" ? <Message from="me">{part.text}</Message> : <ChatMarkdown source={part.text} />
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
    case "dynamic-tool":
      return <ToolView part={part} where={where} />

    case "data-vibest-edit":
      return (
        <ChatLine data-kind="edit">
          <Glyph icon={FilePenIcon} />
          <Text mono size="xs" truncate>
            {part.data.path}
          </Text>
          <Text size="xs" tone="success">
            +{part.data.added}
          </Text>
          <Text size="xs" tone="destructive">
            −{part.data.removed}
          </Text>
        </ChatLine>
      )
    case "data-vibest-notice":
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
  const groups: Part[][] = []

  for (const part of message.parts) {
    const last = groups.at(-1)

    if (runCommand(part) !== null || last === undefined || runCommand(last[0]!) !== null) groups.push([part])
    else last.push(part)
  }

  return groups.map((parts, g) => {
    const first = parts[0]!
    const command = runCommand(first)

    return command !== null && first.type === "dynamic-tool" ? (
      <DelegatedRun command={command} delegation={delegation} key={g} part={first} where={where} />
    ) : (
      <ChatTurn key={g} role={message.role}>
        {parts.map((part, i) => (
          <PartView key={i} part={part} role={message.role} where={where} />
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

  const edits = {
    added: edited.reduce((n, e) => n + e.added, 0),
    removed: edited.reduce((n, e) => n + e.removed, 0),
    partial: transcript !== null && transcript.before !== null,
  }

  return {
    edits,
    onScroll,
    scroller,
    footer: readOnly ? null : (
      <Composer
        delivery={delivery}
        disabled={send.isPending}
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
  readOnly,
  delegation,
}: {
  where: Where
  title: string
  header: (edits: Edits) => React.ReactNode
  summary: React.ReactNode
  readOnly: boolean
  delegation: Delegation
}) {
  const chat = useConversation(where, title, readOnly, summary, delegation)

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

  const member = found.group.members.find((m) => m.environmentId === card.session.session.environmentId) ?? found.member

  return (
    <Conversation
      header={(edits) => <AgentHeader card={card} edits={edits} issuesOn={found.member} member={member} />}
      delegation={{
        sessions: found.group.sessions,
        memberOf: (s) =>
          found.group.members.find(
            (m) => m.environmentId === s.session.environmentId && m.project.project.projectId === s.session.projectId,
          ) ?? member,
      }}
      key={sessionId}
      readOnly={card.session.session.state === "archived"}
      summary={<AgentSummary card={card} member={member} />}
      title={card.session.session.title}
      where={idsOf({ card, member })}
    />
  )
}
