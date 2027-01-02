import { HarnessTools } from "@vibest/schema/harness-tools"
import { Text } from "@vibest/schema/text"
import { Transcript as T } from "@vibest/schema/transcript"
import { Option, Predicate, Schema } from "effect"

export interface Step {
  readonly toolName: string
  readonly input: Schema.Json
  readonly detail: Schema.Json | undefined
  readonly output?: () => string
}

export interface Dialect {
  readonly harness: string
  readonly kinds: Readonly<Record<string, T.ToolKind>>
  readonly titleKeys: ReadonlyArray<string>
  readonly editsOf: (step: Step) => ReadonlyArray<T.FileCounts>
}

export const TITLE_KEYS = [
  "description",
  "command",
  "pattern",
  "file_path",
  "notebook_path",
  "path",
  "url",
  "query",
  "subject",
  "prompt",
  "skill",
]

const TODOS = "To-dos"

const NAMES = new Map([
  ["AskUserQuestion", "Question"],
  ["AskQuestion", "Question"],
  ["ask_user_question", "Question"],
  ["ask_question", "Question"],
  ["question", "Question"],
  ["ask_user", "Question"],
  ["ExitPlanMode", "Plan"],
  ["plan_exit", "Plan"],
  ["CreatePlan", "Plan"],
  ["exit_plan_mode", "Plan"],
  ["TodoWrite", TODOS],
  ["UpdateTodos", TODOS],
  ["ReadTodos", TODOS],
  ["todowrite", TODOS],
  ["todo_write", TODOS],
  ["update_steps", TODOS],
])

const TODO_TEXT = 60

const Todo = Schema.Struct({
  title: Schema.optional(Schema.String),
  content: Schema.optional(Schema.String),
  status: Schema.optional(Schema.String),
})

const decodeTodos = Schema.decodeUnknownOption(
  Schema.Struct({
    todos: Schema.optional(Schema.Array(Todo)),
    steps: Schema.optional(Schema.Array(Todo)),
    merge: Schema.optional(Schema.Boolean),
  }),
)

const MCP = /^mcp__(.+?)__(.+)$/

const nameOf = (toolName: string) => {
  const mcp = MCP.exec(toolName)

  return mcp === null ? (NAMES.get(toolName) ?? toolName) : `${mcp[1]}: ${mcp[2]!.replaceAll("_", " ")}`
}

type Todos = ReadonlyArray<{ readonly text: string; readonly status: string }>

const todosIn = (toolName: string, value: Schema.Json | undefined): Todos | undefined => {
  if (nameOf(toolName) !== TODOS) return undefined
  const found = Option.getOrUndefined(decodeTodos(value))
  const list = found?.merge === true ? undefined : (found?.todos ?? found?.steps)

  return list?.map(({ title, content, status = "pending" }) => ({ text: title ?? content ?? "", status }))
}

const todoTitle = (todos: Todos) => {
  const current =
    todos.find(({ status }) => status === "in_progress") ?? todos.find(({ status }) => status === "pending")

  if (current === undefined) return TODOS
  const text = Text.cut(Text.firstLine(current.text), TODO_TEXT)

  return `${TODOS} · ${text} · ${todos.indexOf(current) + 1} of ${todos.length}`
}

const recordedBy = (tool: HarnessTools.Tool | undefined, detail: Schema.Json | undefined) =>
  tool?.output &&
  Option.getOrElse(Schema.decodeUnknownOption(tool.output)(detail), () =>
    Predicate.isString(detail) ? detail : undefined,
  )

const givenTo = (tool: HarnessTools.Tool | undefined, input: Schema.Json) =>
  tool?.input === undefined ? input : Option.getOrElse(Schema.decodeUnknownOption(tool.input)(input), () => input)

const kindOf = ({ kinds }: Dialect, toolName: string) => kinds[toolName] ?? "other"

export const titleOf = (dialect: Dialect, toolName: string, input: Schema.Json) => {
  const todos = todosIn(toolName, input)

  if (todos !== undefined) return todoTitle(todos)
  const title = T.titleOf(input, dialect.titleKeys)

  if (kindOf(dialect, toolName) !== "other") return title

  return title === "" ? nameOf(toolName) : `${nameOf(toolName)} · ${title}`
}

const RUN = /^\s*vibest\s+run\b/

const RUN_TITLE = /--title(?:\s+|=)(?:"([^"]+)"|'([^']+)'|([^\s"']+))/

const decodeAck = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ sessionId: Schema.String, environmentId: Schema.optional(Schema.NullOr(Schema.String)) }),
  ),
)

const launchOf = (input: Schema.Json, output: () => string): T.Launch | undefined => {
  const command = T.field(input, ["command"])

  if (command === undefined || !RUN.test(command)) return undefined

  const ack = output()
    .split("\n")
    .map((line) => Option.getOrUndefined(decodeAck(line.trim())))
    .findLast(Predicate.isNotUndefined)

  if (ack === undefined) return undefined

  const title = RUN_TITLE.exec(command)

  return {
    sessionId: ack.sessionId,
    environmentId: ack.environmentId ?? null,
    title: title?.[1] ?? title?.[2] ?? title?.[3] ?? null,
  }
}

type At = string | number | undefined

const timeOf = (at: At) => {
  const time = Predicate.isString(at) ? Date.parse(at) : at

  return time === undefined || Number.isNaN(time) ? undefined : time
}

export const activeBranch = (
  records: ReadonlyArray<{ readonly id: string; readonly parent: string | undefined }>,
  shown: string | undefined,
) => {
  const parents = new Map(records.map((record) => [record.id, record.parent]))
  const active = new Set<string>()

  for (const leaf of [records.at(-1)?.id, shown])
    for (let id = leaf; id !== undefined && !active.has(id); id = parents.get(id)) active.add(id)

  return active
}

interface Call {
  readonly ref: string
  readonly toolCallId: string
  readonly toolName: string
  readonly input: Schema.Json
}

interface End {
  readonly at: At
  readonly output: () => string
  readonly failed?: boolean
  readonly denied?: { readonly reason?: string | undefined } | undefined
  readonly detail?: Schema.Json | undefined
  readonly exitCode?: number | undefined
  readonly files?: ReadonlyArray<T.Attached>
}

interface Open {
  readonly parts: Array<T.Part>
  readonly part: T.ToolPart
  readonly input: Schema.Json
}

export const transcriptBuilder = (dialect: Dialect) => {
  const { harness, editsOf } = dialect
  const messages: Array<T.Read> = []
  const open = new Map<string, Open>()
  let assistant: T.Message | undefined

  const metadataOf = (at: At) => {
    const time = timeOf(at)

    return { harness, ...(time !== undefined && { time }) }
  }

  const user = (ref: string, at: At, parts: Array<T.Part>) => {
    assistant = undefined
    messages.push({ id: ref, role: "user", metadata: metadataOf(at), parts })
  }

  const given = (text: string, messageIds?: ReadonlyArray<number>) => {
    const last = messages.at(-1)

    if (last?.role !== "user") return

    messages.splice(-1, 1, {
      ...last,
      given: last.given === undefined ? text : `${last.given}\n\n${text}`,
      ...(messageIds !== undefined && { messageIds }),
    })
  }

  const anchored = (ref: string, anchor: string) => {
    const last = messages.at(-1)

    if (last?.role === "user" && last.id === ref)
      messages.splice(-1, 1, { ...last, anchor, metadata: { ...last.metadata, editable: true } })
  }

  const add = (ref: string, at: At, part: T.Part) => {
    if (assistant === undefined) {
      assistant = { id: ref, role: "assistant", metadata: metadataOf(at), parts: [] }
      messages.push(assistant)
    }

    assistant.parts.push(part)

    return assistant.parts
  }

  const stepOf = (at: At, { ref, toolCallId, toolName, input }: Call) => {
    const tool = HarnessTools.toolOf(harness, toolName)

    return T.toolCall({
      ref,
      toolCallId,
      toolName,
      kind: kindOf(dialect, toolName),
      title: titleOf(dialect, toolName, input),
      input: tool === undefined ? undefined : givenTo(tool, input),
      startedAt: timeOf(at),
    })
  }

  const call = (ref: string, at: At, made: Call) => {
    const part = stepOf(at, made)

    open.set(made.toolCallId, { parts: add(ref, at, part), part, input: made.input })
  }

  const resolve = (toolCallId: string, end: End) => {
    const { at, output, denied, detail, exitCode = 0, files = [] } = end
    const found = open.get(toolCallId)

    if (found === undefined) return

    open.delete(toolCallId)

    const { parts, part, input } = found
    const { toolName } = part
    const { ref } = part.callProviderMetadata.vibest
    const failed = denied === undefined && (end.failed === true || exitCode !== 0)
    const ran = denied === undefined && !failed
    const edits = ran ? editsOf({ toolName, input, detail, output }) : []
    const launch = ran ? launchOf(input, output) : undefined
    const todos = ran ? (todosIn(toolName, detail) ?? todosIn(toolName, input)) : undefined
    const tool = HarnessTools.toolOf(harness, toolName)

    const ended = {
      failed,
      ...(denied !== undefined && { denied }),
      output: ran ? recordedBy(tool, detail) : undefined,
      errorText: failed && tool !== undefined ? output() : undefined,
      endedAt: timeOf(at),
      ...(denied === undefined && exitCode !== 0 && { exitCode }),
      ...(todos !== undefined && { title: todoTitle(todos) }),
    }

    parts.splice(
      parts.indexOf(part),
      1,
      T.toolResult(part, ended),
      ...edits.map((edit) => ({ type: "data-vibest-edit" as const, data: { toolCallId, ...edit } })),
      ...(launch === undefined ? [] : [{ type: "data-vibest-session" as const, data: launch }]),
      ...files.map((file, n) =>
        T.file(`${ref}.file${n}`, { ...file, filename: (file.filename ?? T.pathIn(input))?.split("/").at(-1) }),
      ),
    )
  }

  const ran = (ref: string, at: At, toolName: string, command: string) => {
    const input = { command }
    const part = stepOf(at, { ref, toolCallId: ref, toolName, input })
    const parts: Array<T.Part> = [{ type: "text", text: `!${command}` }, part]
    user(ref, at, parts)
    open.set(ref, { parts, part, input })
  }

  const reported = (ref: string, at: At, title: string) => {
    assistant = undefined
    const step = T.toolCall({ ref, toolCallId: ref, toolName: "Background task", kind: "other", title })
    add(ref, at, T.toolResult(step, { failed: false }))
  }

  return { user, given, anchored, add, call, resolve, ran, reported, messages }
}
