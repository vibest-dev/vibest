import { Buffer } from "buffer"

import type { WatchFrame } from "@vibest/state/watch-state"

import { streamFailureMessage } from "./refusal.ts"

export const STREAM_FAILURE_EVENT = "effect/http-api/stream/failure"

const HEAD_END = [13, 10, 13, 10]
const BLOCK_END = [10, 10]

const find = (bytes: Uint8Array, needle: readonly number[]): number => {
  const [first = -1] = needle

  for (let i = bytes.indexOf(first); i >= 0 && i + needle.length <= bytes.length; i = bytes.indexOf(first, i + 1)) {
    if (needle.every((b, j) => bytes[i + j] === b)) return i
  }

  return -1
}

const text = (bytes: Uint8Array): string => Buffer.from(bytes.slice()).toString("utf8")

export interface Block {
  readonly event: string
  readonly body: string
}

export type CloneBlock =
  | { readonly kind: "progress"; readonly line: string }
  | { readonly kind: "done"; readonly projectId: string; readonly directory: string }
  | { readonly kind: "failure"; readonly message: string }

export const decodeCloneBlock = (block: Block): CloneBlock | null => {
  if (block.event === STREAM_FAILURE_EVENT) return { kind: "failure", message: streamFailureMessage(block.body) }

  if (block.event !== "message") return null

  const step: { readonly progress?: string; readonly projectId?: string; readonly directory?: string } = JSON.parse(
    block.body,
  )

  if (step.progress !== undefined) return { kind: "progress", line: step.progress }

  if (step.projectId !== undefined) {
    return { kind: "done", projectId: step.projectId, directory: step.directory ?? "" }
  }

  return null
}

const blockOf = (text: string): Block | null => {
  let event = "message"
  const data: string[] = []

  for (const line of text.replaceAll("\r", "").split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim()
    else if (line.startsWith("data:")) data.push(line.slice(5).trimStart())
  }

  return data.length === 0 ? null : { event, body: data.join("\n") }
}

const frame = ({ event, body }: Block): WatchFrame => {
  if (event === "message") return { result: [JSON.parse(body)] }

  const error = (() => {
    try {
      return JSON.parse(body)
    } catch {
      return { message: body }
    }
  })()

  return { error: { ...error, _tag: error?._tag ?? event } }
}

export interface Refusal {
  readonly tag: string
  readonly version: string
  readonly protocol: number
  readonly generation: number | null
}

export class SseResponse {
  status = 0
  private pending = new Uint8Array(0)

  blocks(bytes: Uint8Array): Block[] {
    const joined = new Uint8Array(this.pending.length + bytes.length)

    joined.set(this.pending)
    joined.set(bytes, this.pending.length)
    this.pending = joined

    if (this.status === 0) {
      const end = find(this.pending, HEAD_END)

      if (end < 0) return []

      this.status = Number(text(this.pending.subarray(0, end)).split(" ")[1]) || -1
      this.pending = this.pending.subarray(end + HEAD_END.length)
    }

    if (this.status !== 200) return []

    const found: Block[] = []

    for (let end = find(this.pending, BLOCK_END); end >= 0; end = find(this.pending, BLOCK_END)) {
      const next = blockOf(text(this.pending.subarray(0, end)))

      this.pending = this.pending.subarray(end + BLOCK_END.length)

      if (next) found.push(next)
    }

    return found
  }

  push(bytes: Uint8Array): WatchFrame[] {
    return this.blocks(bytes).map(frame)
  }

  messages(bytes: Uint8Array): string[] {
    return this.blocks(bytes).flatMap((block) => (block.event === "message" ? [block.body] : []))
  }

  errorText(): string {
    return text(this.pending)
  }

  refusal(): Refusal {
    try {
      const { _tag, version, protocol, generation } = JSON.parse(text(this.pending))

      return {
        tag: String(_tag ?? ""),
        version: String(version ?? ""),
        protocol: Number(protocol ?? 0),
        generation: generation === undefined || generation === null ? null : Number(generation),
      }
    } catch {
      return { tag: "", version: "", protocol: 0, generation: null }
    }
  }
}
