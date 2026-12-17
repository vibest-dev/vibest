import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { checkout } from "@vibest/e2e/world"
import { piShadow } from "@vibest/e2e/world/shadow"
import { Predicate, type Schema } from "effect"

import { type ExpectedExit, terminalNotice } from "./terminal-notice.ts"

type Recorded = {
  readonly request: { readonly path: string; readonly body: Schema.Json }
  readonly response: { readonly status: number; readonly contentType: string; readonly body: string }
  readonly side?: true
}

type Cassette = { readonly version: 1; readonly metadata: Schema.JsonObject; readonly interactions: Array<Recorded> }

export const recordings = path.join(import.meta.dirname, "..", "recordings")

const PLACEHOLDERS: ReadonlyArray<readonly [string, RegExp]> = [
  ["billing", /(?<=x-anthropic-billing-header: )[^\n]*/g],
  ["platform", /(?<=Platform: )\S+|(?<=Shell: )\S+|(?<=OS Version: )[^\n]+|(?<=Commands run on )\S+ using \S+/g],
  ["day", /\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{2} \d{4}\b/g],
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

  return (body: Schema.Json, session: string | undefined, exit: ExpectedExit | undefined) => {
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
      let out =
        exit && text.startsWith("<vibest-message>") && text.includes("Its terminal shows")
          ? terminalNotice(text, session, exit, (screen) => placeholderOf("terminal", screen))
          : text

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

const DELTA_TEXT = { text_delta: "text", input_json_delta: "partial_json", thinking_delta: "thinking" } as const

const whole = (stream: string) => {
  if (!stream.startsWith("event:")) return stream
  const events: Array<{ event: string; data: { index?: number; delta?: Record<string, string> } }> = []

  for (const chunk of stream.split("\n\n").filter((c) => c.trim().length > 0)) {
    const event = /^event: (.*)$/m.exec(chunk)?.[1] ?? ""
    const data = JSON.parse(/^data: (.*)$/m.exec(chunk)?.[1] ?? "{}")
    const last = events.at(-1)
    const field = DELTA_TEXT[data.delta?.type as keyof typeof DELTA_TEXT]

    if (
      event === "content_block_delta" &&
      field !== undefined &&
      last?.event === "content_block_delta" &&
      last.data.index === data.index &&
      last.data.delta?.type === data.delta.type
    )
      last.data.delta![field] += data.delta[field]
    else events.push({ event, data })
  }

  return events.map(({ event, data }) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("")
}

const withoutToolOutput = (value: Schema.Json): Schema.Json =>
  Array.isArray(value)
    ? value.map(withoutToolOutput)
    : Predicate.isObject(value)
      ? Object.fromEntries(
          Object.entries(value as Schema.JsonObject)
            .filter(([key]) => !(key === "is_error" && (value as Schema.JsonObject).type === "tool_result"))
            .map(([key, v]) => [
              key,
              key === "content" && (value as Schema.JsonObject).type === "tool_result"
                ? "<tool output>"
                : withoutToolOutput(v),
            ]),
        )
      : value

const conversationOf = (body: Schema.Json): Schema.Json =>
  Predicate.isObject(body) && !Array.isArray(body)
    ? withoutToolOutput(
        Object.fromEntries(
          Object.entries(body as Schema.JsonObject)
            .filter(([key]) => key !== "system")
            .map(([key, v]) => [
              key,
              key === "messages" && Array.isArray(v)
                ? v.filter((m) => !(Predicate.isObject(m) && (m as Schema.JsonObject).role === "system"))
                : v,
            ]),
        ),
      )
    : withoutToolOutput(body)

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

const STALL_MS = 120_000

const SESSION_ID = /^ses_[0-9A-Za-z]{26}$/

const sessionOf = (req: Request, body: Schema.Json) => {
  const key = req.headers.get("x-api-key") ?? /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1]
  const tools = Predicate.isObject(body) ? (body as Schema.JsonObject).tools : undefined

  return new URL(req.url).pathname.endsWith("/messages") &&
    Array.isArray(tools) &&
    tools.length > 0 &&
    key !== undefined &&
    SESSION_ID.test(key)
    ? key
    : undefined
}

const isCI = () => !["", "0", "false"].includes(process.env.CI ?? "")

type Held = {
  readonly session: string | undefined
  readonly request: Recorded["request"]
  readonly mapping: Map<string, string>
  readonly answer: PromiseWithResolvers<Response>
  ready?: Recorded["response"]
}

export const recordedModel = async (
  name: string,
  worldLiterals: () => Record<string, ReadonlyArray<string>>,
  team: (held: ReadonlySet<string>) => {
    readonly atRest: boolean
    readonly busy: ReadonlyArray<string>
    readonly ended: ReadonlySet<string>
  },
  dir = recordings,
) => {
  const file = path.join(dir, `${name}.json`)

  const recording = process.env.VIBEST_REPLAY_RECORD === "1"

  if (recording && isCI()) throw new Error("pnpm replay:record does not run in CI")

  if (recording && (!upstreamUrl || !upstreamKey))
    throw new Error("pnpm replay:record needs VIBEST_E2E_GLM_URL and FX_TCPA_KEY")

  if (!recording && !(await Bun.file(file).exists()))
    throw new Error(`${path.relative(checkout, file)} is missing: record it with pnpm replay:record ${name}`)

  const stored = recording ? undefined : ((await Bun.file(file).json()) as Cassette)

  const prepare = () => {
    const literals = worldLiterals()

    const scrubbed =
      stored === undefined
        ? { ...literals, user: [os.userInfo().username], host: [os.hostname(), os.hostname().split(".")[0]!] }
        : literals

    const unknown = Object.fromEntries(Object.entries(literals).map(([n, v]) => [`<${n}>`, v[0] ?? ""]))

    return { normalize: normalizer(scrubbed), scrubbed, unknown }
  }

  let exit: ExpectedExit | undefined
  let prepared: ReturnType<typeof prepare> | undefined
  const substitutions = () => (prepared ??= prepare())

  const interactions: Array<Recorded> = stored?.interactions ?? []
  const used = new Set<number>()
  const held: Array<Held> = []
  const finished: Array<Held> = []
  const misses: Array<string> = []
  const missed = Promise.withResolvers<never>()
  missed.promise.catch(() => undefined)
  const keyOf = (request: Recorded["request"]) => JSON.stringify(request)

  const respond = ({ status, contentType, body }: Recorded["response"], mapping: Map<string, string>) =>
    new Response(
      body
        .replace(/<[a-z]+:\d+>/g, (placeholder) => mapping.get(placeholder) ?? placeholder)
        .replace(/<[a-z]+>/g, (p) => substitutions().unknown[p] ?? p),
      { status, headers: { "content-type": contentType } },
    )

  const miss = (text: string) => {
    misses.push(text)
    missed.reject(new Error(`replay of ${path.relative(checkout, file)}: ${text}`))

    for (const h of held.splice(0))
      h.answer.resolve(
        Response.json(
          { type: "error", error: { type: "api_error", message: `recording ${name}: ${text}` } },
          { status: 500 },
        ),
      )
  }

  const nearest = (expected: Recorded["request"], candidates: ReadonlyArray<Recorded["request"]>) =>
    candidates
      .map((c) => diffOf(expected as Schema.Json, c as Schema.Json))
      .toSorted((a, b) => a.length - b.length)[0]
      ?.slice(0, 12)
      .join("\n  ") ?? "no request is held"

  const forward = async (req: Request, raw: string, mapping: Map<string, string>): Promise<Recorded["response"]> => {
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

    let body = whole(await answer.text())

    for (const [placeholder, value] of [...mapping].toSorted(([, a], [, b]) => b.length - a.length))
      body = body.replace(new RegExp(`(?<![0-9A-Za-z_])${RegExp.escape(value)}(?![0-9A-Za-z_])`, "g"), placeholder)

    for (const [n, value] of literalsOf(substitutions().scrubbed)) body = body.replaceAll(value, `<${n}>`)

    return { status: answer.status, contentType: answer.headers.get("content-type") ?? "application/json", body }
  }

  const side = (request: Recorded["request"], mapping: Map<string, string>) => {
    const index = interactions.findIndex(
      (r, i) => r.side === true && !used.has(i) && keyOf(r.request) === keyOf(request),
    )

    if (index < 0) {
      miss(`${request.path}: no recorded side request matches`)

      return Response.json(
        { type: "error", error: { type: "api_error", message: `recording ${name}` } },
        { status: 500 },
      )
    }

    used.add(index)

    return respond(interactions[index]!.response, mapping)
  }

  const stateOf = () => {
    try {
      return team(new Set(held.flatMap((h) => (h.session ? [h.session] : []))))
    } catch {
      return { atRest: false, busy: [], ended: new Set<string>() }
    }
  }

  const dropEnded = (ended: ReadonlySet<string>) => {
    for (const h of held.filter((h) => h.session !== undefined && ended.has(h.session))) {
      held.splice(held.indexOf(h), 1)

      if (finished.includes(h)) finished.splice(finished.indexOf(h), 1)
      h.answer.resolve(
        Response.json({ type: "error", error: { type: "api_error", message: "session ended" } }, { status: 500 }),
      )
    }
  }

  const step = () => {
    if (held.length === 0 || misses.length > 0) return
    const { atRest, busy, ended } = stateOf()
    dropEnded(ended)

    if (held.length === 0) {
      progress = Date.now()

      return
    }

    if (!atRest) {
      if (stored !== undefined && Date.now() - progress > STALL_MS)
        miss(
          `step ${used.size + 1}: the team has not come to rest in ${STALL_MS / 1000} s; waiting on ${busy.join(", ")}`,
        )

      return
    }

    progress = Date.now()

    if (stored === undefined) {
      const next = finished.shift()

      if (next === undefined) return
      held.splice(held.indexOf(next), 1)
      interactions.push({ request: next.request, response: next.ready! })
      next.answer.resolve(respond(next.ready!, next.mapping))

      return
    }

    const index = interactions.findIndex((r, i) => r.side !== true && !used.has(i))
    const expected = interactions[index]

    if (expected === undefined)
      return miss(
        `${held.length} requests held after all ${interactions.length} recorded ones were served; the first ends with ${JSON.stringify(JSON.stringify((held[0]!.request.body as { messages?: Array<unknown> }).messages?.at(-1)).slice(-400))}`,
      )
    const match = held.find((h) => keyOf(h.request) === keyOf(expected.request))

    if (match === undefined)
      return miss(
        `step ${used.size + 1}: the team is at rest and no held request is the recorded one; nearest held differs at\n  ${nearest(
          expected.request,
          held.map((h) => h.request),
        )}`,
      )

    used.add(index)
    held.splice(held.indexOf(match), 1)
    match.answer.resolve(respond(expected.response, match.mapping))
  }

  let progress = Date.now()
  const stepper = setInterval(step, 50)

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      const raw = await req.text()
      const url = new URL(req.url)

      let session
      let normalized

      try {
        const parsed = JSON.parse(raw) as Schema.Json
        session = sessionOf(req, parsed)
        normalized = substitutions().normalize(parsed, session, exit)
      } catch (error) {
        miss(String(error))

        return new Response("invalid replay request", { status: 500 })
      }

      const { body, mapping } = normalized
      const request = { path: `${url.pathname}${url.search}`, body: conversationOf(body) }

      if (session === undefined) {
        if (stored !== undefined) return side(request, mapping)
        const response = await forward(req, raw, mapping)
        interactions.push({ request, response, side: true })

        return respond(response, mapping)
      }

      const h: Held = { session, request, mapping, answer: Promise.withResolvers<Response>() }
      held.push(h)

      if (stored === undefined)
        void forward(req, raw, mapping).then((response) => {
          h.ready = response
          finished.push(h)
        })

      return h.answer.promise
    },
  })

  return {
    url: `http://127.0.0.1:${server.port}`,
    mode: stored === undefined ? ("record" as const) : ("replay" as const),
    missed: missed.promise,
    expectExit: (expected: ExpectedExit) => {
      exit = expected
    },
    stop: () => {
      clearInterval(stepper)
      server.stop(true)
    },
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
      const { atRest, busy, ended } = stateOf()
      dropEnded(ended)

      const unsettled = [
        ...(atRest ? [] : [`the team is not at rest: ${busy.join(", ")}`]),
        ...held.map((h) => `a request of ${h.session} is still held`),
      ]

      if (misses.length > 0 || unused > 0 || unsettled.length > 0)
        throw new Error(
          [
            `replay of ${path.relative(checkout, file)}: ${misses.length} unmatched, ${unused} of ${interactions.length} recorded requests unused`,
            ...misses,
            ...unsettled,
            `a change to what a harness sends (vibest's prompts, skills, a harness version) needs a new recording: pnpm replay:record ${name}`,
          ].join("\n"),
        )
    },
  }
}

export const recordedPi = async (dir: string, url: string) => {
  await piShadow(
    dir,
    "first-run",
    {
      glm: {
        baseUrl: url,
        api: "anthropic-messages",
        models: ["glm-5.4"],
        maxTokens: 16_000,
        apiKey: '!printf %s "${VIBEST_SESSION_ID:-fake}"',
      },
    },
    { provider: "glm", model: "glm-5.4" },
  )
  const settings = path.join(dir, "settings.json")
  await fs.writeFile(settings, JSON.stringify({ ...(await Bun.file(settings).json()), cacheWarming: "off" }))

  return dir
}
