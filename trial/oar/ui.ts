import type { Event, RawEvent } from "@botiverse/oar"
import { approvalOf } from "@botiverse/oar/observe"
import { readUIMessageStream, type UIMessage, type UIMessageChunk } from "ai"

const parsed = (input: string): unknown => {
  try {
    return JSON.parse(input)
  } catch {
    return input
  }
}

/** One turn's OAR events as the chunks of one assistant message. `undefined`: no chunk of the AI SDK says this. */
export const chunksOfTurn = (rawRequest: (id: string) => { type: string; native: unknown } | undefined) => {
  let open: { type: "text" | "reasoning"; id: string } | undefined
  let parts = 0
  const inputs = new Set<string>()

  const close = (): Array<UIMessageChunk> => {
    if (open === undefined) return []
    const chunk = { type: `${open.type}-end` as const, id: open.id }
    open = undefined

    return [chunk]
  }

  const piece = (type: "text" | "reasoning", delta: string): Array<UIMessageChunk> => {
    const before = open?.type === type ? [] : close()

    if (open !== undefined) return [{ type: `${type}-delta`, id: open.id, delta }]
    open = { type, id: `${type}-${++parts}` }

    return [...before, { type: `${type}-start`, id: open.id }, { type: `${type}-delta`, id: open.id, delta }]
  }

  const input = (callId: string, toolName: string, value: unknown): Array<UIMessageChunk> => {
    inputs.add(callId)

    return [{ type: "tool-input-available", toolCallId: callId, toolName, input: value, dynamic: true }]
  }

  const names = new Map<string, string>()
  const started = new Map<string, string | undefined>()

  return (e: Event): Array<UIMessageChunk> | undefined => {
    switch (e.kind) {
      case "turn_started":
        return [{ type: "start", messageId: e.requestId }, { type: "start-step" }]
      case "text_delta":
        return piece("text", e.text)
      case "reasoning":
        return e.content.kind === "text" ? piece("reasoning", e.content.text) : undefined
      case "tool_call_started":
        names.set(e.callId, e.toolName ?? e.tool)
        started.set(e.callId, e.input)

        return [
          ...close(),
          { type: "tool-input-start", toolCallId: e.callId, toolName: names.get(e.callId)!, dynamic: true },
        ]
      case "tool_call_input_delta":
        return [{ type: "tool-input-delta", toolCallId: e.callId, inputTextDelta: e.delta }]
      case "tool_call_input":
        return input(e.callId, names.get(e.callId) ?? "tool", parsed(e.input))
      case "tool_call_progress":
        return e.output === undefined
          ? undefined
          : [
              ...(inputs.has(e.callId) ? [] : input(e.callId, names.get(e.callId) ?? "tool", started.get(e.callId))),
              { type: "tool-output-available", toolCallId: e.callId, output: e.output, preliminary: true, dynamic: true },
            ]
      case "tool_call_ended": {
        const before = inputs.has(e.callId) ? [] : input(e.callId, names.get(e.callId) ?? "tool", started.get(e.callId))
        const text = (e.content ?? []).map((part) => (part.type === "text" ? part.text : JSON.stringify(part))).join("\n")

        return [
          ...before,
          e.result === "failed"
            ? { type: "tool-output-error", toolCallId: e.callId, errorText: text, dynamic: true }
            : { type: "tool-output-available", toolCallId: e.callId, output: text, dynamic: true },
        ]
      }
      case "app_request": {
        const request = rawRequest(e.requestId)
        const toolCallId = request && approvalOf(request.type, request.native)?.action.toolCallId

        return toolCallId === undefined
          ? undefined
          : [{ type: "tool-approval-request", approvalId: e.requestId, toolCallId }]
      }
      case "user_message":
        return [...close(), { type: "steering-message", id: e.inputId ?? "user", parts: [{ type: "text", text: e.input }] }]
      case "usage":
      case "model":
      case "effort":
        return [{ type: "message-metadata", messageMetadata: { [e.kind]: e[e.kind as never] } }]
      case "turn_ended":
        return [
          ...close(),
          ...(e.outcome.kind === "aborted"
            ? [{ type: "abort" as const }]
            : e.outcome.kind === "failed"
              ? [{ type: "error" as const, errorText: JSON.stringify(e.outcome) }]
              : [{ type: "finish-step" as const }, { type: "finish" as const, finishReason: "stop" as const }]),
        ]
      default:
        return undefined
    }
  }
}

export const readTurns = async (events: ReadonlyArray<Event>, raw: ReadonlyArray<RawEvent>) => {
  const requests = new Map(
    raw.flatMap((r) =>
      r.kind === "request" && r.direction === "toApp" ? [[r.id, r.body as { type: string; native: unknown }]] : [],
    ),
  )

  const without: Record<string, number> = {}
  const placed: Record<string, number> = {}
  const turns: Array<Array<UIMessageChunk>> = []
  let map: ReturnType<typeof chunksOfTurn> | undefined

  for (const e of events) {
    if (e.kind === "turn_started") {
      map = chunksOfTurn((id) => requests.get(id))
      turns.push([])
    }

    const chunks = map?.(e)
    const count = chunks === undefined ? without : placed
    const name = map === undefined ? `${e.kind} (outside a turn)` : e.kind
    count[name] = (count[name] ?? 0) + 1

    if (chunks !== undefined) turns.at(-1)!.push(...chunks)

    if (e.kind === "turn_ended") map = undefined
  }

  const messages: Array<{ message?: UIMessage; error?: string }> = []

  for (const chunks of turns) {
    let message: UIMessage | undefined
    let error: string | undefined

    try {
      const stream = new ReadableStream<UIMessageChunk>({
        start: (c) => {
          for (const chunk of chunks) c.enqueue(chunk)
          c.close()
        },
      })

      for await (const next of readUIMessageStream({ stream, onError: (e) => (error = String(e)) })) message = next
    } catch (e) {
      error = String(e)
    }

    messages.push({ ...(message && { message }), ...(error !== undefined && { error }) })
  }

  return { placed, without, messages }
}
