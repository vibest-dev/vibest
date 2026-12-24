import {
  type AnthropicRequest,
  fakeAnthropic,
  type Message,
  reply,
  sseHeaders,
  text,
  toolCall,
} from "../../e2e/src/fake-model.ts"

/** What the model does with the prompt that carries it. `then` is its answer once the tool is done. */
export interface Script {
  readonly say?: string
  readonly slow?: boolean
  readonly hold?: boolean
  readonly run?: string
  readonly tool?: string
  readonly input?: object
  readonly then?: string
}

export const script = (s: Script) => `script=${Buffer.from(JSON.stringify(s)).toString("base64")}`

const scriptsIn = (body: string): Array<Script> =>
  [...body.matchAll(/script=([A-Za-z0-9+/]+=*)/g)].flatMap((found) => {
    try {
      return [JSON.parse(Buffer.from(found[1]!, "base64").toString("utf8")) as Script]
    } catch {
      return []
    }
  })

export interface Asked {
  readonly at: number
  readonly model: string
  readonly tools: ReadonlyArray<string>
  /** The conversation up to the model's last answer. */
  readonly history: string
  /** What came after it: the new prompt, or a tool's result. */
  readonly tail: string
}

const split = (messages: ReadonlyArray<Message>) => {
  const last = messages.findLastIndex((m) => m.role === "assistant") + 1

  return { before: messages.slice(0, last), after: messages.slice(last) }
}

const plan = (messages: ReadonlyArray<Message>): Script => {
  const { before, after } = split(messages)
  const asked = scriptsIn(after.filter((m) => m.role === "user").map(text).join("\n")).at(-1)

  if (asked !== undefined) return asked
  const done = after.some((m) => m.role === "tool" || text(m).includes('"tool_result"'))

  return { say: done ? (scriptsIn(before.map(text).join("\n")).at(-1)?.then ?? "ok") : "ok" }
}

const WORD_MS = 250
const encoder = new TextEncoder()

const event = (name: string, data: object) => `event: ${name}\ndata: ${JSON.stringify({ type: name, ...data })}\n\n`

const anthropicStream = (model: string) => ({
  open: [
    event("message_start", {
      message: {
        id: `msg_${crypto.randomUUID()}`,
        type: "message",
        role: "assistant",
        model,
        content: [],
        stop_reason: null,
        usage: { input_tokens: 10, output_tokens: 1 },
      },
    }),
    event("content_block_start", { index: 0, content_block: { type: "thinking", thinking: "", signature: "" } }),
    event("content_block_delta", { index: 0, delta: { type: "thinking_delta", thinking: "THOUGHT" } }),
    event("content_block_delta", { index: 0, delta: { type: "signature_delta", signature: "c2lnbmVk" } }),
    event("content_block_stop", { index: 0 }),
    event("content_block_start", { index: 1, content_block: { type: "text", text: "" } }),
  ].join(""),
  word: (word: string) => event("content_block_delta", { index: 1, delta: { type: "text_delta", text: word } }),
  close: [
    event("content_block_stop", { index: 1 }),
    event("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } }),
    event("message_stop", {}),
  ].join(""),
})

const openaiChunk = (delta: object) =>
  `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`

const openaiStream = {
  open: openaiChunk({ role: "assistant", reasoning_content: "THOUGHT" }),
  word: (word: string) => openaiChunk({ content: word }),
  close: reply(""),
}

const slowly = (stream: { open: string; word: (word: string) => string; close: string }, s: Script) =>
  new Response(
    new ReadableStream({
      start: async (c) => {
        try {
          c.enqueue(encoder.encode(stream.open))

          for (const word of (s.hold ? "HELD " : s.say!).split(/(?<= )/)) {
            c.enqueue(encoder.encode(stream.word(word)))
            await Bun.sleep(WORD_MS)
          }

          if (s.hold) await Bun.sleep(600_000)
          c.enqueue(encoder.encode(stream.close))
          c.close()
        } catch {}
      },
    }),
    { headers: sseHeaders },
  )

export const scriptedModel = () => {
  const asked: Array<Asked> = []
  let calls = 0

  const claude = fakeAnthropic((r: AnthropicRequest) => {
    const s = plan(r.messages)
    const id = `toolu_trial_${++calls}`

    if (s.run !== undefined) return { tool: "Bash", input: { command: s.run }, id }

    return s.tool === undefined ? (s.say ?? "ok") : { tool: s.tool, input: s.input as never, id }
  })

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      const { pathname } = new URL(req.url)

      if (req.method !== "POST") return Response.json({ data: [] })
      const raw = await req.text()

      const body = JSON.parse(raw) as {
        model?: string
        messages?: Array<Message>
        tools?: Array<{ name?: string; function?: { name: string } }>
      }

      const messages = body.messages ?? []
      const tools = (body.tools ?? []).map((t) => t.function?.name ?? t.name ?? "")
      const anthropic = pathname.includes("/messages")
      const forward = () => fetch(`${claude.url}${pathname}`, { method: "POST", headers: req.headers, body: raw })

      if (pathname.endsWith("/count_tokens")) return forward()
      const { before, after } = split(messages)
      asked.push({
        at: Date.now(),
        model: body.model ?? "",
        tools,
        history: before.map(text).join("\n"),
        tail: after.map(text).join("\n"),
      })
      const titleOrOtherSideQuestion = tools.length === 0
      const s = titleOrOtherSideQuestion ? { say: "title" } : plan(messages)

      if (s.hold || s.slow) return slowly(anthropic ? anthropicStream(body.model ?? "") : openaiStream, s)

      if (anthropic) return titleOrOtherSideQuestion ? forwardTitle(claude.url, pathname, body) : forward()
      const id = `call_trial_${++calls}`

      const answer =
        s.run !== undefined
          ? toolCall(id, ["shell", "bash", "run_terminal_command"].find((t) => tools.includes(t)) ?? "bash", {
              command: s.run,
              description: "trial",
            })
          : s.tool !== undefined
            ? toolCall(id, s.tool, s.input as never)
            : reply(s.say ?? "ok")

      return new Response(answer, { headers: sseHeaders })
    },
  })

  return {
    asked,
    url: `http://127.0.0.1:${server.port}`,
    stop: () => {
      claude.stop()
      server.stop(true)
    },
  }
}

const forwardTitle = (url: string, pathname: string, body: object) =>
  fetch(`${url}${pathname}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, messages: [{ role: "user", content: "title" }] }),
  })
