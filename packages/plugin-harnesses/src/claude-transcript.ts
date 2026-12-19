import { Transcript as T } from "@vibest/schema/transcript"
import { Option, Predicate, Schema } from "effect"

import { transcriptBuilder, type EditOf } from "./transcript.ts"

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
  message: Schema.optional(Schema.Struct({ content: Schema.Union([Schema.String, Schema.Array(Block)]) })),
})

type ClaudeRecord = typeof ClaudeRecord.Type

const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(ClaudeRecord))

const decodeLink = Schema.decodeUnknownOption(Schema.fromJsonString(Link))

const MESSAGE_TYPES = new Set(["user", "assistant"])

const TITLE_KEYS = ["description", "command", "file_path", "path", "pattern", "url", "query", "prompt", "skill"]

const PATH_KEYS = ["file_path"]

const claudeEdit: EditOf = (toolName, input) => {
  const path = T.field(input, PATH_KEYS)

  if (path === undefined) return undefined

  switch (toolName) {
    case "Write":
      return { path, added: T.lineCount(T.field(input, ["content"]) ?? ""), removed: 0 }
    case "Edit":
      return {
        path,
        added: T.lineCount(T.field(input, ["new_string"]) ?? ""),
        removed: T.lineCount(T.field(input, ["old_string"]) ?? ""),
      }
    case "MultiEdit": {
      const edits = Predicate.isObject(input) && "edits" in input && Array.isArray(input.edits) ? input.edits : []

      return edits.reduce<typeof T.Edit.Type>(
        (sum, one) => ({
          path,
          added: sum.added + T.lineCount(T.field(one, ["new_string"]) ?? ""),
          removed: sum.removed + T.lineCount(T.field(one, ["old_string"]) ?? ""),
        }),
        { path, added: 0, removed: 0 },
      )
    }
  }

  return undefined
}

const outputOf = (content: Schema.Json | undefined): string =>
  Predicate.isString(content)
    ? content
    : Array.isArray(content)
      ? content.flatMap((block) => T.field(block, ["text"]) ?? []).join("\n")
      : ""

const activeBranch = (records: ReadonlyArray<Link | undefined>) => {
  const byUuid = new Map<string, Link>()
  let last: string | undefined

  for (const record of records)
    if (record?.uuid !== undefined) {
      byUuid.set(record.uuid, record)
      last = record.uuid
    }

  const active = new Set<string>()

  for (let id = last; id !== undefined && !active.has(id);) {
    active.add(id)
    const record = byUuid.get(id)
    id = record?.parentUuid ?? record?.logicalParentUuid ?? undefined
  }

  return active
}

export const claudeTranscript: T.Decode = (lines) => {
  const transcript = transcriptBuilder("claude", claudeEdit)
  const shown = lines.filter((line) => line.text.trim() !== "")
  const links = shown.map((line) => Option.getOrUndefined(decodeLink(line.text)))
  const records = shown.map((line) => Option.getOrUndefined(decodeRecord(line.text)))
  const active = activeBranch(links)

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

  const userBlocks = (ref: string, at: string | undefined, blocks: ReadonlyArray<Block>) => {
    const results = blocks.filter((block) => block.type === "tool_result")

    for (const result of results)
      if (result.tool_use_id !== undefined)
        transcript.resolve(
          result.tool_use_id,
          result.is_error === true ? { error: outputOf(result.content) } : { output: outputOf(result.content) },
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
    const content = record.message?.content

    if (record.type === "system" && record.subtype === "compact_boundary")
      return transcript.add(line.ref, at, T.notice("compacted", "The conversation was compacted"))

    if (record.type === "user" && content !== undefined && record.isMeta !== true && record.isCompactSummary !== true) {
      if (Predicate.isString(content)) return transcript.user(line.ref, at, [{ type: "text", text: content }])

      return userBlocks(line.ref, at, content)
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
