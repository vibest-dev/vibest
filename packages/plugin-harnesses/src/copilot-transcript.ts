import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, type FileSystem, Option, Schema } from "effect"

import { countsIn } from "./patch.ts"
import { edgesOf, openLines, sizeOf } from "./transcript-file.ts"
import { type Step, TITLE_KEYS, transcriptBuilder } from "./transcript.ts"

const Line = Schema.Struct({
  type: Schema.String,
  timestamp: Schema.optional(Schema.String),
  agentId: Schema.optional(Schema.String),
  data: Schema.Struct({
    content: Schema.optional(Schema.String),
    reasoningText: Schema.optional(Schema.String),
    attachments: Schema.optional(
      Schema.Array(Schema.Struct({ assetId: Schema.optional(Schema.String), path: Schema.optional(Schema.String) })),
    ),
    assetId: Schema.optional(Schema.String),
    mimeType: Schema.optional(Schema.String),
    byteLength: Schema.optional(Schema.Int),
    data: Schema.optional(Schema.String),
    toolCallId: Schema.optional(Schema.String),
    toolName: Schema.optional(Schema.String),
    arguments: Schema.optional(Schema.Json),
    isAutopilotContinuation: Schema.optional(Schema.Boolean),
    isUserRequested: Schema.optional(Schema.Boolean),
    success: Schema.optional(Schema.Boolean),
    result: Schema.optional(
      Schema.Struct({
        content: Schema.optional(Schema.String),
        detailedContent: Schema.optional(Schema.String),
        binaryResultsForLlm: Schema.optional(Schema.Array(Schema.Struct({ assetId: Schema.optional(Schema.String) }))),
      }),
    ),
    error: Schema.optional(Schema.Struct({ message: Schema.String, code: Schema.optional(Schema.String) })),
    shellExecution: Schema.optional(Schema.Struct({ exitCode: Schema.optional(Schema.Number) })),
  }),
})

const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(Line))

export const copilotLine = ({ ref, text }: T.Line, isWhole: boolean) => {
  const entry = Option.getOrUndefined(decodeLine(text))

  if (entry === undefined) return { ref, entry }
  const { data, result } = entry.data
  const { content, detailedContent, binaryResultsForLlm } = result ?? {}

  return {
    ref,
    entry: {
      ...entry,
      data: {
        ...entry.data,
        data: isWhole || data === undefined ? data : "",
        result: result && {
          content: isWhole || content === undefined ? content : edgesOf(content),
          counts: detailedContent === undefined ? undefined : countsIn(detailedContent),
          binaryResultsForLlm,
        },
      },
    },
  }
}

const KINDS = {
  bash: "command",
  view: "read",
  edit: "edit",
  create: "edit",
  apply_patch: "edit",
  web_fetch: "web",
  grep: "search",
  glob: "search",
  task: "agent",
} as const

const decodeCounts = Schema.decodeUnknownOption(Schema.Struct({ added: Schema.Int, removed: Schema.Int }))

const copilotEdits = ({ toolName, input, detail }: Step): ReadonlyArray<T.FileCounts> => {
  const path = T.field(input, ["path"])

  if (path === undefined || (toolName !== "edit" && toolName !== "create")) return []

  return [{ path, ...Option.getOrUndefined(decodeCounts(detail)) }]
}

export const copilotTranscript = (lines: ReadonlyArray<ReturnType<typeof copilotLine>>) => {
  const transcript = transcriptBuilder({
    harness: "copilot",
    kinds: KINDS,
    titleKeys: [...TITLE_KEYS, "message"],
    editsOf: copilotEdits,
  })

  const assets = new Map<string, T.Attached>()
  const typed = new Map<string, string>()
  let picturesBeforeMessage: string | undefined

  const picturesOf = (held: ReadonlyArray<{ readonly assetId?: string | undefined }> | undefined) =>
    (held ?? []).flatMap(({ assetId }) => assets.get(assetId ?? "") ?? [])

  for (const { ref, entry } of lines) {
    if (entry === undefined) {
      transcript.add(ref, undefined, T.notice("unsupported", "a Copilot transcript line Vibest cannot read"))
      continue
    }

    if (entry.agentId !== undefined) continue
    const { type, timestamp: at, data } = entry
    const { toolCallId, toolName, content, assetId, mimeType } = data

    if (type === "session.binary_asset" && assetId !== undefined && mimeType?.startsWith("image/")) {
      picturesBeforeMessage ??= ref
      assets.set(assetId, {
        mediaType: mimeType,
        url: `data:${mimeType};base64,${data.data ?? ""}`,
        size: data.byteLength,
      })
    }

    if (type === "user.message" && content !== undefined && !data.isAutopilotContinuation) {
      const files = (data.attachments ?? []).flatMap((attachment, n) => {
        const asset = assets.get(attachment.assetId ?? "")

        return asset === undefined
          ? []
          : [T.file(`${ref}.${n}`, { ...asset, filename: attachment.path?.split("/").at(-1) })]
      })

      transcript.user((files.length > 0 && picturesBeforeMessage) || ref, at, [
        { type: "text", text: content },
        ...files,
      ])
    }

    if (type === "user.message" || type === "assistant.message" || type === "tool.execution_complete")
      picturesBeforeMessage = undefined

    if (type === "assistant.message") {
      if (data.reasoningText) transcript.add(ref, at, T.reasoning(`${ref}.thought`))

      if (content) transcript.add(ref, at, { type: "text", text: content })
    }

    if (type === "tool.user_requested" && toolCallId !== undefined) {
      const command = T.field(data.arguments, ["command"])

      if (command !== undefined) {
        typed.set(toolCallId, ref)
        transcript.ran(ref, at, "bash", command)
      }
    }

    if (type === "tool.execution_start" && toolCallId !== undefined && toolName !== undefined) {
      const plan = toolName === "exit_plan_mode" ? T.field(data.arguments, ["summary"]) : undefined

      if (plan === undefined) transcript.call(ref, at, { ref, toolCallId, toolName, input: data.arguments ?? {} })
      else transcript.add(ref, at, { type: "text", text: plan })
    }

    if (type === "tool.execution_complete" && toolCallId !== undefined) {
      const denied = data.error?.code === "denied"

      transcript.resolve(typed.get(toolCallId) ?? toolCallId, {
        at,
        failed: data.success === false,
        ...(denied && { denied: { reason: data.error?.message } }),
        output: () => data.result?.content ?? data.error?.message ?? "",
        detail: data.result?.counts,
        exitCode: data.shellExecution?.exitCode,
        files: picturesOf(data.result?.binaryResultsForLlm),
      })
    }
  }

  return transcript.messages
}

export const copilotReader = (fs: FileSystem.FileSystem): Harness.TranscriptReader => ({
  configDirEnv: "COPILOT_HOME",
  file: ({ userHome, configDir, harnessSessionId }) =>
    Effect.succeed(`${configDir ?? `${userHome}/.copilot`}/session-state/${harnessSessionId}/events.jsonl`),
  version: sizeOf(fs),
  open: openLines(fs, copilotLine, (lines) => Effect.sync(() => ({ messages: copilotTranscript(lines) }))),
})
