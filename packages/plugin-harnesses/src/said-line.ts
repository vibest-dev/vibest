import { isJsonObject } from "@vibest/schema/json"
import { Transcript as T } from "@vibest/schema/transcript"
import { Option, Predicate, Schema } from "effect"

export interface Entry {
  readonly type?: unknown
  readonly role?: unknown
  readonly status?: unknown
  readonly is_error?: unknown
  readonly isError?: unknown
  readonly exitCode?: unknown
  readonly exit_code?: unknown
}

export type Unsaid = (entry: Entry) => boolean

const SHORT = 1000

const COMMAND_KEYS = ["command", "CommandLine"]

const INPUTS = new Set(["input", "arguments", "args"])

const BESIDE = new Set(["toolUseResult", "details", "signature", "usage", "snapshot"])

const STEERED = "queued_command"

const decodeEntry = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

export const saidLine =
  (unsaid: Unsaid) =>
  ({ ref, text }: T.Line): T.Line => {
    if (text.length <= SHORT) return { ref, text }

    const kept = (key: string, value: Schema.Json) => {
      if (BESIDE.has(key)) return undefined

      if (INPUTS.has(key)) return { command: T.field(value, COMMAND_KEYS) }

      if (key === "data") return Predicate.isString(value) ? "" : undefined

      if (key === "thinking" && Predicate.isString(value)) return value && "…"

      if (!isJsonObject(value)) return value

      if (key === "attachment" && value.type !== STEERED) return undefined

      return unsaid(value) ? { ...value, content: "", output: "" } : value
    }

    return {
      ref,
      text: Option.match(decodeEntry(text), { onNone: () => "{", onSome: (entry) => JSON.stringify(entry, kept) }),
    }
  }
