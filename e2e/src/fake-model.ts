import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { Predicate, type Schema } from "effect"

import { checkout, Skip, type World } from "./world.ts"
import { claudeShadow, FAKE_ANTHROPIC_KEY, piShadow } from "./world/shadow.ts"

export type Message = { role: string; content: Schema.Json }

export type Step = { readonly tool: string; readonly input: Schema.JsonObject; readonly id?: string } | string

export const text = (m: Message | undefined) =>
  m === undefined ? "" : Predicate.isString(m.content) ? m.content : JSON.stringify(m.content)

export const ask = (task: string) =>
  `Do not run any tool. Reply with exactly two lines: the first is "done-${task}", the second is "status: completed".`

export const sseHeaders = { "content-type": "text/event-stream" }

const chunk = (o: Schema.JsonObject) =>
  `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "m", ...o })}\n\n`

const done = (finish: string) =>
  chunk({
    choices: [{ index: 0, delta: {}, finish_reason: finish }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  }) + "data: [DONE]\n\n"

export const reply = (content: string) =>
  chunk({ choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] }) + done("stop")

export const toolCall = (id: string, name: string, input: Schema.JsonObject) =>
  chunk({
    choices: [
      {
        index: 0,
        delta: {
          role: "assistant",
          tool_calls: [{ index: 0, id, type: "function", function: { name, arguments: JSON.stringify(input) } }],
        },
        finish_reason: null,
      },
    ],
  }) + done("tool_calls")

const ENTRY_RUN = /vbe-entry-run:([0-9a-f-]+):([A-Za-z0-9+/=]+)/

export const entryRunMessage = (run: string, command: string) =>
  `vbe-entry-run:${run}:${Buffer.from(command).toString("base64")}`

export const nextEntryRun = () => crypto.randomUUID()

const entryCommand = (m: Message | undefined) => {
  const found = m?.role === "user" && !text(m).includes('"tool_result"') ? ENTRY_RUN.exec(text(m)) : null

  return found ? { id: `entry-run-${found[1]}`, command: Buffer.from(found[2]!, "base64").toString("utf8") } : undefined
}

export const isEntryRunResult = (m: Message) =>
  (m as { tool_call_id?: unknown }).tool_call_id?.toString().startsWith("entry-run-") === true

export const entryRun = (messages: ReadonlyArray<Message>) => {
  const run = entryCommand(messages.at(-1))

  return run === undefined ? undefined : toolCall(run.id, "bash", { command: run.command })
}

export const entryModel = () => {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      const { messages = [] } = (await req.json()) as { messages?: Array<Message> }

      return new Response(entryRun(messages) ?? reply("ok"), { headers: sseHeaders })
    },
  })

  return { url: `http://127.0.0.1:${server.port}/v1`, stop: () => server.stop(true) }
}

const projectFolderIn = (system: string) => /The project folder is (\S+) \(VIBEST_PROJECT_DIR\)/.exec(system)

export const creatorIn = (system: string) => /started by (ses_[0-9A-Za-z]{26})/.exec(system)?.[1]

const sendToCreatorIn = (system: string) => /run `([^`]+ send ses_[0-9A-Za-z]{26}) -- '<message>'`/.exec(system)?.[1]

export const sendOrReply = (messages: ReadonlyArray<Message>, done: string) => {
  const send = sendToCreatorIn(text(messages.find((m) => m.role === "system" || m.role === "developer")))

  return send && messages.at(-1)?.role !== "tool"
    ? toolCall("call-send", "bash", { command: `${send} -- '${done}'` })
    : reply(done)
}

export const claudeSendOrReply = (r: AnthropicRequest, done: string): Step => {
  const send = sendToCreatorIn(r.system)

  return send && !text(lastUser(r)).includes('"tool_result"')
    ? { tool: "Bash", input: { command: `${send} -- '${done}'` } }
    : done
}

export const taskIn = (r: AnthropicRequest) =>
  /done-(\w+)/.exec(text(r.messages.findLast((m) => m.role === "user" && !text(m).includes('"tool_result"'))))?.[1]

export const piDir = (w: World, name: string, url: string) =>
  piShadow(path.join(w.root, name), w.profile, { fake: { baseUrl: url } })

export const fakePi = async (w: World, name: string) => {
  const model = heldModel()
  model.release()

  const dir = await piShadow(
    path.join(w.root, `pi-${name}`),
    w.profile,
    { first: { baseUrl: model.url, models: ["m", "m2"] }, second: { baseUrl: model.url, models: ["m", "m2"] } },
    { provider: "first", model: "m" },
  )

  return { model, dir }
}

export const delegatingModel = (sub: string, options: { readonly heldMs?: number } = {}) => {
  const seen: Array<string> = []
  const answered: Array<{ readonly marker: string; readonly from: number; readonly to: number }> = []
  let sessionId = ""
  let calls = 0
  const bash = (command: string) => toolCall(`call${++calls}`, "bash", { command })

  const answer = (messages: Array<Message>) => {
    const last = messages.at(-1)
    const body = text(last)
    const system = text(messages.find((m) => m.role === "system" || m.role === "developer"))

    if (creatorIn(system) !== undefined) {
      const done = /done-(\w+)/.exec(text(messages.findLast((m) => m.role === "user")))

      return done ? sendOrReply(messages, `done-${done[1]}`) : reply("ok")
    }

    if (last?.role === "tool" && !isEntryRunResult(last)) {
      const id = /"id":\s*\\?"([\w-]+)\\?"/.exec(body)?.[1]

      if (id && !sessionId) sessionId = id

      return reply("ok")
    }

    if (body.includes("<vibest-agent-message>")) {
      if (body.includes("done-zero")) return bash(`vibest run ${sub} -- '${ask("one")}'`)

      if (body.includes("done-one")) return bash(`vibest send ${sessionId} -- '${ask("two")}'`)

      return reply("ok")
    }

    return reply("ok")
  }

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (req) => {
      const { messages = [] } = (await req.json()) as { messages?: Array<Message> }
      const entryAnswer = entryRun(messages)

      if (entryAnswer !== undefined) return new Response(entryAnswer, { headers: sseHeaders })
      seen.push(`${messages.at(-1)?.role}: ${text(messages.at(-1))}`)
      const last = messages.at(-1)
      const marker = /done-(\w+)/.exec(text(last))?.[1]

      if (options.heldMs !== undefined && last?.role === "user") {
        const from = Date.now()
        await Bun.sleep(options.heldMs)
        const system = text(messages.find((m) => m.role === "system" || m.role === "developer"))

        if (marker !== undefined && (creatorIn(system) !== undefined || !text(last).includes("<vibest-agent-message>")))
          answered.push({ marker, from, to: Date.now() })
      }

      return new Response(answer(messages), { headers: sseHeaders })
    },
  })

  return {
    seen,
    answered,
    sessionId: () => sessionId,
    url: `http://127.0.0.1:${server.port}/v1`,
    stop: () => server.stop(true),
  }
}

export const heldModel = () => {
  const held: Array<() => void> = []
  const requestsPerTask = new Map<string, number>()
  const promptOfTask = new Map<string, string>()
  const systemOfTask = new Map<string, string>()
  let released = false

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      const { messages = [] } = (await req.json()) as { messages?: Array<Message> }
      const entryAnswer = entryRun(messages)

      if (entryAnswer !== undefined) return new Response(entryAnswer, { headers: sseHeaders })
      const last = text(messages.at(-1))
      const system = text(messages.find((m) => m.role === "system" || m.role === "developer"))

      const task =
        creatorIn(system) === undefined && last.includes("<vibest-agent-message>") ? null : /done-(\w+)/.exec(last)

      if (!task) return new Response(reply("ok"), { headers: sseHeaders })
      requestsPerTask.set(task[1]!, (requestsPerTask.get(task[1]!) ?? 0) + 1)
      promptOfTask.set(task[1]!, last)
      systemOfTask.set(task[1]!, system)
      const answer = reply(`done-${task[1]}\nstatus: completed`)

      if (released) return new Response(answer, { headers: sseHeaders })

      return new Response(
        new ReadableStream({
          start: (c) => {
            c.enqueue(new TextEncoder().encode(chunk({ choices: [{ index: 0, delta: { role: "assistant" } }] })))
            held.push(() => {
              try {
                c.enqueue(new TextEncoder().encode(answer))
                c.close()
              } catch {}
            })
          },
        }),
        { headers: sseHeaders },
      )
    },
  })

  return {
    held: () => held.length,
    asked: (task: string) => requestsPerTask.get(task) ?? 0,
    promptOf: (task: string) => promptOfTask.get(task),
    systemOf: (task: string) => systemOfTask.get(task),
    releaseOne: () => {
      held.shift()?.()
    },
    release: () => {
      released = true

      for (const go of held.splice(0)) go()
    },
    url: `http://127.0.0.1:${server.port}/v1`,
    stop: () => {
      for (const go of held.splice(0)) go()
      server.stop(true)
    },
  }
}

export const holdsSlowMessageModel = () => {
  const seen: Array<ReadonlyArray<string>> = []
  const held: Array<() => void> = []

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      const { messages = [] } = (await req.json()) as { messages?: Array<Message> }
      const entryAnswer = entryRun(messages)

      if (entryAnswer !== undefined) return new Response(entryAnswer, { headers: sseHeaders })
      seen.push(messages.map((m) => `${m.role}: ${text(m)}`))
      const last = text(messages.at(-1))
      const system = text(messages.find((m) => m.role === "system" || m.role === "developer"))

      const holds =
        creatorIn(system) === undefined
          ? last.includes("<vibest-agent-message>") && last.includes("done-slow")
          : last.includes("done-held")

      if (holds)
        return new Response(
          new ReadableStream({
            start: (c) =>
              void held.push(() => {
                try {
                  c.close()
                } catch {}
              }),
          }),
          { headers: sseHeaders },
        )

      if (creatorIn(system) !== undefined) {
        const done = /done-(\w+)/.exec(text(messages.findLast((m) => m.role === "user")))

        return new Response(done ? sendOrReply(messages, `done-${done[1]}`) : reply("ok"), { headers: sseHeaders })
      }

      return new Response(reply("ok"), { headers: sseHeaders })
    },
  })

  return {
    seen,
    held: () => held.length,
    url: `http://127.0.0.1:${server.port}/v1`,
    stop: () => {
      for (const release of held) release()
      server.stop(true)
    },
  }
}

export const usageLimitedModel = (limited: (path: string) => boolean) => {
  const seen: Array<string> = []

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      const { messages = [] } = (await req.json()) as { messages?: Array<Message> }
      const entryAnswer = entryRun(messages)

      if (entryAnswer !== undefined) return new Response(entryAnswer, { headers: sseHeaders })
      const last = text(messages.at(-1))
      seen.push(`${new URL(req.url).pathname} ${last.slice(-80)}`)

      if (limited(new URL(req.url).pathname))
        return new Response(
          `data: ${JSON.stringify({ error: { message: "usage limit reached, try again later" } })}\n\n`,
          { headers: sseHeaders },
        )

      return new Response(reply(/done-limit/.test(last) ? "done-limit\nstatus: completed" : "ok"), {
        headers: sseHeaders,
      })
    },
  })

  return { seen, port: server.port, stop: () => server.stop(true) }
}

export const fakeOpenAI = (
  step: (who: string, dir: string, done: number, last: string | undefined, creator?: string) => Step,
  dirs: Record<string, string>,
  systems?: Record<string, string>,
) => {
  let calls = 0
  const answer = (s: Step) => (Predicate.isString(s) ? reply(s) : toolCall(`call${++calls}`, s.tool, s.input))

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (req) => {
      const { messages = [] } = (await req.json()) as { messages?: Array<Message> }
      const entryAnswer = entryRun(messages)

      if (entryAnswer !== undefined) return new Response(entryAnswer, { headers: sseHeaders })
      const system = text(messages.find((m) => m.role === "system" || m.role === "developer"))
      const folder = projectFolderIn(system)
      const main = creatorIn(system) === undefined ? folder : undefined
      const sub = creatorIn(system) === undefined ? undefined : folder
      const who = main ? "main" : sub ? "pi" : undefined

      if (who !== undefined && systems !== undefined) systems[who] = system
      const tools = messages.filter((m) => m.role === "tool" && !isEntryRunResult(m))
      const last = messages.at(-1)

      const mainExecutionNotStartedBySubagentMessage =
        who === "main" && tools.length === 0 && !text(last).includes("<vibest-agent-message>")

      if (who === undefined || mainExecutionNotStartedBySubagentMessage)
        return new Response(answer("ok"), { headers: sseHeaders })

      if (tools.length > 3) return new Response(answer("ok"), { headers: sseHeaders })
      dirs[who] = (main ?? sub)![1]!
      const result = last?.role === "tool" ? text(last) : undefined

      return new Response(answer(step(who, dirs[who]!, tools.length, result, creatorIn(system))), {
        headers: sseHeaders,
      })
    },
  })

  return { url: `http://127.0.0.1:${server.port}/v1`, stop: () => server.stop(true) }
}

export type ToolResult = { readonly tool_use_id: string; readonly is_error?: boolean; readonly content: Schema.Json }

export type AnthropicRequest = {
  readonly system: string
  readonly tools: ReadonlyArray<string>
  readonly messages: ReadonlyArray<Message>
  readonly results: ReadonlyArray<ToolResult>
}

export const subagentFolder = (system: string) =>
  creatorIn(system) === undefined ? undefined : projectFolderIn(system)?.[1]

export const lastUser = (r: AnthropicRequest) => r.messages.findLast((m) => m.role === "user")

export const resultText = (r: ToolResult) => (Predicate.isString(r.content) ? r.content : JSON.stringify(r.content))

export const fakeAnthropic = (respond: (r: AnthropicRequest) => Step | Promise<Step>) => {
  let n = 0
  const requests: Array<AnthropicRequest> = []

  const sse = (events: ReadonlyArray<readonly [string, object]>) =>
    events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify({ type: e, ...d })}\n\n`).join("")

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      const url = new URL(req.url)

      if (req.method !== "POST" || !url.pathname.endsWith("/messages")) return Response.json({ input_tokens: 1 })

      const body = (await req.json()) as {
        stream?: boolean
        system?: unknown
        tools?: Array<{ name?: string }>
        messages?: Array<Message>
      }

      const messages = body.messages ?? []

      const results = messages
        .flatMap((m) => (Array.isArray(m.content) ? (m.content as Array<{ type?: string }>) : []))
        .filter((b): b is ToolResult & { type: string } => b.type === "tool_result")

      const request: AnthropicRequest = {
        system: JSON.stringify(body.system ?? ""),
        tools: (body.tools ?? []).map((t) => t.name ?? ""),
        messages,
        results,
      }

      requests.push(request)
      const sinceAssistant = messages.slice(messages.findLastIndex((m) => m.role === "assistant") + 1)

      const run = request.tools.includes("Bash")
        ? entryCommand({ role: "user", content: sinceAssistant.map(text).join("\n") })
        : undefined

      const s =
        run === undefined ? await respond(request) : { tool: "Bash", input: { command: run.command }, id: run.id }

      const content: Array<object> = Predicate.isString(s)
        ? [{ type: "text", text: s }]
        : [{ type: "tool_use", id: s.id ?? `toolu_${results.length}`, name: s.tool, input: s.input }]

      const stop = Predicate.isString(s) ? "end_turn" : "tool_use"

      const message = {
        id: `msg_${++n}`,
        type: "message",
        role: "assistant",
        model: "claude-fake",
        content,
        stop_reason: stop,
        usage: { input_tokens: 1, output_tokens: 1 },
      }

      if (!body.stream) return Response.json(message)

      const events: Array<readonly [string, object]> = [
        ["message_start", { message: { ...message, content: [], stop_reason: null } }],
      ]

      content.forEach((c, index) => {
        const block = c as { type: string; text?: string; id?: string; name?: string; input?: object }

        if (block.type === "text") {
          events.push(["content_block_start", { index, content_block: { type: "text", text: "" } }])
          events.push(["content_block_delta", { index, delta: { type: "text_delta", text: block.text } }])
        } else {
          events.push([
            "content_block_start",
            { index, content_block: { type: "tool_use", id: block.id, name: block.name, input: {} } },
          ])
          events.push([
            "content_block_delta",
            { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } },
          ])
        }

        events.push(["content_block_stop", { index }])
      })
      events.push(["message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } }])
      events.push(["message_stop", {}])

      return new Response(sse(events), { headers: sseHeaders })
    },
  })

  return { requests, url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) }
}

export const claudeConfigOf = (env: Record<string, string>) => env.CLAUDE_CONFIG_DIR!

export const envArgs = (env: Record<string, string>) =>
  Object.entries(env).flatMap(([key, value]) => ["--env", `${key}=${value}`])

export const claudeEnv = async (w: World, name: string, url: string, dir = path.join(w.root, `claude-${name}`)) => {
  await claudeShadow(dir, w.profile)

  return { CLAUDE_CONFIG_DIR: dir, ANTHROPIC_BASE_URL: url, ANTHROPIC_API_KEY: FAKE_ANTHROPIC_KEY }
}

type Recorded = {
  readonly request: { readonly path: string; readonly body: Schema.Json }
  readonly response: { readonly status: number; readonly contentType: string; readonly body: string }
}

type Cassette = { readonly version: 1; readonly metadata: Schema.JsonObject; readonly interactions: Array<Recorded> }

export const recordings = path.join(import.meta.dirname, "..", "recordings")

const PLACEHOLDERS: ReadonlyArray<readonly [string, RegExp]> = [
  ["terminal", /(?<=Its terminal shows:\n)[\s\S]*?(?=\n<\/message>|$)/g],
  ["assets", /(?<=\/cache\/assets\/)[^/"\s\\]+/g],
  ["worktree", /(?<=worktrees\/[^/\s"]+\/)[0-9a-f]{4}\b/g],
  ["uuid", /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi],
  ["id", /\b[a-z]{2,4}_[0-9A-Za-z]{26}\b/g],
  ["time", /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?\b/g],
  ["date", /\b\d{4}-\d{2}-\d{2}\b/g],
  ["port", /127\.0\.0\.1:\d+/g],
  ["sha", /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g],
  ["duration", /\b\d+(\.\d+)?m?s\b/g],
]

const literalsOf = (literals: Record<string, ReadonlyArray<string>>) =>
  Object.entries(literals)
    .flatMap(([name, values]) => values.filter((v) => v.length > 0).map((value) => [name, value] as const))
    .toSorted(([, a], [, b]) => b.length - a.length)

const normalizer = (literals: Record<string, ReadonlyArray<string>>) => {
  const known = literalsOf(literals)

  return (body: Schema.Json) => {
    const mapping = new Map<string, string>()
    const counts = new Map<string, number>()
    const seen = new Map<string, string>()

    const placeholderOf = (kind: string, value: string) => {
      const found = seen.get(`${kind}\0${value}`)

      if (found !== undefined) return found
      const placeholder = `<${kind}:${(counts.get(kind) ?? 0) + 1}>`
      counts.set(kind, (counts.get(kind) ?? 0) + 1)
      seen.set(`${kind}\0${value}`, placeholder)
      mapping.set(placeholder, value)

      return placeholder
    }

    const inString = (text: string) => {
      let out = text

      for (const [name, value] of known) out = out.replaceAll(value, `<${name}>`)

      for (const [kind, pattern] of PLACEHOLDERS) out = out.replace(pattern, (value) => placeholderOf(kind, value))

      return out
    }

    const walk = (value: Schema.Json): Schema.Json =>
      Predicate.isString(value)
        ? inString(value)
        : Array.isArray(value)
          ? value.map(walk)
          : Predicate.isObject(value)
            ? Object.fromEntries(
                Object.keys(value)
                  .filter((key) => key !== "metadata")
                  .toSorted()
                  .map((key) => [key, walk((value as Schema.JsonObject)[key]!)]),
              )
            : value

    return { body: walk(body), mapping }
  }
}

const diffOf = (expected: Schema.Json | undefined, received: Schema.Json | undefined, at = "$"): Array<string> => {
  if (JSON.stringify(expected) === JSON.stringify(received)) return []

  if (
    Predicate.isObject(expected) &&
    Predicate.isObject(received) &&
    !Array.isArray(expected) &&
    !Array.isArray(received)
  )
    return [...new Set([...Object.keys(expected), ...Object.keys(received)])]
      .toSorted()
      .flatMap((key) =>
        diffOf((expected as Schema.JsonObject)[key], (received as Schema.JsonObject)[key], `${at}.${key}`),
      )

  if (Array.isArray(expected) && Array.isArray(received))
    return Array.from({ length: Math.max(expected.length, received.length) }, (_, i) =>
      diffOf(expected[i], received[i], `${at}[${i}]`),
    ).flat()

  if (Predicate.isString(expected) && Predicate.isString(received)) {
    let from = 0

    while (expected[from] === received[from]) from++

    const around = (s: string) => JSON.stringify(s.slice(Math.max(0, from - 60), from + 120))

    return [`${at} from character ${from}: recorded ${around(expected)}, received ${around(received)}`]
  }

  const shown = (v: Schema.Json | undefined) => (v === undefined ? "nothing" : JSON.stringify(v).slice(0, 300))

  return [`${at}: recorded ${shown(expected)}, received ${shown(received)}`]
}

const upstreamUrl = process.env.VIBEST_E2E_GLM_URL
const upstreamKey = process.env.FX_TCPA_KEY

const isCI = () => !["", "0", "false"].includes(process.env.CI ?? "")

export const recordedModel = async (name: string, literals: Record<string, ReadonlyArray<string>>) => {
  const file = path.join(recordings, `${name}.json`)

  const stored = (await Bun.file(file)
    .json()
    .catch(() => undefined)) as Cassette | undefined

  if (stored === undefined && isCI())
    throw new Error(`${path.relative(checkout, file)} is missing: record it locally (CI replays only)`)

  if (stored === undefined && (!upstreamUrl || !upstreamKey))
    throw new Skip(`no recording ${path.relative(checkout, file)}; recording needs VIBEST_E2E_GLM_URL and FX_TCPA_KEY`)

  const normalize = normalizer(literals)
  const interactions: Array<Recorded> = stored?.interactions ?? []
  const used = new Set<number>()
  const misses: Array<string> = []
  const missed = Promise.withResolvers<never>()
  missed.promise.catch(() => undefined)

  const unmap = (text: string, mapping: Map<string, string>) =>
    text.replace(/<[a-z]+:\d+>/g, (placeholder) => mapping.get(placeholder) ?? placeholder)

  const record = async (req: Request, raw: string, request: Recorded["request"], mapping: Map<string, string>) => {
    const target = new URL(req.url)

    const answer = await fetch(
      `${upstreamUrl!.replace(/\/v1\/?$/, "").replace(/\/$/, "")}${target.pathname}${target.search}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "anthropic-version": req.headers.get("anthropic-version") ?? "2023-06-01",
          "x-api-key": upstreamKey!,
          authorization: `Bearer ${upstreamKey!}`,
        },
        body: raw,
      },
    )

    const contentType = answer.headers.get("content-type") ?? "application/json"
    const body = await answer.text()
    const reverse = new Map([...mapping].map(([placeholder, value]) => [value, placeholder]))
    let normalized = body

    for (const [value, placeholder] of [...reverse].toSorted(([a], [b]) => b.length - a.length))
      normalized = normalized.replaceAll(value, placeholder)

    for (const [n, value] of literalsOf(literals)) normalized = normalized.replaceAll(value, `<${n}>`)
    interactions.push({ request, response: { status: answer.status, contentType, body: normalized } })

    return new Response(body, { status: answer.status, headers: { "content-type": contentType } })
  }

  const replay = (request: Recorded["request"], mapping: Map<string, string>) => {
    const key = JSON.stringify(request)
    const index = interactions.findIndex((r, i) => !used.has(i) && JSON.stringify(r.request) === key)

    if (index < 0) {
      const open = interactions.flatMap((r, i) =>
        used.has(i) ? [] : [diffOf(r.request as Schema.Json, request as Schema.Json)],
      )

      const nearest = open.toSorted((a, b) => a.length - b.length)[0]
      misses.push(
        nearest === undefined
          ? `${request.path}: all ${interactions.length} recorded requests were already served`
          : `${request.path}: no recorded request matches; nearest unused differs at\n  ${nearest.slice(0, 12).join("\n  ")}`,
      )

      missed.reject(new Error(`replay of ${path.relative(checkout, file)}: ${misses.at(-1)}`))

      return Response.json(
        { type: "error", error: { type: "api_error", message: `recording ${name}: ${misses.at(-1)}` } },
        { status: 500 },
      )
    }

    used.add(index)
    const { status, contentType, body } = interactions[index]!.response
    const unknown = Object.fromEntries(Object.entries(literals).map(([n, v]) => [`<${n}>`, v[0] ?? ""]))

    return new Response(
      unmap(body, mapping).replace(/<[a-z]+>/g, (p) => unknown[p] ?? p),
      {
        status,
        headers: { "content-type": contentType },
      },
    )
  }

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      const raw = await req.text()
      const { body, mapping } = normalize(JSON.parse(raw) as Schema.Json)
      const url = new URL(req.url)
      const request = { path: `${url.pathname}${url.search}`, body }

      return stored === undefined ? record(req, raw, request, mapping) : replay(request, mapping)
    },
  })

  return {
    url: `http://127.0.0.1:${server.port}`,
    mode: stored === undefined ? ("record" as const) : ("replay" as const),
    missed: missed.promise,
    stop: () => server.stop(true),
    finish: async () => {
      if (stored === undefined) {
        const cassette: Cassette = {
          version: 1,
          metadata: { name, model: "glm-5.4", recordedAt: new Date().toISOString() },
          interactions,
        }

        const textOf = JSON.stringify(cassette, null, 2)
        const secrets = [upstreamKey!, upstreamUrl!, new URL(upstreamUrl!).host, os.hostname(), os.userInfo().username]

        if (secrets.some((s) => textOf.includes(s)))
          throw new Error(
            `recording ${name} would contain the provider key or address, or this machine's name or user; not written`,
          )
        await fs.mkdir(recordings, { recursive: true })
        await fs.writeFile(file, `${textOf}\n`)

        return
      }

      const unused = interactions.length - used.size

      if (misses.length > 0 || unused > 0)
        throw new Error(
          [
            `replay of ${path.relative(checkout, file)}: ${misses.length} unmatched, ${unused} of ${interactions.length} recorded requests unused`,
            ...misses,
            "a change to what a harness sends (vibest's prompts, skills, a harness version) needs a new recording: delete the file and run the check with VIBEST_E2E_GLM_URL and FX_TCPA_KEY set",
          ].join("\n"),
        )
    },
  }
}

export const recordedPi = async (dir: string, url: string) => {
  await piShadow(
    dir,
    "first-run",
    { glm: { baseUrl: url, api: "anthropic-messages", models: ["glm-5.4"], maxTokens: 16_000 } },
    { provider: "glm", model: "glm-5.4" },
  )
  const settings = path.join(dir, "settings.json")
  await fs.writeFile(settings, JSON.stringify({ ...(await Bun.file(settings).json()), cacheWarming: "off" }))

  return dir
}
