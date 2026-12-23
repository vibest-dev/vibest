import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, type FileSystem, Option, Predicate, Schema } from "effect"

import { creating, type FileChange, overwriting, patchOf, replacing } from "./patch.ts"
import { readLines } from "./transcript-file.ts"
import { activeBranch, type Attached, type Step, transcriptBuilder, writtenTodos } from "./transcript.ts"

const Source = Schema.Struct({
  media_type: Schema.optional(Schema.String),
  data: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
})

const Block = Schema.Struct({
  type: Schema.String,
  text: Schema.optional(Schema.String),
  title: Schema.optional(Schema.NullOr(Schema.String)),
  source: Schema.optional(Source),
  thinking: Schema.optional(Schema.String),
  id: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  input: Schema.optional(Schema.Json),
  tool_use_id: Schema.optional(Schema.String),
  content: Schema.optional(Schema.Json),
  is_error: Schema.optional(Schema.Boolean),
})

type Block = typeof Block.Type

const Content = Schema.Union([Schema.String, Schema.Array(Block)])

const Link = Schema.Struct({
  type: Schema.optional(Schema.Json),
  uuid: Schema.optional(Schema.String),
  parentUuid: Schema.optional(Schema.NullOr(Schema.String)),
  logicalParentUuid: Schema.optional(Schema.NullOr(Schema.String)),
})

type Link = typeof Link.Type

const ClaudeRecord = Schema.Struct({
  ...Link.fields,
  type: Schema.String,
  subtype: Schema.optional(Schema.String),
  isMeta: Schema.optional(Schema.Boolean),
  isSidechain: Schema.optional(Schema.Boolean),
  isCompactSummary: Schema.optional(Schema.Boolean),
  timestamp: Schema.optional(Schema.String),
  message: Schema.optional(Schema.Struct({ id: Schema.optional(Schema.String), content: Content })),
  attachment: Schema.optional(
    Schema.Struct({
      type: Schema.String,
      commandMode: Schema.optional(Schema.String),
      prompt: Schema.optional(Content),
    }),
  ),
  toolUseResult: Schema.optional(Schema.Json),
})

type ClaudeRecord = typeof ClaudeRecord.Type

const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(ClaudeRecord))

const decodeLink = Schema.decodeUnknownOption(Schema.fromJsonString(Link))

const MESSAGE_TYPES = new Set(["user", "assistant"])

const KINDS = {
  Bash: "command",
  PowerShell: "command",
  Write: "edit",
  Edit: "edit",
  MultiEdit: "edit",
  NotebookEdit: "edit",
  Read: "read",
  Glob: "search",
  Grep: "search",
  WebFetch: "web",
  WebSearch: "web",
  Agent: "agent",
  Task: "agent",
} as const

const Hunk = Schema.Struct({
  oldStart: Schema.Int,
  oldLines: Schema.Int,
  newStart: Schema.Int,
  newLines: Schema.Int,
  lines: Schema.Array(Schema.String),
})

const Patch = Schema.Struct({
  type: Schema.optional(Schema.String),
  content: Schema.optional(Schema.String),
  structuredPatch: Schema.Array(Hunk),
})

const decodePatch = Schema.decodeUnknownOption(Patch)

const changeOf = (path: string, { toolName, input, detail }: Step): FileChange | undefined => {
  const patch = Option.getOrUndefined(decodePatch(detail))
  const changed = (hunks: ReadonlyArray<typeof Hunk.Type>) => ({ path, patch: patchOf(path, hunks) })

  if (patch?.type === "create") return creating(path, patch.content ?? "")

  if (patch !== undefined) return changed(patch.structuredPatch)

  switch (toolName) {
    case "Write":
      return overwriting(path, T.field(input, ["content"]) ?? "")
    case "Edit":
      return changed([replacing(T.field(input, ["old_string"]) ?? "", T.field(input, ["new_string"]) ?? "")])
    case "NotebookEdit":
      return changed([replacing(T.field(detail, ["old_source"]) ?? "", T.field(input, ["new_source"]) ?? "")])
  }

  return undefined
}

const claudeEdits = (step: Step): ReadonlyArray<FileChange> => {
  const path = T.field(step.input, ["file_path", "notebook_path"])
  const change = path === undefined ? undefined : changeOf(path, step)

  return change === undefined ? [] : [change]
}

export const CLAUDE_STEPS = { harness: "claude", kinds: KINDS, edits: claudeEdits }

const Status = T.Todo.fields.status

const isStatus = Schema.is(Status)

const decodeCreated = Schema.decodeUnknownOption(
  Schema.Struct({ task: Schema.Struct({ id: Schema.String, subject: Schema.String }) }),
)

const decodeListed = Schema.decodeUnknownOption(
  Schema.Struct({
    tasks: Schema.Array(Schema.Struct({ id: Schema.String, subject: Schema.String, status: Status })),
  }),
)

const FIRST_TASK = "1"

const taskList = (before?: ReadonlyMap<string, T.Todo>) => {
  const tasks = new Map(before)
  let complete = before !== undefined
  let lacking = false

  const created = (detail: Step["detail"]) => {
    const made = Option.getOrUndefined(decodeCreated(detail))?.task

    if (made !== undefined) tasks.set(made.id, { text: made.subject, status: "pending" })

    if (made?.id === FIRST_TASK) complete = true

    return made !== undefined
  }

  const updated = (input: Step["input"]) => {
    const id = T.field(input, ["taskId"]) ?? ""
    const known = tasks.get(id)
    const status = T.field(input, ["status"])

    if (known === undefined) return false

    if (status === "deleted") tasks.delete(id)
    else
      tasks.set(id, {
        text: T.field(input, ["subject"]) ?? known.text,
        status: isStatus(status) ? status : known.status,
      })

    return true
  }

  const listed = (detail: Step["detail"]) => {
    const all = Option.getOrUndefined(decodeListed(detail))?.tasks

    if (all === undefined) return false
    complete = true
    tasks.clear()

    for (const { id, subject, status } of all) tasks.set(id, { text: subject, status })

    return true
  }

  const todos = ({ toolName, input, detail }: Step) => {
    if (toolName === "TodoWrite") return writtenTodos(input)

    const known =
      (toolName === "TaskCreate" && created(detail)) ||
      (toolName === "TaskUpdate" && updated(input)) ||
      (toolName === "TaskList" && listed(detail))

    if (toolName === "TaskCreate" || toolName === "TaskUpdate") lacking ||= !complete

    return known ? [...tasks.values()] : undefined
  }

  return { tasks, todos, lacksEarlier: () => lacking }
}

const answersCall = (content: typeof Content.Type | undefined) =>
  Array.isArray(content) && content.some((block) => block.type === "tool_result")

const outputOf = (content: Schema.Json | undefined): string =>
  Predicate.isString(content)
    ? content
    : Array.isArray(content)
      ? content.flatMap((block) => T.field(block, ["text"]) ?? []).join("\n")
      : ""

const activeRecords = (links: ReadonlyArray<Link | undefined>, records: ReadonlyArray<ClaudeRecord | undefined>) => {
  const active = activeBranch(
    links.flatMap((link) =>
      link?.uuid === undefined
        ? []
        : [{ id: link.uuid, parent: link.parentUuid ?? link.logicalParentUuid ?? undefined }],
    ),
  )

  const messages = new Set(
    records.flatMap((record) => (active.has(record?.uuid ?? "") ? (record?.message?.id ?? []) : [])),
  )

  for (const record of records) {
    if (record?.uuid === undefined || !active.has(record.parentUuid ?? "")) continue
    const parallelCall = record.type === "assistant" && messages.has(record.message?.id ?? "")

    if (parallelCall || answersCall(record.message?.content)) active.add(record.uuid)
  }

  return active
}

const ENTERED = new Set(["prompt", "task-notification"])

const steeredPrompt = (attachment: ClaudeRecord["attachment"]) =>
  attachment?.type === "queued_command" && ENTERED.has(attachment.commandMode ?? "prompt")
    ? attachment.prompt
    : undefined

const FIRST_TAG = /^\s*<([a-z-]+)>/

const within = (text: string, tag: string) => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text)?.[1] ?? ""

const EXIT_CODE = /^Exit code (\d+)(?:\n|$)/

const FILES = new Set(["image", "document"])

const attachedOf = ({ type, source, title }: Block): Attached | undefined => {
  if (!FILES.has(type) || source === undefined) return undefined
  const mediaType = source.media_type ?? (type === "image" ? "image/png" : "application/pdf")

  return {
    mediaType,
    url: source.data === undefined ? (source.url ?? "") : `data:${mediaType};base64,${source.data}`,
    ...(title && { filename: title }),
  }
}

const decodeBlocks = Schema.decodeUnknownOption(Schema.Array(Block))

const filesOf = (content: Schema.Json | undefined) =>
  Option.getOrElse(decodeBlocks(content), () => []).flatMap((block) => attachedOf(block) ?? [])

const decode = (
  lines: ReadonlyArray<T.Line>,
  { todos }: ReturnType<typeof taskList>,
  until?: string,
): ReadonlyArray<T.Message> => {
  const transcript = transcriptBuilder({ ...CLAUDE_STEPS, todos })

  let shell = ""
  const shown = lines.filter((line) => line.text.trim() !== "")
  const links = shown.map((line) => Option.getOrUndefined(decodeLink(line.text)))
  const records = shown.map((line) => Option.getOrUndefined(decodeRecord(line.text)))
  const active = activeRecords(links, records)

  const assistantBlock = (ref: string, at: string | undefined, block: Block) => {
    if (block.type === "text")
      return block.text ? transcript.add(ref, at, { type: "text", text: block.text }) : undefined

    if (block.type === "thinking")
      return block.thinking ? transcript.add(ref, at, T.reasoning(ref, block.thinking)) : undefined

    if (block.type === "redacted_thinking") return

    if (block.type === "tool_use" && block.id !== undefined && block.name !== undefined)
      return transcript.call(ref, at, {
        ref,
        toolCallId: block.id,
        toolName: block.name,
        input: block.input ?? {},
      })

    transcript.add(ref, at, T.notice("unsupported", `a Claude ${block.type} block`))
  }

  const said = (ref: string, at: string | undefined, text: string) => {
    switch (FIRST_TAG.exec(text)?.[1]) {
      case "local-command-stdout":
      case "local-command-stderr":
      case "local-command-caveat":
        return
      case "command-name":
      case "command-message": {
        const command = `${within(text, "command-name")} ${within(text, "command-args")}`.trim()

        return transcript.user(ref, at, [{ type: "text", text: command }])
      }

      case "bash-input":
      case "bash-stdout": {
        if (text.includes("<bash-input>")) {
          shell = ref
          transcript.ran(ref, at, "Bash", within(text, "bash-input"))
        }

        if (!text.includes("<bash-stdout>")) return
        const printed = [within(text, "bash-stdout"), within(text, "bash-stderr")].filter((out) => out !== "")

        return transcript.resolve(shell, { output: printed.join("\n") }, { at })
      }

      case "task-notification":
        return transcript.add(ref, at, {
          type: "data-vibest-background",
          data: { text: within(text, "summary") },
        })
    }

    transcript.user(ref, at, [{ type: "text", text }])
  }

  const userBlocks = (
    ref: string,
    at: string | undefined,
    blocks: ReadonlyArray<Block>,
    detail: Schema.Json | undefined,
  ) => {
    const results = blocks.filter((block) => block.type === "tool_result")
    const own = results.length === 1 ? detail : undefined

    for (const { tool_use_id, is_error, content } of results) {
      if (tool_use_id === undefined) continue
      const output = outputOf(content)
      const exit = is_error === true ? EXIT_CODE.exec(output) : null

      transcript.resolve(tool_use_id, is_error === true ? { error: output.slice(exit?.[0].length ?? 0) } : { output }, {
        at,
        detail: own,
        files: filesOf(content),
        ...(exit !== null && { exitCode: Number(exit[1]) }),
      })
    }

    if (results.length > 0) return

    const [only] = blocks

    if (blocks.length === 1 && only?.type === "text") return said(ref, at, only.text ?? "")

    const parts = blocks.flatMap((block, n): Array<T.Part> => {
      const file = attachedOf(block)

      if (file !== undefined) return [T.file(`${ref}.${n}`, file.mediaType, file.url, file.filename)]

      if (block.type !== "text") return [T.notice("unsupported", `a Claude ${block.type} block`)]

      return block.text ? [{ type: "text", text: block.text }] : []
    })

    if (parts.length > 0) transcript.user(ref, at, parts)
  }

  const end = shown.findIndex((line) => line.ref === until)

  shown.slice(0, end < 0 ? undefined : end).forEach((line, i) => {
    const record = records[i]

    if (record === undefined) {
      const link = links[i]

      if (link === undefined || (MESSAGE_TYPES.has(String(link.type)) && active.has(link.uuid ?? "")))
        transcript.add(line.ref, undefined, T.notice("unsupported", "a Claude transcript line vibest cannot read"))

      return
    }

    if (record.uuid === undefined || !active.has(record.uuid) || record.isSidechain === true) return
    const at = record.timestamp
    const steered = steeredPrompt(record.attachment)
    const content = steered ?? record.message?.content

    if (record.type === "system" && record.subtype === "compact_boundary")
      return transcript.add(line.ref, at, T.notice("compacted", "The conversation was compacted"))

    if (
      (record.type === "user" || steered !== undefined) &&
      content !== undefined &&
      record.isMeta !== true &&
      record.isCompactSummary !== true
    ) {
      if (Predicate.isString(content)) return said(line.ref, at, content)

      return userBlocks(line.ref, at, content, record.toolUseResult)
    }

    if (record.type === "assistant" && Array.isArray(content))
      content.forEach((block, n) => assistantBlock(n === 0 ? line.ref : `${line.ref}.${n}`, at, block))
  })

  return transcript.messages
}

export const claudeTranscript: T.Decode = (lines) => decode(lines, taskList())

export const claudeTranscriptPath = (source: {
  readonly userHome: string
  readonly directory: string
  readonly harnessSessionId: string
}) =>
  `${source.userHome}/.claude/projects/${source.directory.replace(/[^a-zA-Z0-9]/g, "-")}/${source.harnessSessionId}.jsonl`

export const claudeTranscriptReader = (fs: FileSystem.FileSystem): Harness.TranscriptReader => {
  const earlier = new Map<string, { readonly from: number; readonly tasks: ReadonlyMap<string, T.Todo> }>()

  return Effect.fnUntraced(function* (source, from, onePart) {
    const key = source.harnessSessionId
    const read = (at: number) => readLines(fs, claudeTranscriptPath(source), key, at)
    const lines = yield* read(from)
    const list = taskList()
    const messages = decode(lines, list)

    if (from === 0 || onePart === true || !list.lacksEarlier()) return messages

    if (earlier.get(key)?.from !== from) {
      const before = taskList()
      decode(yield* read(0), before, lines[0]?.ref)
      earlier.set(key, { from, tasks: before.tasks })
    }

    return decode(lines, taskList(earlier.get(key)?.tasks))
  })
}
