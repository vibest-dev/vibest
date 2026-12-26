import fs from "node:fs"
import path from "node:path"

import { BunServices } from "@effect/platform-bun"
import { harnessLayer, PI } from "@vibest/core/fakes/harnesses"
import { Harnesses } from "@vibest/core/harness/registry"
import { InboxStore } from "@vibest/core/inbox/store"
import { SessionStore } from "@vibest/core/session/store"
import { ConfigProvider, Effect, Layer } from "effect"

const [mode, ...args] = process.argv.slice(2)
const HOME = "/tmp/walk-home"
const DIRECTORY = "/work/repo"
const KEY = "c0ffee00-0000-4000-8000-000000000000"
const FILE = `${HOME}/.claude/projects/-work-repo/${KEY}.jsonl`
const SIDE = `${HOME}/side.json`

const WORDS = "the agent reads a file and then writes what it found in \"quotes\" with\nlines, paths/like/this.ts and numbers 12345 ".repeat(40_000)
let cursor = 0
const text = (size) => {
  if (cursor + size > WORDS.length) cursor = 0
  const slice = WORDS.slice(cursor, cursor + size)
  cursor += size + 7
  return slice
}

const make = (megabytes) => {
  const total = megabytes * 1024 * 1024
  fs.mkdirSync(path.dirname(FILE), { recursive: true })
  const out = fs.openSync(FILE, "w")
  let offset = 0, buffer = [], buffered = 0, lines = 0, n = 0, time = Date.UTC(2026, 10, 1)
  const kinds = {}
  let parent = null
  const flush = () => { fs.writeSync(out, buffer.join("")); buffer = []; buffered = 0 }
  const write = (kind, value) => {
    const line = JSON.stringify(value) + "\n"
    const bytes = Buffer.byteLength(line)
    const at = offset
    buffer.push(line); buffered += bytes; offset += bytes; lines++
    kinds[kind] = (kinds[kind] ?? 0) + bytes
    if (buffered > 8 * 1024 * 1024) flush()
    return at
  }
  const entry = (kind, extra, from = parent) => {
    const uuid = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`
    time += 700
    const at = write(kind, { parentUuid: from, isSidechain: false, ...extra, uuid, timestamp: new Date(time).toISOString(), sessionId: KEY, cwd: DIRECTORY, version: "2.1.358", gitBranch: "main", userType: "external" })
    return { uuid, at }
  }
  const go = (kind, extra) => { const made = entry(kind, extra); parent = made.uuid; return made }
  const executions = [], handed = {}, marks = []
  let message = 0
  const deliver = (executionId, value) => (handed[executionId] ??= []).push({ id: ++message, sender: { type: message % 3 === 0 ? "vibest" : "user" }, recipient: "ses_a", text: value, status: "delivered", delivery: "queue", handoff: false })
  const big = megabytes >= 200
  const turn = (rounds) => {
    const executionId = executions.length + 1
    time += 5_000
    const execution = { executionId, allocatedAt: time, endedAt: null, outcome: null, failure: null }
    executions.push(execution)
    const prompt = `Prompt ${executionId}: ${text(200)}`
    deliver(executionId, prompt)
    const first = go("text", { type: "user", message: { role: "user", content: prompt } })
    marks.push(first.at)
    write("snapshots", { type: "file-history-snapshot", messageId: first.uuid, snapshot: { messageId: first.uuid, trackedFileBackups: {}, timestamp: new Date(time).toISOString() }, isSnapshotUpdate: false })
    for (let round = 0; round < rounds; round++) {
      const id = `msg_${executionId}_${round}`
      const usage = { model: "claude", usage: { input_tokens: 1, output_tokens: 2 } }
      go("text", { type: "assistant", message: { id, role: "assistant", ...usage, content: [{ type: round % 3 === 0 ? "thinking" : "text", [round % 3 === 0 ? "thinking" : "text"]: text(300) }] } })
      const calls = Array.from({ length: round % 10 === 3 || round % 10 === 6 ? 3 : 1 }, (_, i) => {
        const tool = `toolu_${executionId}_${round}_${i}`
        const edit = round % 4 === 1
        const input = edit
          ? { file_path: `${DIRECTORY}/src/file${round % 7}.ts`, old_string: text(1500), new_string: text(1500) }
          : { command: text(2800), description: `Step ${round}` }
        const { uuid, at } = go("calls", { type: "assistant", message: { id, role: "assistant", ...usage, content: [{ type: "tool_use", id: tool, name: edit ? "Edit" : "Bash", input }] } })
        return { tool, uuid, edit, at }
      })
      time += 8_000
      const done = round % 2 ? calls : [...calls.slice(1), ...calls.slice(0, 1)]
      for (const { tool, uuid, edit } of done) {
        const failed = round % 9 === 5
        const output = text(edit ? 400 : 5400)
        const result = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: tool, content: failed ? `Exit code 1\n${output}` : output, is_error: failed }] }, toolUseResult: edit && !failed ? { filePath: "x", structuredPatch: [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 3, lines: [" a", "-b", "+c", "+d"] }], originalFile: text(9000) } : { stdout: output, stderr: "", interrupted: false } }
        parent = entry("results", result, uuid).uuid
      }
      go("other", { type: "attachment", attachment: { type: "todo_reminder", content: [{ type: "text", text: text(7300) }] } })
      const size = Math.round(44_000 * (offset / total) ** 3)
      write("snapshots", { type: "file-history-snapshot", messageId: parent, snapshot: { messageId: parent, trackedFileBackups: { "src/a.ts": { backupFileName: text(size), version: 1 } } }, isSnapshotUpdate: true })
      if (executionId % 4 === 0 && round === 5) {
        const steer = `Steer ${executionId}: ${text(100)}`
        deliver(executionId, steer)
        go("text", { type: "attachment", attachment: { type: "queued_command", prompt: steer, commandMode: "prompt" } })
      }
    }
    go("text", { type: "assistant", message: { id: `msg_${executionId}_end`, role: "assistant", content: [{ type: "text", text: text(800) }] } })
    time += 500
    execution.endedAt = time
    execution.outcome = "completed"
  }
  const last = 100
  const room = big ? 100 * 80_000 : 0
  while (offset < total - room) {
    const count = executions.length
    if (count % 40 === 17) {
      const before = parent
      turn(8)
      parent = before
    }
    if (count % 30 === 29) {
      const { uuid } = entry("other", { type: "system", subtype: "compact_boundary", content: "Conversation compacted", logicalParentUuid: parent }, null)
      parent = uuid
      go("text", { type: "user", isCompactSummary: true, message: { role: "user", content: text(3000) } })
    }
    turn(10 + (count * 7) % 41)
  }
  if (big) turn(last)
  flush()
  fs.closeSync(out)
  const middle = marks[Math.floor(marks.length / 2)]
  fs.writeFileSync(SIDE, JSON.stringify({ executions, handed, middle, last: marks.at(-1), marks }))
  console.log(JSON.stringify({ bytes: offset, lines, turns: executions.length, kinds, lastTurnBytes: offset - marks.at(-1), middle }))
}

const load = async (version) => {
  const now = version === "after"
  const { Transcript } = await import(now ? "@vibest/core/session/transcript" : "@vibest/core/session/transcript-before")
  const claude = await import(now ? "@vibest/plugin-harnesses/claude-transcript" : "@vibest/plugin-harnesses/before/claude-transcript")
  const side = JSON.parse(fs.readFileSync(SIDE, "utf8"))
  const definition = { ...PI, id: "claude", transcript: { path: claude.claudeTranscriptPath, skipped: claude.CLAUDE_SKIPPED, decode: claude.claudeTranscript } }
  const layer = Transcript.layer.pipe(Layer.provide(Layer.mergeAll(
    BunServices.layer,
    Layer.mock(SessionStore.Service, {
      executionsSince: (_id, since) => Effect.succeed(side.executions.filter(({ endedAt }) => endedAt === null || endedAt >= since)),
      sessionIdentity: () => Effect.succeed({ id: "ses_a", projectId: "p", agent: "general", directory: DIRECTORY, harness: "claude", harnessSessionId: KEY, parentSessionId: null }),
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

const run = async (version, what) => {
  const { side, page, part } = await load(version)
  const first = JSON.parse(fs.existsSync(`${HOME}/first.json`) ? fs.readFileSync(`${HOME}/first.json`, "utf8") : "{}")
  const ask = {
    none: async () => ({ messages: [] }),
    first: () => page({ limit: 50 }),
    older: () => page({ before: first.before, limit: 50 }),
    middle: () => page({ before: `${KEY}:${side.middle}`, limit: 50 }),
    part: () => part(first.part),
    refresh: () => page({ after: `${KEY}:${side.last}`, limit: 50 }),
  }[what]
  const times = []
  let answer
  for (let i = 0; i < (what === "refresh" ? 10 : 1); i++) {
    const from = performance.now()
    answer = await ask()
    times.push(Math.round(performance.now() - from))
  }
  if (version === "after" && what === "first") {
    const middle = await page({ before: `${KEY}:${side.middle}`, limit: 50 })
    const step = middle.messages.flatMap(({ parts }) => parts).find((each) => each.type === "dynamic-tool")
    fs.writeFileSync(`${HOME}/first.json`, JSON.stringify({ before: answer.cursor.before, part: step.callProviderMetadata.vibest.ref }))
  }
  console.log(JSON.stringify({ version, what, ms: times, messages: answer.messages?.length, state: answer.part?.state, answered: JSON.stringify(answer).length }))
}

const same = async () => {
  const before = await load("before"), after = await load("after")
  const differs = []
  const count = { pages: 0, parts: 0, refreshes: 0 }
  const both = async (name, ask) => {
    const [old, now] = [await ask(before), await ask(after)]
    if (JSON.stringify(old) !== JSON.stringify(now)) differs.push({ name, old: JSON.stringify(old).slice(0, 300), now: JSON.stringify(now).slice(0, 300) })
    return now
  }
  const refs = [], ids = []
  for (const limit of [3, 50]) {
    let query = { limit }
    while (query !== undefined) {
      const page = await both(`page ${JSON.stringify(query)}`, ({ page }) => page(query))
      count.pages++
      if (limit === 50) {
        ids.push(...page.messages.map(({ id }) => id))
        refs.push(...page.messages.flatMap(({ parts }) => parts.flatMap((part) => part.callProviderMetadata?.vibest.ref ?? part.providerMetadata?.vibest.ref ?? [])))
      }
      query = page.cursor.before === null || (limit === 3 && count.pages >= 40) ? undefined : { before: page.cursor.before, limit }
    }
  }
  for (const id of ids.filter((_, i) => i % 9 === 0)) { await both(`after ${id}`, ({ page }) => page({ after: id, limit: 50 })); count.refreshes++ }
  for (const id of ids.slice(0, 60)) { await both(`after ${id}`, ({ page }) => page({ after: id, limit: 50 })); count.refreshes++ }
  for (const ref of refs.filter((_, i) => i % 7 < 2)) { await both(`part ${ref}`, ({ part }) => part(ref)); count.parts++ }
  const shown = await Promise.all(refs.map(async (ref) => (await after.part(ref)).failed === undefined))
  console.log(JSON.stringify({ count, messages: ids.length, refs: refs.length, notFoundBefore: (await Promise.all(refs.filter((_, i) => i % 7 < 2).map((ref) => before.part(ref)))).filter(({ failed }) => failed).length, notFoundNow: shown.filter((found) => !found).length, differs: differs.length }))
  console.log(JSON.stringify(Object.groupBy(differs, ({ name }) => name.split(" ")[0]), (key, value) => (Array.isArray(value) && value.length > 4 ? [value.length, ...value.slice(0, 4)] : value), 1))
}

if (mode === "make") make(Number(args[0]))
if (mode === "run") await run(args[0], args[1])
if (mode === "same") await same()
