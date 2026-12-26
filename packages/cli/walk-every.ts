import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"

import { Database } from "bun:sqlite"
import { BunServices } from "@effect/platform-bun"
import { Bus } from "@vibest/core/bus"
import { harnessLayer, PI } from "@vibest/core/fakes/harnesses"
import { Harnesses } from "@vibest/core/harness/registry"
import { InboxStore } from "@vibest/core/inbox/store"
import { Attachments } from "@vibest/core/session/attachments"
import { SessionStore } from "@vibest/core/session/store"
import { Transcript } from "@vibest/core/session/transcript"
import { SqliteFile } from "@vibest/plugin-builtins"
import { agyReader } from "@vibest/plugin-harnesses/agy-transcript"
import { claudeReader } from "@vibest/plugin-harnesses/claude-transcript"
import { grokReader } from "@vibest/plugin-harnesses/grok-transcript"
import { opencodeReader } from "@vibest/plugin-harnesses/opencode-transcript"
import { piReader } from "@vibest/plugin-harnesses/pi-transcript"
import { ConfigProvider, Effect, Fiber, FileSystem, Layer, Stream } from "effect"

import { sqliteFiles } from "./src/vibestd/sqlite.bun.ts"

const [mode, harness, ...args] = process.argv.slice(2)
const HOME = "/tmp/walk-every"
const DIRECTORY = "/work/repo"
const KEY = "c0ffee00-0000-4000-8000-000000000000"
const SIDE = HOME + "/" + harness + ".side.json"
const FILES = {
  claude: HOME + "/.claude/projects/-work-repo/" + KEY + ".jsonl",
  pi: HOME + "/.pi/agent/sessions/--work-repo--/2026_" + KEY + ".jsonl",
  agy: HOME + "/.gemini/antigravity-cli/brain/" + KEY + "/.system_generated/logs/transcript.jsonl",
  opencode: HOME + "/.local/share/opencode/opencode.db",
  grok: HOME + "/.grok/agent-host/sessions/" + KEY + "/session.sqlite",
}

const WORDS = "the agent reads a file and then writes what it found in \"quotes\" with\nlines, paths/like/this.ts and numbers 12345 ".repeat(40_000)
let cursor = 0
const text = (size) => {
  if (cursor + size > WORDS.length) cursor = 0
  const slice = WORDS.slice(cursor, cursor + size)
  cursor += size + 7
  return slice
}

const jsonl = (file) => {
  const out = fs.openSync(file, "w")
  let buffer = [], buffered = 0
  const made = {
    size: 0,
    write: (value) => {
      const line = JSON.stringify(value) + "\n"
      const at = made.size
      const bytes = Buffer.byteLength(line)
      made.size += bytes
      buffered += bytes
      buffer.push(line)
      if (buffered > 8 * 1024 * 1024) made.flush()
      return at
    },
    flush: () => { fs.writeSync(out, buffer.join("")); buffer = []; buffered = 0 },
    end: () => made.flush(),
  }
  return made
}

const varint = (value) => value < 0x80 ? [value] : [(value % 0x80) + 0x80, ...varint(Math.floor(value / 0x80))]
const encoded = (fields) => Buffer.concat(fields.flatMap(([field, value]) => {
  if (typeof value === "number") return [Buffer.from([...varint(field * 8), ...varint(value)])]
  const bytes = typeof value === "string" ? Buffer.from(value) : Array.isArray(value) ? encoded(value) : value
  return [Buffer.from([...varint(field * 8 + 2), ...varint(bytes.length)]), bytes]
}))

const makers = {
  claude: (file) => {
    const out = jsonl(file)
    let n = 0, parent = null
    const go = (time, value) => {
      const uuid = "u" + String(++n)
      const at = out.write({ parentUuid: parent, isSidechain: false, ...value, uuid, timestamp: new Date(time).toISOString() })
      parent = uuid
      return at
    }
    return {
      out,
      user: (time, said) => go(time, { type: "user", message: { role: "user", content: said } }),
      step: (time, id, said, command, output) => {
        go(time, { type: "assistant", message: { id: "m" + id, role: "assistant", content: [{ type: "text", text: said }] } })
        go(time, { type: "assistant", message: { id: "m" + id, role: "assistant", content: [{ type: "tool_use", id, name: "Bash", input: { command, description: "Step" } }] } })
        go(time + 1000, { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: output }] } })
      },
      look: (time, id, name, bytes) => {
        go(time, { type: "assistant", message: { id: "m" + id, role: "assistant", content: [{ type: "tool_use", id, name: "Read", input: { file_path: name } }] } })
        go(time + 1000, { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: bytes.toString("base64") } }] }] } })
      },
      done: (time, said) => go(time, { type: "assistant", message: { id: "e" + n, role: "assistant", content: [{ type: "text", text: said }] } }),
    }
  },
  pi: (file) => {
    const out = jsonl(file)
    let n = 0, parent = null
    const go = (time, message) => {
      const id = String(++n)
      const at = out.write({ type: "message", id, parentId: parent, timestamp: new Date(time).toISOString(), message })
      parent = id
      return at
    }
    return {
      out,
      user: (time, said) => go(time, { role: "user", content: [{ type: "text", text: said }], timestamp: time }),
      step: (time, id, said, command, output) => {
        go(time, { role: "assistant", content: [{ type: "text", text: said }, { type: "toolCall", id, name: "bash", arguments: { command } }], stopReason: "toolUse" })
        go(time + 1000, { role: "toolResult", toolCallId: id, toolName: "bash", content: [{ type: "text", text: output }], isError: false })
      },
      look: (time, id, name, bytes) => {
        go(time, { role: "assistant", content: [{ type: "toolCall", id, name: "read", arguments: { path: name } }], stopReason: "toolUse" })
        go(time + 1000, { role: "toolResult", toolCallId: id, toolName: "read", content: [{ type: "text", text: "Read image file [image/png]" }, { type: "image", data: bytes.toString("base64"), mimeType: "image/png" }], isError: false })
      },
      done: (time, said) => go(time, { role: "assistant", content: [{ type: "text", text: said }], stopReason: "stop" }),
    }
  },
  agy: (file) => {
    const out = jsonl(file)
    let n = 0
    const go = (time, type, value) => out.write({ step_index: n++, type, status: "DONE", created_at: new Date(time).toISOString().slice(0, 19) + "Z", ...value })
    return {
      out,
      user: (time, said) => go(time, "USER_INPUT", { content: "<USER_REQUEST>\n" + said + "\n</USER_REQUEST>" }),
      step: (time, id, said, command, output) => {
        go(time, "PLANNER_RESPONSE", { content: said, tool_calls: [{ name: "run_command", args: { CommandLine: JSON.stringify(command), toolSummary: JSON.stringify("Step") } }] })
        go(time + 1000, "GENERIC", { content: "Command exited with code 0.\nCommand output:\n" + output })
      },
      look: (time, id, name, bytes) => {
        const uri = HOME + "/" + name
        fs.writeFileSync(uri, bytes)
        go(time, "PLANNER_RESPONSE", { tool_calls: [{ name: "view_file", args: { AbsolutePath: JSON.stringify(uri) } }] })
        go(time + 1000, "GENERIC", { content: "Seen", media: [{ mime_type: "image/png", uri }] })
      },
      done: (time, said) => go(time, "PLANNER_RESPONSE", { content: said }),
    }
  },
  opencode: (file) => {
    const db = new Database(file)
    db.run("CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, data TEXT)")
    db.run("CREATE UNIQUE INDEX session_message_session_seq_idx ON session_message (session_id, seq)")
    db.run("CREATE TABLE session_part (message_id TEXT, session_id TEXT, ordinal INTEGER, type TEXT, data TEXT, PRIMARY KEY (message_id, ordinal))")
    db.run("CREATE TABLE session_v2 (id TEXT PRIMARY KEY, revert TEXT)")
    db.run("CREATE TABLE blob (hash TEXT PRIMARY KEY, data BLOB)")
    db.run("CREATE TABLE blob_ref (hash TEXT, session_id TEXT)")
    const session = "ses_" + KEY
    db.run("INSERT INTO session_v2 VALUES (?, NULL)", [session])
    const insertMessage = db.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, ?, ?)")
    const insertPart = db.prepare("INSERT INTO session_part VALUES (?, ?, ?, ?, ?)")
    db.run("CREATE TABLE event_sequence (aggregate_id TEXT PRIMARY KEY, seq INTEGER)")
    const out = { size: 0, end: () => { db.run("INSERT INTO event_sequence VALUES (?, ?)", [session, seq]); db.run("COMMIT"); db.close() } }
    db.run("BEGIN")
    let seq = 0
    const message = (time, type, data) => {
      const json = JSON.stringify(data)
      out.size += json.length
      insertMessage.run("msg_" + ++seq, session, type, seq, time, json)
      return seq
    }
    const part = (ordinal, type, data) => {
      const json = JSON.stringify(data)
      out.size += json.length
      insertPart.run("msg_" + seq, session, ordinal, type, json)
    }
    return {
      out,
      user: (time, said) => message(time, "user", { text: said }),
      step: (time, id, said, command, output) => {
        message(time, "assistant", { content: [] })
        part(0, "text", { text: said })
        part(1, "tool", { id, name: "shell", state: { status: "completed", input: { command }, content: [{ type: "text", text: output }], metadata: { exit: 0 } }, time: { created: time, completed: time + 1000 } })
      },
      look: (time, id, name, bytes) => {
        db.prepare("INSERT INTO blob VALUES (?, ?)").run("hash" + id, bytes)
        message(time, "assistant", { content: [] })
        part(0, "tool", { id, name: "read", state: { status: "completed", input: { path: name }, content: [{ type: "file", mime: "image/png", uri: "media:hash" + id, name }], metadata: {} }, time: { created: time, completed: time + 1000 } })
      },
      done: (time, said) => { message(time, "assistant", { content: [] }); part(0, "text", { text: said }) },
    }
  },
  grok: (file) => {
    const db = new Database(file)
    db.run("CREATE TABLE ItemTable (key TEXT UNIQUE, value BLOB)")
    db.run("CREATE TABLE cursorDiskKV (key TEXT UNIQUE, value BLOB)")
    const insert = db.prepare("INSERT INTO cursorDiskKV VALUES (?, ?)")
    db.run("BEGIN")
    let count = 0, turn, turns = 0
    const out = {
      size: 0,
      end: () => {
        close()
        const json = Buffer.from(JSON.stringify({ version: 1, turns: [0, turns] }))
        const length = Buffer.alloc(4)
        length.writeUInt32LE(json.length)
        const root = blob(Buffer.concat([length, json]))
        db.run("INSERT INTO ItemTable VALUES ('agentHost:sessionManifest', ?)", [JSON.stringify({ manifestVersion: 2, latestRootBlobIdHex: root.toString("hex") })])
        db.run("COMMIT")
        db.close()
      },
    }
    const blob = (bytes) => {
      const id = Buffer.alloc(32)
      id.writeUInt32BE(++count, 28)
      insert.run("agentKv:blob:" + id.toString("hex"), bytes)
      out.size += bytes.length
      return id
    }
    const close = () => {
      if (turn === undefined) return
      const id = blob(encoded([[1, [[1, turn.said], ...turn.steps.map((step) => [2, step])]]]))
      insert.run("agentHost:turns:" + String(turns++).padStart(12, "0"), id)
      turn = undefined
    }
    return {
      out,
      user: (time, said) => {
        close()
        turn = { said: blob(encoded([[1, said], [25, time]])), steps: [] }
        return turns * 1_000_000
      },
      step: (time, id, said, command, output) => {
        turn.steps.push(blob(encoded([[1, [[1, said], [2, time]]]])))
        turn.steps.push(blob(encoded([[2, [[1, [[1, [[1, command], [15, "Step"]]], [2, [[1, [[3, 0], [5, output]]]]]]], [57, id], [59, time]]]])))
      },
      look: (time, id, name, bytes) => {
        const picture = blob(bytes)
        turn.steps.push(blob(encoded([[2, [[8, [[1, [[1, name]]], [2, [[1, [[7, name], [9, picture]]]]]]], [57, id], [59, time], [60, time + 1000]]]])))
      },
      done: (time, said) => turn.steps.push(blob(encoded([[1, [[1, said], [2, time]]]]))),
    }
  },
}

const make = (megabytes) => {
  const total = megabytes * 1024 * 1024
  fs.mkdirSync(path.dirname(FILES[harness]), { recursive: true })
  const to = makers[harness](FILES[harness])
  const executions = [], handed = {}, marks = []
  let time = Date.UTC(2026, 10, 1)
  const turn = (rounds, open = false) => {
    time += 5_000
    const executionId = executions.length + 1
    const execution = { executionId, allocatedAt: time, endedAt: null, outcome: null, failure: null }
    executions.push(execution)
    const said = "Prompt " + executionId + ": " + text(200)
    handed[executionId] = [{ id: executionId, sender: { type: "user" }, recipient: "ses_a", text: said, status: "delivered", delivery: "queue", handoff: false, enqueuedAt: time }]
    time += 1_000
    marks.push(to.user(time, said))
    for (let i = 0; i < rounds; i++) {
      time += 9_000
      to.step(time, "t" + executionId + "x" + i, text(300), text(2800), text(9000))
    }
    if (open) return
    time += 3_000
    to.done(time, "Done " + executionId + ": " + text(800))
    time += 2_000
    execution.endedAt = time
    execution.outcome = "completed"
  }
  while (to.out.size < total) turn(10 + (executions.length * 7) % 41)
  if (process.env.RUNNING) turn(Number(process.env.RUNNING), true)
  to.out.end()
  fs.writeFileSync(SIDE, JSON.stringify({ executions, handed, middle: marks[Math.floor(marks.length / 2)], last: marks.at(-1) }))
  console.log(JSON.stringify({ harness, bytes: fs.statSync(FILES[harness]).size, turns: executions.length }))
}

const load = async () => {
  const side = JSON.parse(fs.readFileSync(SIDE, "utf8"))
  const reader = await Effect.runPromise(Effect.gen(function* () {
    const files = yield* FileSystem.FileSystem
    const sqlite = yield* SqliteFile.Service
    return { claude: () => claudeReader(files), pi: () => piReader(files), agy: () => agyReader(files), opencode: () => opencodeReader(sqlite), grok: () => grokReader(sqlite) }[harness]()
  }).pipe(Effect.provide([BunServices.layer, sqliteFiles])))
  const definition = { ...PI, id: harness, transcript: reader }
  const layer = Transcript.layer.pipe(Layer.provide(Layer.mergeAll(
    BunServices.layer,
    Layer.mock(Bus.Service, { sequenceOf: () => Effect.succeed(1) }),
    Layer.mock(SessionStore.Service, {
      executionsSince: (_id, since) => Effect.succeed(side.executions.filter(({ endedAt }) => endedAt === null || endedAt >= since)),
      sessionIdentity: () => Effect.succeed({ id: "ses_a", projectId: "p", agent: "general", directory: DIRECTORY, harness, harnessSessionId: KEY, parentSessionId: null }),
    }),
    Layer.mock(InboxStore.Service, { handedIn: (_id, execution) => Effect.succeed(side.handed[execution] ?? []) }),
    Layer.mock(Attachments.Service, { shown: (_session, { text }) => Effect.succeed({ text, files: [] }) }),
    Layer.mock(Harnesses.Service, { all: [definition], find: () => definition }),
    harnessLayer(),
    ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME })),
  )))
  const context = await Effect.runPromise(Effect.scoped(Layer.build(layer)))
  const run = (effect) => Effect.runPromise(Effect.provide(effect, context))
  const service = await run(Transcript.Service)
  const or = (effect) => run(Effect.match(effect, { onSuccess: (answer) => answer, onFailure: (e) => ({ failed: e._tag }) }))
  return { side, service, list: (query) => or(service.list("ses_a", query)), get: (id, part) => or(service.get("ses_a", id, part)) }
}

const run = async (what) => {
  const { side, list, get } = await load()
  const kept = HOME + "/" + harness + ".first.json"
  const first = fs.existsSync(kept) ? JSON.parse(fs.readFileSync(kept, "utf8")) : {}
  const ask = {
    none: async () => ({ data: [] }),
    first: () => list({ limit: 50 }),
    older: () => list({ cursor: first.next, limit: 50 }),
    middle: () => list({ cursor: "older:" + KEY + ":" + side.middle, limit: 50 }),
    get: () => get(KEY + ":" + side.middle),
    refresh: () => list({ cursor: "newer:" + KEY + ":" + side.last, limit: 50 }),
    quiet: () => list({ cursor: first.previous, limit: 50 }),
  }[what]
  const times = []
  let answer
  for (let i = 0; i < (what === "refresh" || what === "quiet" ? 5 : 1); i++) {
    const from = performance.now()
    answer = await ask()
    times.push(Math.round((performance.now() - from) * 10) / 10)
  }
  if (what === "first") fs.writeFileSync(kept, JSON.stringify(answer.cursor))
  console.log(JSON.stringify({ harness, what, ms: times, messages: answer.data?.length, failed: answer.failed, id: answer.id, answered: JSON.stringify(answer).length, rss: Math.round(process.memoryUsage().rss / 1048576) }))
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

const whole = async () => {
  const { list, get, side } = await load()
  const pages = {}
  for (const limit of [3, 7, 50]) {
    const all = []
    let cursor
    do {
      const answer = await list({ limit, cursor })
      if (answer.failed) throw new Error(answer.failed)
      if (answer.data.length > limit) throw new Error("more than " + limit)
      if (cursor !== undefined && answer.cursor.previous) throw new Error("previous on an older page")
      all.push(...answer.data)
      cursor = answer.cursor.next
    } while (cursor !== undefined)
    pages[limit] = all
  }
  const all = pages[50]
  const ends = all.filter((m) => m.role === "system")
  const times = all.map((m) => m.metadata.executionId)
  const others = all.filter((m) => m.role !== "system")
  let right = 0, slowest = 0, parts = 0
  const wrong = []
  const { Transcript: T } = await import("@vibest/schema/transcript")
  for (const message of others) {
    const from = performance.now()
    const got = await get(message.id)
    slowest = Math.max(slowest, performance.now() - from)
    if (!got.failed && same({ ...got, parts: got.parts.map(T.summary) }, message)) right++
    else wrong.push(message.id + " " + (got.failed ?? "differs"))
    for (const part of got.parts ?? []) {
      const ref = (part.callProviderMetadata ?? part.providerMetadata)?.vibest.ref
      if (ref === undefined || part.type === "reasoning") continue
      parts++
      const { delivered, ...metadata } = message.metadata
      const alone = await get(message.id, ref)
      if (!same(alone, { id: message.id, role: message.role, metadata, parts: [part] })) wrong.push(message.id + " " + ref + " " + JSON.stringify(alone).slice(0, 300))
    }
  }
  console.log(JSON.stringify({ harness, what: "whole", messages: others.length, ends: ends.length, turns: side.executions.length, limitsAgree: same(pages[3], all) && same(pages[7], all), unique: new Set(all.map((m) => m.id)).size === all.length, newestFirst: times.every((t, n) => n === 0 || t <= times[n - 1]), getRight: right, parts, wrongs: wrong.length, wrong: wrong.slice(0, 5), slowestGetMs: Math.round(slowest) }))
  console.log("   an end: " + JSON.stringify(ends[0]))
}

const looks = async (name) => {
  const { list } = await load()
  const kept = "/tmp/looks-" + harness
  const query = { limit: 50, ...(name !== "first" && { cursor: fs.readFileSync(kept, "utf8") }) }
  const times = []
  let answer
  for (let i = 0; i < 5; i++) {
    const from = performance.now()
    answer = await list(query)
    times.push(Math.round((performance.now() - from) * 10) / 10)
  }
  fs.writeFileSync(kept, answer.cursor.previous)
  const steps = answer.data.flatMap((m) => m.parts).filter((part) => part.type === "dynamic-tool").length
  console.log(JSON.stringify({ harness, name, characters: JSON.stringify(answer).length, messages: answer.data.length, steps, ms: times, cursor: answer.cursor }))
  if (answer.data.length === 0) console.log("   " + JSON.stringify(answer))
}

const pictures = async (count) => {
  const to = makers.claude((fs.mkdirSync(path.dirname(FILES.claude), { recursive: true }), FILES.claude))
  const time = Date.UTC(2026, 10, 1)
  const image = crypto.randomBytes(1024 * 1024).toString("base64")
  to.user(time, "Look at the pages")
  for (let i = 0; i < count; i++) {
    to.step(time + i * 1000, "p" + i, "Next page", "shot " + i, [{ type: "image", source: { type: "base64", media_type: "image/png", data: image } }])
  }
  to.done(time + count * 1000, "Seen")
  to.out.end()
  fs.writeFileSync(SIDE, JSON.stringify({ executions: [{ executionId: 1, allocatedAt: time - 1000, endedAt: time + count * 1000 + 1000, outcome: "completed", failure: null }], handed: {} }))
  const { list, get } = await load()
  let from = performance.now()
  const listed = await list({ limit: 50 })
  const listMs = performance.now() - from
  from = performance.now()
  const got = await get(listed.data.find((m) => m.role === "assistant").id)
  console.log(JSON.stringify({ what: "pictures", count, listCharacters: JSON.stringify(listed).length, listMs: Math.round(listMs), getCharacters: JSON.stringify(got).length, getMs: Math.round(performance.now() - from), rss: Math.round(process.memoryUsage().rss / 1048576) }))
}

const makeShots = (count) => {
  fs.mkdirSync(path.dirname(FILES[harness]), { recursive: true })
  const to = makers[harness](FILES[harness])
  const time = Date.UTC(2026, 10, 1)
  to.user(time, "Look at the pages")
  for (let i = 0; i < count; i++) to.look(time + 1000 + i * 2000, "p" + i, "page" + i + ".png", crypto.randomBytes(1024 * 1024))
  to.done(time + 2000 + count * 2000, "Seen")
  to.out.end()
  fs.writeFileSync(SIDE, JSON.stringify({ executions: [{ executionId: 1, allocatedAt: time - 1000, endedAt: time + count * 2000 + 3000, outcome: "completed", failure: null }], handed: {} }))
}

const shots = async (what) => {
  const { list, get } = await load()
  const kept = HOME + "/" + harness + ".shot"
  const start = process.resourceUsage().maxRSS
  const [id, ref] = what === "list" ? [] : JSON.parse(fs.readFileSync(kept, "utf8"))
  const from = performance.now()
  const answer = what === "list" ? await list({ limit: 50 }) : await get(id, what === "part" ? ref : undefined)
  const ms = Math.round(performance.now() - from)
  const files = (answer.data ?? [answer]).flatMap(({ parts = [] }) => parts).filter((part) => part.type === "file")
  if (what === "list") fs.writeFileSync(kept, JSON.stringify([answer.data.find((m) => m.role === "assistant").id, files[25].providerMetadata.vibest.ref]))
  console.log(JSON.stringify({ harness, what: "shots " + what, ms, failed: answer.failed, answered: JSON.stringify(answer).length, files: files.length, withContent: files.filter(({ url }) => url.length > 1_000_000).length, ref: what === "part" ? files[0]?.providerMetadata.vibest.ref === ref : undefined, turn: answer.metadata?.executionId, mbBefore: Math.round(start / 1024), mbAtMost: Math.round(process.resourceUsage().maxRSS / 1024) }))
}

const makeLarge = (megabytes) => {
  fs.mkdirSync(path.dirname(FILES[harness]), { recursive: true })
  const to = makers[harness](FILES[harness])
  const executions = [], handed = {}
  let time = Date.UTC(2026, 10, 1)
  let last
  const turn = (work) => {
    const executionId = executions.length + 1
    const said = "Prompt " + executionId
    const execution = { executionId, allocatedAt: time, endedAt: null, outcome: "completed", failure: null }
    handed[executionId] = [{ id: executionId, sender: { type: "user" }, recipient: "ses_a", text: said, status: "delivered", delivery: "queue", handoff: false, enqueuedAt: time }]
    executions.push(execution)
    last = to.user((time += 1000), said)
    work()
    to.done((time += 1000), "Done " + executionId)
    execution.endedAt = time += 2000
    time += 5000
  }
  let n = 0
  turn(() => { while (to.out.size < megabytes * 1024 * 1024) to.step((time += 1100), "t" + n++, text(300), text(800), text(9000)) })
  const image = harness === "claude" ? [{ type: "image", source: { type: "base64", media_type: "image/png", data: crypto.randomBytes(1024 * 1024).toString("base64") } }] : text(9000)
  turn(() => to.step((time += 1100), "picture", "Look", "shot", image))
  to.out.end()
  fs.writeFileSync(SIDE, JSON.stringify({ executions, handed, last }))
  console.log(JSON.stringify({ harness, what: "large", bytes: fs.statSync(FILES[harness]).size, steps: n }))
}

const large = async (what) => {
  const { side, service, list, get } = await load()
  const kept = HOME + "/" + harness + ".answer"
  const start = process.resourceUsage().maxRSS
  const from = performance.now()
  const cpu = process.cpuUsage()
  let answer
  if (what === "end") answer = await list({ limit: 2 })
  if (what === "page") answer = await list({ limit: 50 })
  if (what === "refresh") answer = await list({ cursor: "newer:" + KEY + ":" + side.last, limit: 50 })
  if (what === "get") answer = await get(fs.readFileSync(kept, "utf8"))
  if (what === "listen") {
    let told = 0
    const listener = Effect.runFork(Stream.runForEach(service.watch("ses_a"), () => Effect.sync(() => told++)))
    await Bun.sleep(10_000)
    await Effect.runPromise(Fiber.interrupt(listener))
    answer = { told }
  }
  if (what === "nobody") await Bun.sleep(10_000)
  const used = process.cpuUsage(cpu)
  if (what === "end") fs.writeFileSync(kept, answer.data.find((m) => m.role === "assistant").id)
  console.log(JSON.stringify({ harness, what: "large " + what, ms: Math.round(performance.now() - from), cpuMs: Math.round((used.user + used.system) / 1000), messages: answer?.data?.length, told: answer?.told, failed: answer?.failed, answered: JSON.stringify(answer ?? null).length, turn: answer?.metadata?.executionId, mbBefore: Math.round(start / 1024), mbAtMost: Math.round(process.resourceUsage().maxRSS / 1024) }))
}

if (mode === "make-large") makeLarge(Number(args[0]))
if (mode === "large") await large(args[0])
if (mode === "looks") await looks(args[0])
if (mode === "make") make(Number(args[0]))
if (mode === "run") await run(args[0])
if (mode === "whole") await whole()
if (mode === "pictures") await pictures(Number(args[0]))
if (mode === "make-shots") makeShots(Number(args[0]))
if (mode === "shots") await shots(args[0])
