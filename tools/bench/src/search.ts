import fs from "node:fs/promises"
import path from "node:path"

import { binary } from "@vibest/cli/workspace"
import { protocolHeaders } from "@vibest/client/client"
import { claudeTranscriptPath } from "@vibest/plugin-harnesses/claude-transcript"
import { Schema } from "effect"

import { cpuSeconds, inWorld, quantile, run } from "./world.ts"

const MB = 1_000_000
const SESSIONS = 2_600
const FILE = 1 * MB
const LARGEST = 889 * MB
const SAID = 0.0325
const MESSAGE = 1_500
const PROMPT_EVERY = 20
const RUNS = 5
const IDLE_MS = 75_000
const STARTING_MS = 2_000
const RARE = "error: ENOSPC while linking step 4711"

const random = (() => {
  let state = 42

  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648

    return state / 2_147_483_648
  }
})()

const word = () =>
  Array.from({ length: 2 + Math.floor(random() * 9) }, () =>
    String.fromCharCode(97 + Math.floor(random() ** 1.6 * 26)),
  ).join("")

const words = Array.from({ length: 20_000 }, word)

const prose = (length: number) => {
  const picked: Array<string> = []

  for (let size = 0; size < length;) {
    const next = words[Math.floor(random() ** 3 * words.length)]!

    picked.push(next, picked.length % 24 === 22 ? "\n" : " ")
    size += next.length + 1
  }

  return picked.join("")
}

const pages = Array.from({ length: 4_000 }, () => prose(MESSAGE))

const page = () => pages[Math.floor(random() * pages.length)]!

const conversationOf = (i: number) => `c${i}`

const contentOf = (n: number, text: string, output: string) => {
  if (n % PROMPT_EVERY === 0) return [{ type: "text", text }]

  return n % 2 === 0
    ? [{ type: "tool_result", tool_use_id: `t${n - 1}`, content: output }]
    : [
        { type: "text", text },
        { type: "tool_use", id: `t${n}`, name: "Bash", input: { command: `run ${n}` } },
      ]
}

const writeConversation = async (i: number, file: string, size: number, said: number) => {
  const writer = Bun.file(file).writer()
  const output = Array.from({ length: Math.max(1, Math.round((1 - said) / said)) }, page).join("\n")
  let parent: string | null = null

  for (let written = 0, n = 0; written < size; n++) {
    const uuid = `u${n}`
    const text = i === 7 && n === 5 ? `${page()}\n${RARE}\n` : page()

    const line: string = JSON.stringify({
      uuid,
      parentUuid: parent,
      timestamp: new Date(Date.UTC(2026, 0, 1, i * 3) + n * 1_000).toISOString(),
      type: n % 2 === 0 ? "user" : "assistant",
      message: { content: contentOf(n, text, output) },
    })

    writer.write(`${line}\n`)
    written += line.length
    parent = uuid

    if (n % 100 === 0) await writer.flush()
  }

  await writer.end()
}

const decodeAnswer = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ data: Schema.Array(Schema.Unknown), unread: Schema.Int })),
)

const watch = (pid: number, socket: string) => {
  const starting: Array<number> = []
  const pauses: Array<number> = []
  const began = performance.now()
  let memory = 0
  const timeline: Array<number> = []
  let on = true

  const pinging = (async () => {
    while (on) {
      const at = performance.now()
      const answer = await fetch("http://localhost/api/server/ping", { unix: socket, headers: protocolHeaders() })
      await answer.arrayBuffer()

      if (!answer.ok) throw new Error(`ping answered ${answer.status}`)
      const seen = at - began < STARTING_MS ? starting : pauses
      seen.push(performance.now() - at)
      await Bun.sleep(5)
    }
  })()

  const weighing = (async () => {
    while (on) {
      const { stdout } = await run("/", ["ps", "-o", "rss=", "-p", String(pid)], {})
      const mb = Number(stdout.trim()) / 1_000
      const slot = Math.floor((performance.now() - began) / 5_000)
      timeline[slot] = Math.max(timeline[slot] ?? 0, Math.round(mb))
      memory = Math.max(memory, mb)
      await Bun.sleep(100)
    }
  })()

  return async () => {
    on = false
    await Promise.all([pinging, weighing])
    const print = process.platform === "darwin" ? (await run("/", ["footprint", String(pid)], {})).stdout : ""
    console.log(`timeline ${timeline.join(" ")}`)
    console.log(
      print
        .split("\n")
        .filter((line) => /footprint/i.test(line))
        .map((line) => `footprint ${line}`)
        .join("\n"),
    )

    return `longest_pause_while_starting_ms=${Math.max(...starting).toFixed(0)} longest_pause_after_ms=${Math.max(...pauses).toFixed(0)} pauses_over_50_ms=${pauses.filter((ms) => ms > 50).length} p99_pause_ms=${quantile(pauses, 99).toFixed(1)} most_memory_mb=${memory.toFixed(0)}`
  }
}

const untilQuiet = async (pid: number) => {
  for (let before = cpuSeconds(pid); ;) {
    await Bun.sleep(3_000)
    const now = cpuSeconds(pid)

    if (now - before < 0.5) return now
    before = now
  }
}

await inWorld(SESSIONS, conversationOf, async ({ home, userHome, directory, env, start, stop }) => {
  const fileOf = (i: number) => claudeTranscriptPath({ userHome, directory, harnessSessionId: conversationOf(i) })

  await fs.mkdir(path.dirname(fileOf(0)), { recursive: true })

  for (let i = 0; i < SESSIONS; i++) await writeConversation(i, fileOf(i), FILE, i === 0 ? SAID : 0.145)
  await writeConversation(0, fileOf(0), LARGEST, SAID)

  const search = async (query: string) => {
    const at = performance.now()
    const { code, stdout, stderr } = await run(directory, [binary, "search", query], env)
    const ms = performance.now() - at

    if (code !== 0) throw new Error(`vibest search exited ${code}: ${stderr || stdout}`)
    const { data, unread } = decodeAnswer(stdout)

    return { ms, found: data.length, unread }
  }

  const socket = path.join(home, "vibest.sock")
  const settings = path.join(home, "vibest.json")

  await fs.writeFile(settings, '{ "search": false }')
  const without = watch(await start(), socket)
  await Bun.sleep(IDLE_MS)
  console.log(`search "switched off" ${await without()}`)
  await stop()
  await fs.rm(settings)

  const pid = await start()
  const started = performance.now()
  const building = watch(pid, socket)
  const during: Array<number> = []

  for (let unread = 1; unread > 0;) {
    const answer = await search(RARE)
    during.push(answer.ms)
    unread = answer.unread
    await Bun.sleep(1_000)
  }

  const took = (performance.now() - started) / 1_000

  if ((await search(RARE)).found !== 1) throw new Error("the made-up conversations were not read")

  const { size } = await fs.stat(path.join(home, "search.db"))

  console.log(
    `build sessions=${SESSIONS} records_mb=${(FILE * SESSIONS + LARGEST) / MB} took_s=${took.toFixed(0)} cpu_s=${cpuSeconds(pid).toFixed(0)} ${await building()} search_during_median_ms=${quantile(during, 50).toFixed(0)} search_during_slowest_ms=${Math.max(...during).toFixed(0)} search_db_mb=${(size / MB).toFixed(0)}`,
  )

  const queries = {
    "in one session": RARE,
    "a common phrase": page().slice(100, 130),
    "a common word": words[0]!,
    "two characters never said": "磁盘",
    "never said": "zqxj never said this",
    "never said, of common words": `${words[0]} ${words[1]} ${words[2]} zq`,
  }

  for (const [name, query] of Object.entries(queries)) {
    const answers = []

    for (let n = 0; n < RUNS; n++) answers.push(await search(query))
    const times = answers.map(({ ms }) => ms)

    console.log(
      `search "${name}" found=${answers[0]!.found} median_ms=${quantile(times, 50).toFixed(0)} slowest_ms=${Math.max(...times).toFixed(0)}`,
    )
  }

  await Bun.sleep(IDLE_MS)
  const idle = watch(pid, socket)
  await Bun.sleep(20_000)
  console.log(`idle ${await idle()}`)

  await stop()
  const again = await start()
  const checking = watch(again, socket)
  const checked = performance.now()
  const cpu = await untilQuiet(again)
  console.log(
    `next_start took_s=${((performance.now() - checked) / 1_000).toFixed(0)} cpu_s=${cpu.toFixed(0)} ${await checking()}`,
  )
})
