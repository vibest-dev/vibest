import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, type FileSystem, Option, Predicate, Schema } from "effect"

import { countsOf, type FileChange, type Hunk, replacing } from "./patch.ts"
import { type Decode, openLines, readOnce, sizeOf } from "./transcript-file.ts"
import { activeBranch, type Dialect, type Step, TITLE_KEYS, transcriptBuilder } from "./transcript.ts"

const Block = Schema.Struct({
  type: Schema.String,
  text: Schema.optional(Schema.String),
  thinking: Schema.optional(Schema.String),
  id: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  input: Schema.optional(Schema.Json),
  tool_use_id: Schema.optional(Schema.String),
  content: Schema.optional(Schema.Json),
  is_error: Schema.optional(Schema.Boolean),
  title: Schema.optional(Schema.Json),
  source: Schema.optional(Schema.Json),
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
  pluginPrompt: Schema.optional(Schema.Struct({ text: Schema.String })),
  attachment: Schema.optional(
    Schema.Struct({
      type: Schema.String,
      commandMode: Schema.optional(Schema.String),
      prompt: Schema.optional(Content),
      content: Schema.optional(Schema.Json),
    }),
  ),
  toolUseResult: Schema.optional(Schema.Json),
})

type ClaudeRecord = typeof ClaudeRecord.Type

const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(ClaudeRecord))

const decodeLink = Schema.decodeUnknownOption(Schema.fromJsonString(Link))

interface Read {
  readonly link: Link | undefined
  readonly record: ClaudeRecord | undefined
}

const recordIn = readOnce((text): Read => {
  const record = Option.getOrUndefined(decodeRecord(text))

  return { link: record ?? Option.getOrUndefined(decodeLink(text)), record }
})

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

const Patch = Schema.Struct({
  type: Schema.optional(Schema.String),
  content: Schema.optional(Schema.String),
  structuredPatch: Schema.Array(Schema.Struct({ lines: Schema.Array(Schema.String) })),
})

const decodePatch = Schema.decodeUnknownOption(Patch)

const strings = (input: Schema.Json | undefined, before: string, after: string) =>
  replacing(T.field(input, [before]) ?? "", T.field(input, [after]) ?? "")

const editsIn = (input: Schema.Json) =>
  Predicate.isObject(input) && "edits" in input && Array.isArray(input.edits) ? input.edits : []

const EDITS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"])

const hunksIn = ({ toolName, input, detail }: Step): ReadonlyArray<Hunk> => {
  switch (toolName) {
    case "Write":
      return [replacing("", T.field(input, ["content"]) ?? "")]
    case "NotebookEdit":
      return [replacing(T.field(detail, ["old_source"]) ?? "", T.field(input, ["new_source"]) ?? "")]
    case "MultiEdit":
      return editsIn(input).map((edit) => strings(edit, "old_string", "new_string"))
    default:
      return [strings(input, "old_string", "new_string")]
  }
}

const editedIn = ({ toolName, input }: Step) =>
  EDITS.has(toolName) ? T.field(input, ["file_path", "notebook_path"]) : undefined

export const claudeChange = (step: Step): FileChange | undefined => {
  const path = editedIn(step)

  return path === undefined ? undefined : { path, hunks: hunksIn(step) }
}

const claudeEdits = (step: Step): ReadonlyArray<T.FileCounts> => {
  const path = editedIn(step)

  if (path === undefined) return []
  const patch = Option.getOrUndefined(decodePatch(step.detail))

  if (patch === undefined && step.toolName === "Write") return [{ path }]
  const created = patch?.type === "create" ? [replacing("", patch.content ?? "")] : undefined

  return [{ path, ...countsOf(created ?? patch?.structuredPatch ?? hunksIn(step)) }]
}

export const CLAUDE: Dialect = { harness: "claude", kinds: KINDS, titleKeys: TITLE_KEYS, editsOf: claudeEdits }

const answersCall = (content: typeof Content.Type | undefined) =>
  Array.isArray(content) && content.some((block) => block.type === "tool_result")

const outputOf = (content: Schema.Json | undefined): string =>
  Predicate.isString(content)
    ? content
    : Array.isArray(content)
      ? content.flatMap((block) => (Predicate.isString(block) ? block : (T.field(block, ["text"]) ?? []))).join("\n")
      : ""

const decodeAttached = Schema.decodeUnknownOption(
  Schema.Struct({
    type: Schema.Literals(["image", "document"]),
    title: Schema.optional(Schema.NullOr(Schema.String)),
    source: Schema.Struct({ media_type: Schema.String, data: Schema.String }),
  }),
)

const attachedOf = (block: Block | Schema.Json): T.Attached | undefined =>
  Option.getOrUndefined(
    Option.map(decodeAttached(block), ({ title, source: { media_type, data } }) => ({
      mediaType: media_type,
      url: `data:${media_type};base64,${data}`,
      filename: title ?? undefined,
    })),
  )

const filesOf = (content: Schema.Json | undefined) =>
  Array.isArray(content) ? content.flatMap((block) => attachedOf(block) ?? []) : []

const activeRecords = (
  links: ReadonlyArray<Link | undefined>,
  records: ReadonlyArray<ClaudeRecord | undefined>,
  shown: string | undefined,
) => {
  const active = activeBranch(
    links.flatMap((link) =>
      link?.uuid === undefined
        ? []
        : [{ id: link.uuid, parent: link.parentUuid ?? link.logicalParentUuid ?? undefined }],
    ),
    shown,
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

const EXIT_CODE = /^Exit code (\d+)/

const INTERRUPTED = /^\[Request interrupted by user(?: for tool use)?\]$/

const SHOWN_ELSEWHERE = new Set(["/compact", "/model", "/effort"])

export const claudeTranscript: Decode = (lines, shownRef) => {
  const transcript = transcriptBuilder(CLAUDE)
  let shell = ""
  const shown = lines.filter((line) => line.text.trim() !== "")
  const read = shown.map(recordIn)
  const links = read.map(({ link }) => link)
  const records = read.map(({ record }) => record)
  const active = activeRecords(links, records, links[shown.findIndex(({ ref }) => ref === shownRef)]?.uuid)

  const assistantBlock = (ref: string, at: string | undefined, block: Block) => {
    if (block.type === "text")
      return block.text ? transcript.add(ref, at, { type: "text", text: block.text }) : undefined

    if (block.type === "thinking") return block.thinking ? transcript.add(ref, at, T.reasoning(ref)) : undefined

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
        if (SHOWN_ELSEWHERE.has(within(text, "command-name"))) return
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

        return transcript.resolve(shell, { at, output: () => within(text, "bash-stdout") })
      }

      case "task-notification":
        return transcript.reported(ref, at, within(text, "summary"))
    }

    if (INTERRUPTED.test(text)) return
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
      const failed = is_error === true
      const exit = failed ? EXIT_CODE.exec(outputOf(content)) : null

      transcript.resolve(tool_use_id, {
        at,
        failed,
        output: () => outputOf(content),
        detail: own,
        exitCode: exit === null ? undefined : Number(exit[1]),
        files: filesOf(content),
      })
    }

    if (results.length > 0) return

    const [only] = blocks

    if (blocks.length === 1 && only?.type === "text") return said(ref, at, only.text ?? "")

    const parts = blocks.flatMap((block, n): Array<T.Part> => {
      const attached = attachedOf(block)

      if (attached !== undefined) return [T.file(`${ref}.${n}`, attached)]

      if (block.type !== "text") return [T.notice("unsupported", `a Claude ${block.type} block`)]

      return block.text ? [{ type: "text", text: block.text }] : []
    })

    if (parts.length > 0) transcript.user(ref, at, parts)
  }

  shown.forEach((line, i) => {
    const record = records[i]

    if (record === undefined) {
      const link = links[i]

      if (link === undefined || (MESSAGE_TYPES.has(String(link.type)) && active.has(link.uuid ?? "")))
        transcript.add(line.ref, undefined, T.notice("unsupported", "a Claude transcript line Vibest cannot read"))

      return
    }

    if (record.uuid === undefined || !active.has(record.uuid) || record.isSidechain === true) return
    const at = record.timestamp
    const steered = steeredPrompt(record.attachment)
    const content = steered ?? record.pluginPrompt?.text ?? record.message?.content

    if (record.attachment?.type === "hook_additional_context")
      return transcript.given(outputOf(record.attachment.content))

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

export const claudeTranscriptPath = (source: {
  readonly userHome: string
  readonly configDir?: string | undefined
  readonly directory: string
  readonly harnessSessionId: string
}) =>
  `${source.configDir ?? `${source.userHome}/.claude`}/projects/${source.directory.replace(/[^a-zA-Z0-9]/g, "-")}/${source.harnessSessionId}.jsonl`

const SKIPPED = ['{"type":"file-history-snapshot"']

export const claudeReader = (fs: FileSystem.FileSystem): Harness.TranscriptReader => ({
  configDirEnv: "CLAUDE_CONFIG_DIR",
  file: (source) => Effect.succeed(claudeTranscriptPath(source)),
  version: sizeOf(fs),
  open: openLines(fs, (lines, shown) => Effect.sync(() => ({ messages: claudeTranscript(lines, shown) })), SKIPPED),
})
