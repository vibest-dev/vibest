import type { Chat } from "@vibest/schema/chat"
import type { Request } from "@vibest/schema/request"
import type { AgentStatus, Session } from "@vibest/schema/session"
import { Transcript } from "@vibest/schema/transcript"

import { diffOf } from "./diff.ts"

export type Mutable<T> = { -readonly [K in keyof T]: T[K] }

export type SessionInfo = typeof Session.Info.Encoded

export type Message = typeof Transcript.Message.Encoded

export type Part = Transcript.Part

export type Fact = typeof Transcript.Turn.Encoded

export type Delivered = typeof Transcript.InboxMessage.Encoded

export interface Story {
  readonly info: Mutable<SessionInfo>
  readonly status: AgentStatus
  readonly messages: Message[]
  readonly turns: Array<Mutable<Fact>>
  readonly waiting: Delivered[]
  readonly requests: Request.Info[]
  readonly screen: string
  readonly writing: Transcript.Live["parts"]
  readonly chat: Chat.Info
}

interface Told {
  readonly parts: readonly Part[]
  readonly takes: number
}

type Block = (at: number) => Told

interface TurnFacts {
  readonly startedAt: number
  readonly said: readonly Delivered[]
  readonly outcome?: Fact["outcome"]
  readonly failure?: string
  readonly runs?: boolean
}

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
    const ref = Transcript.refOf(part)

    if (ref !== undefined) full.set(ref, part)

    return Transcript.summary(part)
  }

  const step =
    (
      toolName: string,
      kind: Transcript.ToolKind,
      title: string,
      input: Transcript.ToolPart["input"],
      result: Transcript.Result | null,
      { takes = 0.4, exitCode, after = [] }: { takes?: number; exitCode?: number; after?: readonly Part[] } = {},
    ): Block =>
    (at) => {
      const ref = nextRef()
      const call = Transcript.toolCall({ ref, toolCallId: ref, toolName, kind, title, input, startedAt: at })
      const ends = { endedAt: at + takes * SECOND, exitCode }

      return {
        parts: [
          remember(result === null ? call : Transcript.toolResult(call, result, ends)),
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
      (text: string, takes = 4): Block =>
      () => ({ parts: [remember(Transcript.reasoning(nextRef(), text))], takes: takes * SECOND }),
    note:
      (text: string): Block =>
      () => ({ parts: [Transcript.notice("compacted", text)], takes: 0 }),
    run: (command: string, output: string, takes = 2) =>
      step("Bash", "command", command, { command }, { output }, { takes, exitCode: 0 }),
    fail: (command: string, error: string, exitCode = 1, takes = 2) =>
      step("Bash", "command", command, { command }, { error: `Exit code ${exitCode}\n${error}` }, { takes, exitCode }),
    running: (command: string) => step("Bash", "command", command, { command }, null, { takes: 12 }),
    read: (path: string, output: string) => step("Read", "read", path, { file_path: path }, { output }),
    search: (pattern: string, output: string) => step("Grep", "search", pattern, { pattern }, { output }),
    look: (query: string, output: string) => step("WebSearch", "web", query, { query }, { output }, { takes: 3 }),
    use: (toolName: string, title: string, output: string) =>
      step(toolName, "other", title, {}, { output }, { takes: 1 }),
    ask: (questions: readonly Request.Question[], chosen: ReadonlyArray<readonly string[]>) => {
      const answers = questions.map(({ question }, n) => `"${question}"="${chosen[n]?.join(", ")}"`).join(", ")

      return step(
        "question",
        "other",
        "Question",
        { questions: questions.map(({ question }) => ({ question })) },
        { output: `User has answered your questions: ${answers}. You can now continue.` },
      )
    },
    edit: (path: string, patch: string) => {
      const after = diffOf(patch).map(({ added, removed }) => ({
        type: "data-vibest-edit" as const,
        data: { path, added, removed },
      }))

      return step("Edit", "edit", path, { file_path: path }, { output: patch }, { after })
    },
    launch: (title: string, sessionId: string, environmentId: string) =>
      step(
        "Bash",
        "command",
        `vibest run --title "${title}"`,
        {},
        { output: sessionId },
        {
          after: [{ type: "data-vibest-session", data: { sessionId, environmentId, title } }],
        },
      ),
  }
}

export type Storyteller = ReturnType<typeof storyteller>

const filesOf = (parts: readonly Part[]): Fact["files"] => {
  const files = new Map<string, Fact["files"][number]>()

  for (const part of parts) {
    if (part.type !== "data-vibest-edit") continue
    const { path, added, removed } = part.data
    const known = files.get(path)

    files.set(path, { path, added: added + (known?.added ?? 0), removed: removed + (known?.removed ?? 0) })
  }

  return [...files.values()]
}

const commandsOf = (parts: readonly Part[]): Fact["commands"] => {
  const commands = parts.filter(
    (part) => part.type === "dynamic-tool" && part.callProviderMetadata.vibest.kind === "command",
  )

  return {
    total: commands.length,
    failed: commands.filter((part) => part.type === "dynamic-tool" && part.state === "output-error").length,
  }
}

export const tellTurn = (
  { info, messages, turns }: Pick<Story, "info" | "messages" | "turns">,
  { startedAt, said, outcome = "completed", failure, runs = false }: TurnFacts,
  blocks: readonly Block[],
) => {
  const executionId = turns.length + 1
  const { harness } = info
  let time = startedAt

  const add = (role: Message["role"], parts: readonly Part[], delivered?: readonly Delivered[]) =>
    messages.push({
      id: `${info.sessionId}-${messages.length + 1}`,
      role,
      metadata: { harness, time, executionId, ...(delivered !== undefined && { delivered }) },
      parts: [...parts],
    })

  if (said.length > 0) add("user", [{ type: "text", text: said.map(({ text }) => text).join("\n\n") }], said)

  const told = blocks.flatMap((block) => {
    const { parts, takes } = block(time)

    add("assistant", parts)
    time += takes

    return parts
  })

  turns.push({
    executionId,
    allocatedAt: startedAt,
    endedAt: runs ? null : time,
    outcome: runs ? null : outcome,
    failure: failure ?? null,
    files: filesOf(told),
    commands: commandsOf(told),
  })
}
