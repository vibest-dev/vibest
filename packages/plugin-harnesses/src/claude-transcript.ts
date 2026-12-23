import { Transcript as T } from "@vibest/schema/transcript"
import { Option, Predicate, Schema } from "effect"

import { activeBranch, lineDiff, transcriptBuilder, type EditOf } from "./transcript.ts"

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

const TITLE_KEYS = ["description", "command", "file_path", "path", "pattern", "url", "query", "prompt", "skill"]

const PATH_KEYS = ["file_path"]

const EDIT_TOOLS = new Set(["Write", "Edit", "MultiEdit"])

const Patch = Schema.Struct({
  type: Schema.optional(Schema.String),
  content: Schema.optional(Schema.String),
  structuredPatch: Schema.Array(Schema.Struct({ lines: Schema.Array(Schema.String) })),
})

const decodePatch = Schema.decodeUnknownOption(Patch)

const patchCounts = (detail: Schema.Json | undefined) =>
  Option.match(decodePatch(detail), {
    onNone: () => undefined,
    onSome: (patch) => {
      if (patch.type === "create" && patch.structuredPatch.length === 0)
        return { added: T.lineCount(patch.content ?? ""), removed: 0 }

      const lines = patch.structuredPatch.flatMap((hunk) => hunk.lines)

      return {
        added: lines.filter((line) => line.startsWith("+")).length,
        removed: lines.filter((line) => line.startsWith("-")).length,
      }
    },
  })

const snippetCounts = (toolName: string, input: Schema.Json) => {
  switch (toolName) {
    case "Write":
      return { added: T.lineCount(T.field(input, ["content"]) ?? ""), removed: 0 }
    case "Edit":
      return lineDiff(T.field(input, ["old_string"]) ?? "", T.field(input, ["new_string"]) ?? "")
    case "MultiEdit": {
      const edits = Predicate.isObject(input) && "edits" in input && Array.isArray(input.edits) ? input.edits : []

      return edits.reduce<{ added: number; removed: number }>(
        (sum, one) => {
          const counts = lineDiff(T.field(one, ["old_string"]) ?? "", T.field(one, ["new_string"]) ?? "")

          return { added: sum.added + counts.added, removed: sum.removed + counts.removed }
        },
        { added: 0, removed: 0 },
      )
    }
  }

  return undefined
}

const claudeEdit: EditOf = (toolName, input, detail) => {
  const path = T.field(input, PATH_KEYS)
  const counts = path === undefined ? undefined : (patchCounts(detail) ?? snippetCounts(toolName, input))

  return path === undefined || counts === undefined || !EDIT_TOOLS.has(toolName) ? [] : [{ path, ...counts }]
}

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
    if (record?.uuid === undefined) continue
    const content = record.message?.content
    const parallelCall = record.type === "assistant" && messages.has(record.message?.id ?? "")

    const itsResult =
      active.has(record.parentUuid ?? "") &&
      Array.isArray(content) &&
      content.some((block) => block.type === "tool_result")

    if (parallelCall || itsResult) active.add(record.uuid)
  }

  return active
}

const steeredPrompt = (attachment: ClaudeRecord["attachment"]) =>
  attachment?.type === "queued_command" && (attachment.commandMode ?? "prompt") === "prompt"
    ? attachment.prompt
    : undefined

export const claudeTranscript: T.Decode = (lines) => {
  const transcript = transcriptBuilder("claude", claudeEdit)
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

    if (block.type === "tool_use" && block.id !== undefined && block.name !== undefined) {
      const input = block.input ?? {}

      return transcript.add(
        ref,
        at,
        T.toolCall({ ref, toolCallId: block.id, toolName: block.name, title: T.titleOf(input, TITLE_KEYS), input }),
      )
    }

    transcript.add(ref, at, T.notice("unsupported", `a Claude ${block.type} block`))
  }

  const userBlocks = (
    ref: string,
    at: string | undefined,
    blocks: ReadonlyArray<Block>,
    detail: Schema.Json | undefined,
  ) => {
    const results = blocks.filter((block) => block.type === "tool_result")
    const own = results.length === 1 ? detail : undefined

    for (const result of results)
      if (result.tool_use_id !== undefined)
        transcript.resolve(
          result.tool_use_id,
          result.is_error === true ? { error: outputOf(result.content) } : { output: outputOf(result.content) },
          own,
        )

    if (results.length > 0) return

    const parts = blocks.flatMap((block): Array<T.Part> =>
      block.type === "text"
        ? block.text
          ? [{ type: "text", text: block.text }]
          : []
        : [T.notice("unsupported", `a Claude ${block.type} block`)],
    )

    if (parts.length > 0) transcript.user(ref, at, parts)
  }

  shown.forEach((line, i) => {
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
      if (Predicate.isString(content)) return transcript.user(line.ref, at, [{ type: "text", text: content }])

      return userBlocks(line.ref, at, content, record.toolUseResult)
    }

    if (record.type === "assistant" && Array.isArray(content))
      content.forEach((block, n) => assistantBlock(n === 0 ? line.ref : `${line.ref}.${n}`, at, block))
  })

  return transcript.messages
}

export const claudeTranscriptPath = (source: {
  readonly userHome: string
  readonly directory: string
  readonly harnessSessionId: string
}) =>
  `${source.userHome}/.claude/projects/${source.directory.replace(/[^a-zA-Z0-9]/g, "-")}/${source.harnessSessionId}.jsonl`
