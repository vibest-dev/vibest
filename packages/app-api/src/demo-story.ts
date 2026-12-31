import type { Form } from "@vibest/schema/form"
import type { HarnessTools } from "@vibest/schema/harness-tools"
import type { InboxItem } from "@vibest/schema/inbox-item"
import type { Permission } from "@vibest/schema/permission"
import type { AgentStatus, Session } from "@vibest/schema/session"
import type { SessionModel } from "@vibest/schema/session-model"
import { Transcript } from "@vibest/schema/transcript"

import { diffOf } from "./diff.ts"

export type Mutable<T> = { -readonly [K in keyof T]: T[K] }

export type SessionInfo = typeof Session.Info.Encoded

export type Message = typeof Transcript.Message.Encoded

export type Part = Transcript.Part

export type Delivered = typeof Transcript.Delivered.Encoded

export interface Story {
  readonly info: Mutable<SessionInfo>
  readonly status: AgentStatus
  readonly messages: Message[]
  readonly turn: { executionId: number; startedAt: number; runs: boolean }
  readonly waiting: Array<Mutable<typeof InboxItem.Info.Encoded>>
  readonly permissions: Permission.Info[]
  readonly forms: Form.Info[]
  readonly screen: string
  readonly writing: string
  usage: SessionModel.ContextUsage | null
}

interface Told {
  readonly parts: readonly Part[]
  readonly takes: number
}

type Block = (at: number) => Told

interface TurnEnd {
  readonly outcome?: Transcript.Idle["outcome"]
  readonly failure?: string
}

interface TurnFacts extends TurnEnd {
  readonly startedAt: number
  readonly said: readonly Delivered[]
  readonly runs?: boolean
}

type OpenCode = typeof HarnessTools.TOOLS.opencode.question

type ClaudeTodos = typeof HarnessTools.TOOLS.claude.TodoWrite.input

const SECOND = 1000

export const MINUTE = 60 * SECOND

export interface Place {
  readonly environmentId: string
  readonly projectId: string
  readonly directory: string
}

export const demoId = (prefix: string, n: number) => `${prefix}_${String(n).padStart(12, "0")}DemoDemoDemoDe`

export const demoSession = (
  sessionId: string,
  place: Place,
  title: string,
  more: Partial<SessionInfo> = {},
): Mutable<SessionInfo> => ({
  environmentId: place.environmentId,
  sessionId,
  projectId: place.projectId,
  parentSessionId: null,
  title,
  agent: "general",
  harness: "claude",
  provider: null,
  model: null,
  runtime: "herdr",
  directory: place.directory,
  terminal: null,
  to: [],
  task: null,
  execution: null,
  state: "running",
  needs: null,
  createdAt: Date.now() - 90 * MINUTE,
  activeAt: Date.now(),
  ...more,
})

export const storyteller = (full: Map<string, Part>) => {
  let count = 0

  const nextRef = () => {
    count += 1

    return `demo-${count}`
  }

  const remember = (part: Part): Part => {
    if (part.type === "file" || part.type === "reasoning") full.set(part.providerMetadata.vibest.ref, part)

    if (part.type === "dynamic-tool") full.set(part.callProviderMetadata.vibest.ref, part)

    return Transcript.summary(part)
  }

  const step =
    (
      toolName: string,
      kind: Transcript.ToolKind,
      title: string,
      {
        input,
        output,
        failed = false,
        goesOn = false,
        takes = 0.4,
        exitCode,
        after = [],
      }: {
        input?: Transcript.ToolPart["input"]
        output?: Transcript.ToolPart["input"]
        failed?: boolean
        goesOn?: boolean
        takes?: number
        exitCode?: number
        after?: readonly Part[]
      } = {},
    ): Block =>
    (at) => {
      const ref = nextRef()
      const call = Transcript.toolCall({ ref, toolCallId: ref, toolName, kind, title, input, startedAt: at })
      const ends = { failed, output, endedAt: at + takes * SECOND, exitCode }

      return {
        parts: [
          remember(goesOn ? call : Transcript.toolResult(call, ends)),
          ...after.map((part) =>
            part.type === "data-vibest-edit" ? { ...part, data: { ...part.data, toolCallId: ref } } : part,
          ),
        ],
        takes: takes * SECOND,
      }
    }

  return {
    remember,
    file: (filename: string, mediaType: string, url: string) => {
      const part = remember(Transcript.file(nextRef(), { mediaType, url, filename }))

      return part.type === "file" ? [part] : []
    },
    say:
      (text: string, takes = 3): Block =>
      () => ({ parts: [{ type: "text", text }], takes: takes * SECOND }),
    think:
      (takes = 4): Block =>
      () => ({ parts: [Transcript.reasoning(nextRef())], takes: takes * SECOND }),
    note:
      (text: string): Block =>
      () => ({ parts: [Transcript.notice("compacted", text)], takes: 0 }),
    run: (command: string, takes = 2) => step("Bash", "command", command, { takes, exitCode: 0 }),
    fail: (command: string, exitCode = 1, takes = 2) =>
      step("Bash", "command", command, { failed: true, takes, exitCode }),
    running: (command: string) => step("Bash", "command", command, { goesOn: true, takes: 12 }),
    read: (path: string, after: readonly Part[] = []) => step("Read", "read", path, { after }),
    search: (pattern: string) => step("Grep", "search", pattern),
    look: (query: string) => step("WebSearch", "web", query, { takes: 3 }),
    use: (toolName: string, title: string, output = "") => step(toolName, "other", title, { output, takes: 1 }),
    ask: (questions: OpenCode["input"]["Type"]["questions"], answers: OpenCode["output"]["Type"]["answers"]) =>
      step("question", "other", "Question", { input: { questions }, output: { answers } }),
    plan: (plan: string) => step("ExitPlanMode", "other", "Plan", { input: { plan }, output: { plan } }),
    todos: (title: string, todos: ClaudeTodos["Type"]["todos"]) =>
      step("TodoWrite", "other", title, { input: { todos }, output: { newTodos: todos } }),
    edit: (path: string, patch: string) => {
      const after = diffOf(patch).map(({ added, removed }) => ({
        type: "data-vibest-edit" as const,
        data: { path, added, removed },
      }))

      return step("Edit", "edit", path, { output: patch, after })
    },
    launch: (title: string, sessionId: string, environmentId: string) =>
      step("Bash", "command", `vibest run --title "${title}"`, {
        after: [{ type: "data-vibest-session", data: { sessionId, environmentId, title } }],
      }),
  }
}

export type Storyteller = ReturnType<typeof storyteller>

const filesOf = (parts: readonly Part[]): Transcript.Idle["files"] => {
  const files = new Map<string, Transcript.FileCounts>()

  for (const part of parts) {
    if (part.type !== "data-vibest-edit") continue
    const { path, added = 0, removed = 0 } = part.data
    const known = files.get(path)

    files.set(path, { path, added: added + (known?.added ?? 0), removed: removed + (known?.removed ?? 0) })
  }

  return [...files.values()]
}

const commandsOf = (parts: readonly Part[]): Transcript.Idle["commands"] => {
  const commands = parts.filter(
    (part) =>
      part.type === "dynamic-tool" &&
      part.state !== "output-denied" &&
      part.callProviderMetadata.vibest.kind === "command",
  )

  return {
    total: commands.length,
    failed: commands.filter((part) => part.type === "dynamic-tool" && part.state === "output-error").length,
  }
}

export const endTurn = (
  { messages, turn, info: { harness } }: Pick<Story, "info" | "messages" | "turn">,
  endedAt: number,
  { outcome = "completed", failure }: TurnEnd = {},
) => {
  const { executionId, startedAt } = turn

  const parts = messages.flatMap((message) => (message.metadata.executionId === executionId ? message.parts : []))

  const idle = {
    outcome,
    ...(failure !== undefined && { error: { message: failure } }),
    allocatedAt: startedAt,
    endedAt,
    files: filesOf(parts),
    commands: commandsOf(parts),
  }

  turn.runs = false
  messages.push({
    id: `idle:${executionId}`,
    role: "system",
    metadata: { harness, time: endedAt, executionId },
    parts: [{ type: "data-vibest-idle", data: idle }],
  })
}

export const tellTurn = (
  story: Pick<Story, "info" | "messages" | "turn">,
  { startedAt, said, runs = false, ...ends }: TurnFacts,
  blocks: readonly Block[],
) => {
  const { info, messages, turn } = story
  const executionId = turn.executionId + 1
  const { harness } = info
  let time = startedAt

  Object.assign(turn, { executionId, startedAt, runs })

  const add = (role: Message["role"], parts: readonly Part[], delivered?: readonly Delivered[]) =>
    messages.push({
      id: `${info.sessionId}-${messages.length + 1}`,
      role,
      metadata: { harness, time, executionId, ...(delivered !== undefined && { delivered }) },
      parts: [...parts],
    })

  if (said.length > 0) add("user", [{ type: "text", text: said.map(({ text }) => text).join("\n\n") }], said)

  for (const block of blocks) {
    const { parts, takes } = block(time)

    add("assistant", parts)
    time += takes
  }

  if (!runs) endTurn(story, time, ends)
}
