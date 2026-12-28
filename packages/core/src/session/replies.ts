import type { Environment } from "@vibest/schema/environment"
import type { Actor } from "@vibest/schema/event"
import type { Detail, HarnessId } from "@vibest/schema/session"
import type { SubscriptionLimit } from "@vibest/schema/subscription"
import { Effect, Option, Schema } from "effect"

import { BotText } from "../bot/text.ts"
import { sameEnvironment } from "../database/rows.ts"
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

export const requestOf = (adapter: HarnessDefinition, raw: string) => {
  const event = jsonObject(raw)

  return (event && adapter.request?.(event)) ?? Effect.undefined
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
    environmentId,
    bot,
    attachments = [],
  }: {
    readonly environmentId?: string | undefined
    readonly bot?: string | undefined
    readonly attachments?: ReadonlyArray<string>
  } = {},
) =>
  envelope(
    "vibest-agent-message",
    [
      ["session-id", id],
      ...(environmentId === undefined ? [] : ([["environment-id", environmentId]] as const)),
      ...(bot === undefined ? [] : ([["bot", BotText.toldOf(bot, id)]] as const)),
      ...attachments.map((file) => ["attachment", file] as const),
    ],
    ["message", message],
  )

export const withAttachments = (text: string, files: ReadonlyArray<string>) =>
  [text, files.map((file) => `<attachment>${escapeText(file)}</attachment>`).join("\n")].filter(Boolean).join("\n\n")

const unescapeText = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")

export const splitAttachments = (text: string, folder: string) => {
  const lines = text.split("\n")
  const start = `<attachment>${escapeText(folder)}/`
  const first = lines.findLastIndex((line) => !line.startsWith(start)) + 1

  if (first === lines.length) return { text, files: [] }

  return {
    text: lines.slice(0, first).join("\n").slice(0, -1),
    files: lines.slice(first).map((line) => unescapeText(line.slice("<attachment>".length, -"</attachment>".length))),
  }
}

export const linkedList = (targets: ReadonlyArray<{ readonly id: string; readonly label: string }>) =>
  targets.map((s) => `${s.id} (${s.label})`).join(", ")

export const noticeEnvelope = (message: string) => envelope("vibest-message", [], ["message", message])

export const envelopeOf = (sender: Actor, message: string, local: Environment.Id, bot?: string) => {
  switch (sender.type) {
    case "user":
      return message
    case "vibest":
      return noticeEnvelope(message)
    case "plugin":
      return envelope("vibest-message", [["plugin", sender.plugin]], ["message", message])
    case "session":
      return sessionEnvelope(sender.sessionId, message, {
        environmentId: sameEnvironment(sender, local) ? undefined : sender.environmentId,
        bot,
      })
  }
}

const ENVELOPED =
  /^<(vibest-agent-message|vibest-message)>\n(?:<[a-z-]+>[^\n]*<\/[a-z-]+>\n)*<message>\n([\s\S]*)\n<\/message>\n<\/\1>$/

export const unwrapped = (rendered: string) => ENVELOPED.exec(rendered)?.[2] ?? rendered

type Delivered = {
  readonly sender: Detail["sender"]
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
  readonly status: "completed" | "failed" | "interrupted"
  readonly reply: string
  readonly failure: string | undefined
  readonly limited: boolean
  readonly resetAt?: number | null | undefined
  readonly provider?: string | undefined
  readonly windows?: ReadonlyArray<string> | undefined
  readonly conversation: string | undefined
  readonly needsReady: boolean
  readonly execution?: number | undefined
  readonly own?: boolean | undefined
  readonly limits?: ReadonlyArray<SubscriptionLimit> | undefined
}

export const executionEndOf = (
  adapter: HarnessDefinition,
  raw: string,
  at: number,
): Effect.Effect<ObservedEnd | undefined> => {
  const event = jsonObject(raw)

  if (event === undefined || adapter.executionEnd === undefined) return Effect.succeed(undefined)

  return Effect.map(adapter.executionEnd(event), (observed) =>
    observed ? executionEndFrom(adapter, observed, at) : undefined,
  )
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
    readonly own?: boolean
    readonly limits?: ReadonlyArray<SubscriptionLimit>
    readonly limit?: { readonly resetAt?: number | null }
  },
  at: number,
): ObservedEnd => {
  const failure = observed.interrupted ? undefined : observed.failure
  const conversation = observed.harnessSessionId

  return {
    harness: adapter.id,
    at,
    status: observed.interrupted ? "interrupted" : failure ? "failed" : "completed",
    reply: observed.reply,
    failure,
    limited: failure !== undefined && (observed.limit !== undefined || isUsageLimitError(failure)),
    ...(observed.limit?.resetAt !== undefined && { resetAt: observed.limit.resetAt }),
    conversation: conversation !== undefined && PLAIN_ID_NOT_A_FLAG.test(conversation) ? conversation : undefined,
    needsReady: pulls(adapter),
    ...(observed.executionId !== undefined && { execution: observed.executionId }),
    ...(observed.own && { own: true }),
    ...(observed.limits !== undefined && { limits: observed.limits }),
  }
}
