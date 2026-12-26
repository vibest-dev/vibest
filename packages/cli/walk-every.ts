import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"

import { Database } from "bun:sqlite"
import { BunServices } from "@effect/platform-bun"
import { Bus } from "@vibest/core/bus"
import { harnessLayer, PI } from "@vibest/core/fakes/harnesses"
import { Harnesses } from "@vibest/core/harness/registry"
import { InboxStore } from "@vibest/core/inbox/store"
import { SessionStore } from "@vibest/core/session/store"
import { Transcript } from "@vibest/core/session/transcript"
import { SqliteFile } from "@vibest/plugin-builtins"
import { agyReader } from "@vibest/plugin-harnesses/agy-transcript"
import { claudeReader } from "@vibest/plugin-harnesses/claude-transcript"
import { grokReader } from "@vibest/plugin-harnesses/grok-transcript"
import { opencodeReader } from "@vibest/plugin-harnesses/opencode-transcript"
import { piReader } from "@vibest/plugin-harnesses/pi-transcript"
import { ConfigProvider, Effect, FileSystem, Layer } from "effect"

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
        turn.steps.push(blob(encoded([[1, [[1, said]]]])))
        turn.steps.push(blob(encoded([[2, [[1, [[1, [[1, command], [15, "Step"]]], [2, [[1, [[3, 0], [5, output]]]]]]], [57, id], [59, time]]]])))
      },
      done: (time, said) => turn.steps.push(blob(encoded([[1, [[1, said]]]]))),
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
    handed[executionId] = [{ id: executionId, sender: { type: "user" }, recipient: "ses_a", text: said, status: "delivered", delivery: "queue", handoff: false }]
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
      conversationSince: () => Effect.succeed(0),
      executionsSince: (_id, since) => Effect.succeed(side.executions.filter(({ endedAt }) => endedAt === null || endedAt >= since)),
      sessionIdentity: () => Effect.succeed({ id: "ses_a", projectId: "p", agent: "general", directory: DIRECTORY, harness, harnessSessionId: KEY, parentSessionId: null }),
    }),
    Layer.mock(InboxStore.Service, { undeliveredTo: () => Effect.succeed([]), handedIn: (_id, execution) => Effect.succeed(side.handed[execution] ?? []) }),
    Layer.mock(Harnesses.Service, { all: [definition], find: () => definition }),
    harnessLayer(),
    ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME })),
  )))
  const context = await Effect.runPromise(Effect.scoped(Layer.build(layer)))
  const run = (effect) => Effect.runPromise(Effect.provide(effect, context))
  const service = await run(Transcript.Service)
  return { side, page: (query) => run(service.page("ses_a", query)), part: (ref) => run(Effect.match(service.part("ses_a", ref), { onSuccess: (part) => part, onFailure: (e) => ({ failed: e._tag }) })) }
}

const stepIn = (page) => page.messages.flatMap(({ parts }) => parts).find((each) => each.type === "dynamic-tool").callProviderMetadata.vibest.ref

const run = async (what) => {
  const { side, page, part } = await load()
  const kept = HOME + "/" + harness + ".first.json"
  const first = fs.existsSync(kept) ? JSON.parse(fs.readFileSync(kept, "utf8")) : {}
  const ask = {
    none: async () => ({ messages: [] }),
    first: () => page({ limit: 50 }),
    older: () => page({ before: first.before, limit: 50 }),
    middle: () => page({ before: KEY + ":" + side.middle, limit: 50 }),
    part: () => part(first.part),
    refresh: () => page({ after: KEY + ":" + side.last, limit: 50 }),
  }[what]
  const times = []
  let answer
  for (let i = 0; i < (what === "refresh" ? 5 : 1); i++) {
    const from = performance.now()
    answer = await ask()
    times.push(Math.round(performance.now() - from))
  }
  if (what === "first") fs.writeFileSync(kept, JSON.stringify({ before: answer.cursor.before, part: stepIn(answer) }))
  console.log(JSON.stringify({ harness, what, ms: times, messages: answer.messages?.length, turns: answer.turns?.length, state: answer.part?.state, answered: JSON.stringify(answer).length }))
}

const answers = async () => {
  const { page, part } = await load()
  const say = (name, answer) => console.log("ANSWER " + harness + " " + name + " " + crypto.createHash("sha256").update(JSON.stringify(answer)).digest("hex").slice(0, 16) + " " + (answer.messages?.length ?? answer.failed ?? answer.part?.state ?? answer.part?.type))
  const ids = [], refs = []
  for (const limit of [3, 50]) {
    let before = null, first = true
    while (first || before !== null) {
      const answer = await page({ limit, ...(before !== null && { before }) })
      say("page/" + limit + "/" + (before?.slice(KEY.length) ?? ""), answer)
      if (limit === 50) {
        ids.push(...answer.messages.map(({ id }) => id))
        refs.push(...answer.messages.flatMap(({ parts }) => parts.flatMap((each) => each.callProviderMetadata?.vibest.ref ?? [])))
      }
      before = answer.cursor.before
      first = false
    }
  }
  for (const id of ids) say("after/" + id.slice(KEY.length), await page({ after: id, limit: 50 }))
  for (const ref of refs) say("part/" + ref.slice(KEY.length), await part(ref))
}

const len = (value) => (value === undefined ? 0 : JSON.stringify(value).length)
const sum = (values) => values.reduce((a, b) => a + b, 0)

const made = async (name) => {
  const { page } = await load()
  const first = await page({ limit: 50 })
  const answer = name === "first" ? first : await page({ after: first.cursor.after, limit: 50 })
  const parts = answer.messages.flatMap((m) => m.parts.map((part) => ({ role: m.role, part })))
  const texts = parts.filter(({ part }) => part.type === "text")
  const steps = parts.flatMap(({ part }) => (part.type === "dynamic-tool" ? [part] : []))
  const facts = steps.map((step) => step.callProviderMetadata.vibest)
  const said = (role) => sum(texts.filter((t) => t.role === role).map(({ part }) => len(part.text) - 2))
  const field = (objects, key) => sum(objects.map((object) => (key in object ? len(key) + 2 + len(object[key]) : 0)))
  const total = len(answer)
  const own = {
    agentTexts: said("assistant"), promptTexts: said("user"),
    aroundTexts: sum(texts.map(({ part }) => len(part))) - said("assistant") - said("user"),
    steps: sum(steps.map(len)),
    delivered: sum(answer.messages.map((m) => len(m.metadata.delivered))),
    turns: len(answer.turns),
  }
  console.log(JSON.stringify({ harness, name, total, zipped: Bun.gzipSync(JSON.stringify(answer)).length, messages: answer.messages.length, turnsShown: answer.turns?.length, textParts: texts.length, stepCount: steps.length, perStep: Math.round(own.steps / steps.length), ...own, rest: total - sum(Object.values(own)) }))
  console.log("   a step:", JSON.stringify(Object.fromEntries([...["type", "toolName", "toolCallId", "input", "state", "output"].map((key) => [key, Math.round(field(steps, key) / steps.length)]), ...["ref", "size", "title", "kind", "startedAt", "endedAt"].map((key) => [key, Math.round(field(facts, key) / steps.length)])])))
  console.log("   " + JSON.stringify(steps.at(-1)))
}

const looks = async (name) => {
  const { page } = await load()
  const kept = "/tmp/looks-" + harness
  const query = { limit: 50, ...(name !== "first" && { after: fs.readFileSync(kept, "utf8") }) }
  const times = []
  let answer
  for (let i = 0; i < 5; i++) {
    const from = performance.now()
    answer = await page(query)
    times.push(Math.round((performance.now() - from) * 10) / 10)
  }
  fs.writeFileSync(kept, answer.cursor.after)
  const steps = answer.messages.flatMap((m) => m.parts).filter((part) => part.type === "dynamic-tool").length
  console.log(JSON.stringify({ harness, name, characters: JSON.stringify(answer).length, messages: answer.messages.length, steps, turns: answer.turns?.length, ms: times, replaced: answer.replaced, after: answer.cursor.after }))
  if (answer.messages.length === 0) console.log("   " + JSON.stringify(answer))
}

if (mode === "looks") await looks(args[0])
if (mode === "made") await made(args[0])
if (mode === "make") make(Number(args[0]))
if (mode === "run") await run(args[0])
if (mode === "answers") await answers()
