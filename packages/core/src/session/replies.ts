import type { Actor } from "@vibest/schema/event"
import type { Detail, HarnessId } from "@vibest/schema/session"
import { Option, Schema } from "effect"

import { pulls } from "../harness/registry.ts"
import type { HarnessDefinition } from "../plugin/domains.ts"

const decodeJsonObject = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)))

export const jsonObject = (raw: string) => Option.getOrUndefined(decodeJsonObject(raw))

export const guardInputOf = (adapter: HarnessDefinition, raw: string) => {
  if (adapter.guardCall === undefined) return raw
  const event = jsonObject(raw)

  if (event === undefined) return raw
  const call = adapter.guardCall(event)

  return call === undefined ? undefined : JSON.stringify(call)
}

export const promptOf = (adapter: HarnessDefinition, raw: string) => {
  const event = jsonObject(raw)

  return event && adapter.prompt?.(event)
}

export const isUsageLimitError = (error: string | undefined) => {
  const head = error?.split(":")[0]

  return head !== undefined && head !== "" && /rate[_ -]?limits?\b|usage limits?\b|too many requests/i.test(head)
}

const escapeText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

export const envelope = (
  tag: string,
  fields: ReadonlyArray<readonly [string, string]>,
  text: readonly [tag: string, body: string],
) =>
  [
    `<${tag}>`,
    ...fields.flatMap(([k, v]) => (v === "" ? [] : [`<${k}>${escapeText(v)}</${k}>`])),
    `<${text[0]}>`,
    text[1],
    `</${text[0]}>`,
    `</${tag}>`,
  ].join("\n")

export const sessionEnvelope = (
  id: string,
  message: string,
  {
    machine,
    attachments = [],
  }: { readonly machine?: string | undefined; readonly attachments?: ReadonlyArray<string> } = {},
) =>
  envelope(
    "vibest-agent-message",
    [
      ["session-id", id],
      ...(machine === undefined ? [] : ([["machine", machine]] as const)),
      ...attachments.map((file) => ["attachment", file] as const),
    ],
    ["message", message],
  )

export const noticeEnvelope = (message: string) => envelope("vibest-message", [], ["message", message])

export const envelopeOf = (sender: Actor, message: string) => {
  switch (sender.type) {
    case "user":
      return message
    case "vibest":
      return noticeEnvelope(message)
    case "plugin":
      return envelope("vibest-message", [["plugin", sender.plugin]], ["message", message])
    case "session":
      return sessionEnvelope(sender.sessionId, message, { machine: sender.machine })
  }
}

const ENVELOPED =
  /^<(vibest-agent-message|vibest-message)>\n(?:<[a-z-]+>[^\n]*<\/[a-z-]+>\n)*<message>\n([\s\S]*)\n<\/message>\n<\/\1>$/

export const unwrapped = (rendered: string) => ENVELOPED.exec(rendered)?.[2] ?? rendered

const unescapeField = (value: string) => value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")

const fieldLines = (rendered: string) => {
  if (ENVELOPED.exec(rendered) === null) return undefined
  const head = rendered.slice(0, rendered.indexOf("\n<message>\n"))
  const fields: Array<readonly [string, string]> = []

  for (const line of head.split("\n")) {
    const field = /^<([a-z-]+)>([^<\n]*)<\/\1>$/.exec(line)

    if (field !== null) fields.push([field[1]!, unescapeField(field[2]!)])
  }

  return fields
}

const speakerOf = (fields: ReadonlyArray<readonly [string, string]>) => {
  const value = (name: string) => fields.find(([key]) => key === name)?.[1]
  const sessionId = value("session-id")
  const machine = value("machine")
  const plugin = value("plugin")

  if (sessionId !== undefined) return `from session ${sessionId}${machine === undefined ? "" : ` on ${machine}`}`

  return plugin === undefined ? undefined : `from plugin ${plugin}`
}

const attachmentLines = (fields: ReadonlyArray<readonly [string, string]>) =>
  fields.flatMap(([key, file]) => (key === "attachment" ? [`attachment: ${file}`] : []))

export const recordedTask = (rendered: string) => {
  const fields = fieldLines(rendered)

  if (fields === undefined) return rendered
  const speaker = speakerOf(fields)

  return [...(speaker === undefined ? [] : [speaker]), ...attachmentLines(fields), unwrapped(rendered)].join("\n")
}

export const recordedBody = (rendered: string) => {
  const fields = fieldLines(rendered)

  if (fields === undefined) return rendered
  const attachments = attachmentLines(fields)

  return attachments.length === 0 ? unwrapped(rendered) : `${attachments.join("\n")}\n${unwrapped(rendered)}`
}

type Delivered = {
  readonly sender: Actor
  readonly text: string
}

export const detailOf = (batch: ReadonlyArray<Delivered>): ReadonlyArray<Detail> =>
  batch.map((row) => ({
    sender: row.sender,
    text: row.sender.type === "user" ? row.text : unwrapped(row.text),
  }))

export type ObservedEnd = {
  readonly harness: HarnessId
  readonly at: number
  readonly status: "succeeded" | "failed" | "interrupted"
  readonly reply: string
  readonly failure: string | undefined
  readonly limited: boolean
  readonly resetAt?: number | undefined
  readonly provider?: string | undefined
  readonly windows?: ReadonlyArray<string> | undefined
  readonly conversation: string | undefined
  readonly needsReady: boolean
  readonly execution?: number | undefined
}

export const executionEndOf = (adapter: HarnessDefinition, raw: string, at: number): ObservedEnd | undefined => {
  const event = jsonObject(raw)
  const observed = event && adapter.executionEnd?.(event)

  return observed ? executionEndFrom(adapter, observed, at) : undefined
}

const PLAIN_ID_NOT_A_FLAG = /^\w[\w.:-]{0,127}$/

export const executionEndFrom = (
  adapter: HarnessDefinition,
  observed: {
    readonly reply: string
    readonly failure?: string
    readonly interrupted?: boolean
    readonly harnessSessionId?: string
    readonly executionId?: number
  },
  at: number,
): ObservedEnd => {
  const failure = observed.interrupted ? undefined : observed.failure
  const conversation = observed.harnessSessionId

  return {
    harness: adapter.id,
    at,
    status: observed.interrupted ? "interrupted" : failure ? "failed" : "succeeded",
    reply: observed.reply,
    failure,
    limited: isUsageLimitError(failure),
    conversation: conversation !== undefined && PLAIN_ID_NOT_A_FLAG.test(conversation) ? conversation : undefined,
    needsReady: pulls(adapter),
    ...(observed.executionId !== undefined && { execution: observed.executionId }),
  }
}
