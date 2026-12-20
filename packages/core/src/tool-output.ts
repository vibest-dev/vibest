import type { CodeMode } from "@vibest/schema/codemode"
import { ProjectId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import type { Mcp } from "@vibest/schema/mcp"
import { SPILL_BYTES, type Spilled } from "@vibest/schema/spill"
import { Text } from "@vibest/schema/text"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Option, Predicate, Schema } from "effect"
import { Digest } from "effect/crypto"

import { PlatformNode } from "./effect/platform.ts"
import { Spill } from "./spill.ts"

export * as ToolOutput from "./tool-output.ts"

export const MAX_LINES = 2_000
export const MAX_BYTES = 50 * 1024

const encoder = new TextEncoder()
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" })

export const countLines = (text: string): number => {
  if (text === "") return 0
  let count = 1

  for (let index = text.indexOf("\n"); index !== -1 && index < text.length - 1; index = text.indexOf("\n", index + 1)) {
    count++
  }

  return count
}

export const afterLines = (text: string, count: number): number => {
  let index = 0

  for (let line = 0; line < count; line++) {
    const next = text.indexOf("\n", index)

    if (next === -1) return text.length
    index = next + 1
  }

  return index
}

export const utf8ByteLength = (text: string): number => encoder.encode(text).byteLength

export const byteBoundary = (text: string, budget: number): number => {
  const index = encoder.encodeInto(text, new Uint8Array(Math.max(0, budget))).read

  if (index === text.length || index === 0) return index
  const before = text.charCodeAt(index - 1)
  const after = text.charCodeAt(index)

  if (before < 0x80 && after < 0x80) return before === 13 && after === 10 ? index - 1 : index
  const start = text.lastIndexOf("\n", index - 1) + 1

  return start + (graphemes.segment(text.slice(start, index + 2)).containing(index - start)?.index ?? index - start)
}

const decodeBase64Option = Schema.decodeUnknownOption(Schema.Uint8ArrayFromBase64)

const decodeBase64 = (raw: string): Uint8Array =>
  Option.getOrElse(decodeBase64Option(raw.replace(/\s+/g, "")), () => new Uint8Array())

const sliceTextItems = <Item>(input: {
  readonly items: ReadonlyArray<Item>
  readonly shownLength: number
  readonly getText: (item: Item) => string | undefined
  readonly withText: (item: Item, text: string) => Item
  readonly makeMarker: () => Item
}): Array<Item> => {
  const bounded: Array<Item> = []
  let remaining = input.shownLength
  let separator = false
  let marked = false

  for (const item of input.items) {
    const text = input.getText(item)

    if (text === undefined) {
      bounded.push(item)
      continue
    }

    if (separator && remaining > 0) remaining--
    separator = text !== "" && !text.endsWith("\n")

    if (!marked && remaining >= text.length) {
      bounded.push(item)
      remaining -= text.length
      continue
    }

    if (remaining > 0) bounded.push(input.withText(item, Text.cut(text, remaining, "")))

    if (!marked) bounded.push(input.makeMarker())
    remaining = 0
    marked = true
  }

  if (!marked) bounded.push(input.makeMarker())

  return bounded
}

const MIME_EXTENSIONS = new Map([
  ["image/png", ".png"],
  ["image/jpeg", ".jpg"],
  ["image/gif", ".gif"],
  ["image/webp", ".webp"],
  ["image/svg+xml", ".svg"],
  ["application/pdf", ".pdf"],
  ["application/json", ".json"],
  ["text/plain", ".txt"],
  ["text/markdown", ".md"],
  ["text/html", ".html"],
])

const extensionForMime = (mimeType: string): string => MIME_EXTENSIONS.get(Spill.baseMime(mimeType)) ?? ".bin"

const stripTrailingLineBreak = (text: string, end: number): string =>
  text.slice(0, text.endsWith("\r\n", end) ? end - 2 : text.endsWith("\n", end) ? end - 1 : end)

const joinParts = (parts: ReadonlyArray<string>): string =>
  parts.reduce((joined, part) => (joined === "" || joined.endsWith("\n") ? joined + part : `${joined}\n${part}`), "")

export interface TruncateCallInput {
  readonly redact?: Redaction | undefined
  readonly server: string
  readonly tool: string
  readonly result: Mcp.CallResult
  readonly maxBytes?: number | undefined
  readonly projectId?: string | undefined
}

export type Redaction = (text: string) => string

const unredacted: Redaction = (text) => text

export interface TruncateResourceInput {
  readonly redact?: Redaction | undefined
  readonly server: string
  readonly uri: string
  readonly result: Mcp.ReadResourceResult
  readonly maxBytes?: number | undefined
  readonly projectId?: string | undefined
}

export interface BoundTextInput {
  readonly text: string
  readonly label: string
  readonly projectId: string | undefined
}

export interface TruncateExecutionOptions {
  readonly redact?: Redaction | undefined
  readonly projectId?: string | undefined
}

export interface SpillAnswerInput {
  readonly text: string
  readonly label: string
  readonly outputType: Effect.Effect<string>
  readonly redact?: Redaction | undefined
  readonly session?: { readonly projectId: string; readonly sessionId: string } | undefined
}

const itemCount = (text: string): number | undefined => {
  const value: unknown = JSON.parse(text)

  if (Array.isArray(value)) return value.length

  return Predicate.hasProperty(value, "data") && Array.isArray(value.data) ? value.data.length : undefined
}

export interface Interface {
  readonly spillAnswer: (input: SpillAnswerInput) => Effect.Effect<Spilled | undefined>
  readonly truncateCallResult: (input: TruncateCallInput) => Effect.Effect<Mcp.CallResult>
  readonly truncateResourceResult: (input: TruncateResourceInput) => Effect.Effect<Mcp.ReadResourceResult>
  readonly truncateExecutionResult: (
    result: CodeMode.ExecutionResult,
    options?: TruncateExecutionOptions,
  ) => Effect.Effect<CodeMode.ExecutionResult>
  readonly boundText: (input: BoundTextInput) => Effect.Effect<string>
  readonly boundServerInfo: (info: Mcp.ServerInfo, projectId: string | undefined) => Effect.Effect<Mcp.ServerInfo>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/ToolOutput") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const layout = yield* Layout
    const spill = yield* Spill.Service
    const digest = yield* Digest.Digest
    const defaultDir = layout.toolOutput

    const projects = yield* fs
      .readDirectory(layout.scratchRoot)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []))

    yield* Effect.forkScoped(
      Effect.forEach([defaultDir, ...projects.filter(Schema.is(ProjectId)).map(layout.scratchpadDir)], spill.cleanup, {
        discard: true,
      }),
    )

    const saveMedia = (projectId: string | undefined, label: string, bytes: Uint8Array, mimeType: string) =>
      spill.save({ projectId, label, extension: extensionForMime(mimeType), content: { bytes, mimeType } }).pipe(
        Effect.map(({ file, failure }) =>
          failure === undefined
            ? { file, text: `[Binary resource (${mimeType}, ${bytes.byteLength} bytes) saved to ${file}]` }
            : {
                file: undefined,
                text: `[Binary resource (${mimeType}, ${bytes.byteLength} bytes) could not be saved: ${failure}]`,
              },
        ),
      )

    const formatMarker = (
      text: string,
      end: number,
      shown: string,
      totalLines: number,
      file: string,
      failure: string | undefined,
    ): string => {
      const shownLines = countLines(text.slice(0, end))

      const lastLineCut =
        shownLines > 0 &&
        shown.length < text.length &&
        !text.startsWith("\n", shown.length) &&
        !text.startsWith("\r\n", shown.length)

      const range = shownLines === 0 ? "0 lines" : `lines 1-${shownLines}`

      const savedPart =
        failure === undefined ? `full output saved to ${file}` : `full output could not be saved: ${failure}`

      return `[showing ${range} of ${totalLines}${lastLineCut ? " (last line cut)" : ""}; ${savedPart}]`
    }

    const spillText = (input: {
      readonly text: string
      readonly maxBytes: number
      readonly projectId: string | undefined
      readonly label: string
    }) =>
      Effect.gen(function* () {
        const totalLines = countLines(input.text)
        const end = Math.min(afterLines(input.text, MAX_LINES), byteBoundary(input.text, input.maxBytes))
        const shown = stripTrailingLineBreak(input.text, end)

        const { file, failure } = yield* spill.save({
          projectId: input.projectId,
          label: input.label,
          extension: ".txt",
          content: input.text,
        })

        const marker = formatMarker(input.text, end, shown, totalLines, file, failure)

        return { shown, file, failure, marker }
      })

    const truncateCallResult = Effect.fn("ToolOutput.truncateCallResult")(function* (
      input: TruncateCallInput,
    ): Effect.fn.Return<Mcp.CallResult> {
      if (input.result.truncated !== undefined) return input.result
      const maxBytes = input.maxBytes ?? MAX_BYTES

      const normalizedContent: Array<Mcp.CallContent> = []
      let savedMediaFile: string | undefined

      const redact = input.redact ?? unredacted

      for (const item of input.result.content) {
        if (item.type === "media") {
          const saved = yield* saveMedia(
            input.projectId,
            `${input.server}_${input.tool}`,
            decodeBase64(item.data),
            item.mimeType,
          )

          savedMediaFile ??= saved.file
          normalizedContent.push({ type: "text", text: saved.text })
          continue
        }

        normalizedContent.push({ ...item, text: redact(item.text) })
      }

      const textParts = normalizedContent.flatMap((item) => (item.type === "text" ? [item.text] : []))
      const baseText = joinParts(textParts)

      const structuredText =
        input.result.structured !== undefined ? redact(JSON.stringify(input.result.structured, null, 2)) : undefined

      const structuredFits =
        structuredText === undefined ||
        (countLines(baseText) + countLines(structuredText) <= MAX_LINES &&
          utf8ByteLength(baseText) + utf8ByteLength(structuredText) <= maxBytes)

      if (countLines(baseText) <= MAX_LINES && utf8ByteLength(baseText) <= maxBytes && structuredFits) {
        return {
          ...input.result,
          content: normalizedContent,
          truncated: false,
          ...(savedMediaFile !== undefined && { outputFile: savedMediaFile }),
        }
      }

      const contentForSlice: ReadonlyArray<Mcp.CallContent> =
        structuredText !== undefined
          ? [...normalizedContent, { type: "text", text: structuredText }]
          : normalizedContent

      const text = structuredText !== undefined ? joinParts([...textParts, structuredText]) : baseText

      const { shown, file, failure, marker } = yield* spillText({
        text,
        maxBytes,
        projectId: input.projectId,
        label: `${input.server}_${input.tool}`,
      })

      const bounded = sliceTextItems({
        items: contentForSlice,
        shownLength: shown.length,
        getText: (item) => (item.type === "text" ? item.text : undefined),
        withText: (_item, sliced): Mcp.CallContent => ({ type: "text", text: sliced }),
        makeMarker: (): Mcp.CallContent => ({ type: "text", text: marker }),
      })

      return {
        isError: input.result.isError,
        content: bounded,
        truncated: true,
        ...(failure === undefined && { outputFile: file }),
      }
    })

    const truncateResourceResult = Effect.fn("ToolOutput.truncateResourceResult")(function* (
      input: TruncateResourceInput,
    ): Effect.fn.Return<Mcp.ReadResourceResult> {
      if (input.result.truncated !== undefined) return input.result
      const maxBytes = input.maxBytes ?? MAX_BYTES

      const normalizedContents: Array<Mcp.ResourceContent> = []
      let savedBlobFile: string | undefined

      const redact = input.redact ?? unredacted

      for (const item of input.result.contents) {
        if (item.blob !== undefined) {
          const mimeType = item.mimeType ?? "application/octet-stream"
          const saved = yield* saveMedia(input.projectId, `${input.server}_resource`, decodeBase64(item.blob), mimeType)
          savedBlobFile ??= saved.file
          normalizedContents.push({ uri: item.uri, mimeType: "text/plain", text: saved.text })
          continue
        }

        normalizedContents.push(item.text === undefined ? item : { ...item, text: redact(item.text) })
      }

      const textParts = normalizedContents.flatMap((item) => (item.text !== undefined ? [item.text] : []))
      const text = joinParts(textParts)
      const totalLines = countLines(text)

      if (totalLines <= MAX_LINES && utf8ByteLength(text) <= maxBytes) {
        return {
          ...input.result,
          contents: normalizedContents,
          truncated: false,
          ...(savedBlobFile !== undefined && { outputFile: savedBlobFile }),
        }
      }

      const { shown, file, failure, marker } = yield* spillText({
        text,
        maxBytes,
        projectId: input.projectId,
        label: `${input.server}_resource`,
      })

      const bounded = sliceTextItems({
        items: normalizedContents,
        shownLength: shown.length,
        getText: (item) => item.text,
        withText: (item, sliced) => ({ ...item, text: sliced }),
        makeMarker: () => ({ uri: input.result.uri, mimeType: "text/plain", text: marker }),
      })

      return {
        uri: input.result.uri,
        contents: bounded,
        truncated: true,
        ...(failure === undefined && { outputFile: file }),
      }
    })

    const truncateExecutionResult = Effect.fn("ToolOutput.truncateExecutionResult")(function* (
      result: CodeMode.ExecutionResult,
      options?: TruncateExecutionOptions,
    ): Effect.fn.Return<CodeMode.ExecutionResult> {
      if (result.truncated !== undefined) return result

      const redact = options?.redact ?? unredacted
      const logsText = redact(result.logs.join("\n"))
      const logsOver = countLines(logsText) > MAX_LINES || utf8ByteLength(logsText) > MAX_BYTES
      let nextLogs = result.logs
      let truncated = false
      let outputFile: string | undefined

      if (logsOver) {
        const { shown, file, failure, marker } = yield* spillText({
          text: logsText,
          maxBytes: MAX_BYTES,
          projectId: options?.projectId,
          label: "codemode_logs",
        })

        nextLogs = shown.length > 0 ? [shown, marker] : [marker]
        truncated = true

        if (failure === undefined) outputFile = file
      }

      const logsOnly = truncated
        ? { ...result, logs: nextLogs, truncated: true, ...(outputFile !== undefined && { outputFile }) }
        : result

      if (result.outcome === "failed") {
        const message = redact(result.error.message)

        if (countLines(message) <= MAX_LINES && utf8ByteLength(message) <= MAX_BYTES) return logsOnly

        return {
          ...result,
          logs: nextLogs,
          ...(outputFile !== undefined && { outputFile }),
          error: {
            ...result.error,
            message: yield* boundText({ text: message, label: "codemode_error", projectId: options?.projectId }),
          },
          truncated: true,
        }
      }

      const serializedValue = redact(
        result.value === undefined
          ? ""
          : Predicate.isString(result.value)
            ? result.value
            : JSON.stringify(result.value, null, 2),
      )

      const valueOver = countLines(serializedValue) > MAX_LINES || utf8ByteLength(serializedValue) > MAX_BYTES

      if (!valueOver) return logsOnly

      const { shown, file, failure, marker } = yield* spillText({
        text: serializedValue,
        maxBytes: MAX_BYTES,
        projectId: options?.projectId,
        label: "codemode",
      })

      const finalOutputFile = failure === undefined ? file : outputFile

      return {
        ...result,
        value: shown.length > 0 ? `${shown}\n\n${marker}` : marker,
        logs: nextLogs,
        truncated: true,
        ...(finalOutputFile !== undefined && { outputFile: finalOutputFile }),
      }
    })

    const boundText = Effect.fn("ToolOutput.boundText")(function* (input: BoundTextInput) {
      if (countLines(input.text) <= MAX_LINES && utf8ByteLength(input.text) <= MAX_BYTES) return input.text

      const { shown, marker } = yield* spillText({
        text: input.text,
        maxBytes: MAX_BYTES,
        projectId: input.projectId,
        label: input.label,
      })

      return shown.length > 0 ? `${shown}\n\n${marker}` : marker
    })

    const boundServerInfo = (info: Mcp.ServerInfo, projectId: string | undefined) =>
      info.status.type === "failed" || info.status.type === "needs_auth"
        ? Effect.map(boundText({ text: info.status.error, label: `${info.name}_error`, projectId }), (error) => ({
            ...info,
            status: { ...info.status, error },
          }))
        : Effect.succeed(info)

    const spillAnswer = Effect.fn("ToolOutput.spillAnswer")(function* (
      input: SpillAnswerInput,
    ): Effect.fn.Return<Spilled | undefined> {
      if (utf8ByteLength(input.text) <= SPILL_BYTES) return undefined
      const text = (input.redact ?? unredacted)(input.text)

      const hash = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(text))

      const { file, failure } = yield* spill.save({
        projectId: input.session?.projectId,
        sessionId: input.session?.sessionId,
        label: input.label,
        extension: ".json",
        content: text,
        name: `${hash.slice(0, 16)}_${hash.slice(16, 24)}`,
      })

      if (failure !== undefined) return undefined
      const count = itemCount(text)

      return {
        truncated: true,
        outputFile: file,
        byteCount: utf8ByteLength(text),
        outputType: yield* input.outputType,
        ...(count !== undefined && { itemCount: count }),
      }
    })

    return Service.of({
      spillAnswer,
      truncateCallResult,
      truncateResourceResult,
      truncateExecutionResult,
      boundText,
      boundServerInfo,
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Spill.node, PlatformNode.fileSystem, PlatformNode.layout, PlatformNode.digest],
})
