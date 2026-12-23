import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { SqliteClient } from "@effect/sql-sqlite-bun"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { SQL_NAMES } from "@vibest/core/database/database"
import { PlatformNode } from "@vibest/core/effect/platform"
import { type Said, SearchStore } from "@vibest/core/search/store"
import { claudeTranscript, claudeTranscriptPath } from "@vibest/plugin-harnesses/claude-transcript"
import { fileTranscript } from "@vibest/plugin-harnesses/transcript-file"
import { Effect, FileSystem, Layer } from "effect"

const MB = 1_000_000
const SESSIONS = 2_600
const TEXT_PER_SESSION = 145_000
const MESSAGE = 1_500
const FILES = [1, 5, 66, 300]
const TEXT_PART = 0.04
const RUNS = 5
const SHOWN = 50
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

const rss = () => Math.round(process.memoryUsage().rss / MB)

const watched = async <A>(work: () => Promise<A>) => {
  let last = performance.now()
  let stall = 0
  let memory = 0

  const timer = setInterval(() => {
    const now = performance.now()

    stall = Math.max(stall, now - last)
    memory = Math.max(memory, rss())
    last = now
  }, 5)

  const start = performance.now()
  const result = await work()
  const ms = performance.now() - start

  await Bun.sleep(20)
  clearInterval(timer)

  return { result, ms, stall, memory: Math.max(memory, rss()) }
}

const conversation = (session: number): ReadonlyArray<Said> =>
  Array.from({ length: Math.round(TEXT_PER_SESSION / MESSAGE) }, (_, n) => ({
    messageId: `c${session}:${n}`,
    saidBy: n % 2 === 0 ? "user" : "agent",
    saidAt: session * 1_000 + n,
    text: session === 7 && n === 7 ? `${page()}\n${RARE}\n` : page(),
  }))

const index = (file: string) =>
  Effect.gen(function* () {
    const store = yield* SearchStore.Service
    const start = performance.now()
    let slowest = 0

    for (let session = 0; session < SESSIONS; session++) {
      const said = conversation(session)
      const at = performance.now()

      yield* store.replace(`ses_${session}`, 0, said)
      slowest = Math.max(slowest, performance.now() - at)
    }

    const total = performance.now() - start
    const size = (yield* Effect.promise(() => fs.stat(file))).size

    console.log(
      `index sessions=${SESSIONS} text_mb=${(SESSIONS * TEXT_PER_SESSION) / MB} write_s=${(total / 1_000).toFixed(1)} slowest_session_ms=${slowest.toFixed(0)} file_mb=${Math.round(size / MB)} rss_mb=${rss()}`,
    )

    const common = words[0]!

    const queries = {
      "in one session": RARE,
      "in every session": common,
      "a common phrase": page().slice(100, 130),
      "two characters": common.slice(0, 2),
      "two characters never said": "磁盘",
      "never said": "zqxj never said this",
      "never said, of common parts": `${words[1]} ${words[2]} ${words[3]} ${words[4]} ${words[5]}`,
    }

    for (const [name, query] of Object.entries(queries)) {
      const took: Array<number> = []
      let found = 0

      for (let run = 0; run < RUNS; run++) {
        const at = performance.now()

        found = (yield* store.newest(query, SHOWN)).length
        took.push(performance.now() - at)
      }

      console.log(
        `query "${name}" found=${found} first_ms=${took[0]!.toFixed(0)} slowest_ms=${Math.max(...took).toFixed(0)} fastest_ms=${Math.min(...took).toFixed(0)}`,
      )
    }
  }).pipe(
    Effect.provide(
      SearchStore.layer.pipe(
        Layer.provide(
          Layer.succeed(
            PlatformNode.SearchSqlLayer,
            SqliteClient.layer({ filename: file, disableWAL: true, ...SQL_NAMES }),
          ),
        ),
      ),
    ),
    Effect.scoped,
  )

const claudeFile = (megabytes: number) => {
  const lines: Array<string> = []
  let parent: string | null = null

  for (let size = 0, n = 0; size < megabytes * MB; n++) {
    const uuid = `u${n}`
    const said = page()
    const output = Array.from({ length: Math.round(1 / TEXT_PART) }, page).join("\n")
    const base = { uuid, parentUuid: parent, timestamp: new Date(n * 1_000).toISOString() }

    const content =
      n % 2 === 0
        ? [
            { type: "text", text: said },
            { type: "tool_use", id: `t${n}`, name: "Bash", input: { command: `run ${n}` } },
          ]
        : [{ type: "tool_result", tool_use_id: `t${n - 1}`, content: output }]

    const line = JSON.stringify({ ...base, type: n % 2 === 0 ? "assistant" : "user", message: { content } })

    lines.push(line)
    size += line.length
    parent = uuid
  }

  return `${lines.join("\n")}\n`
}

const read = async (root: string, megabytes: number) => {
  const source = { userHome: root, directory: "/work", harnessSessionId: `c${megabytes}` }
  const file = claudeTranscriptPath(source)

  await fs.mkdir(path.dirname(file), { recursive: true })
  await Bun.write(file, claudeFile(megabytes))
  Bun.gc(true)

  const before = rss()

  const { result, ms, stall, memory } = await watched(() =>
    Effect.runPromise(
      Effect.flatMap(FileSystem.FileSystem, (files) =>
        fileTranscript(files, claudeTranscriptPath, claudeTranscript)(source, 0),
      ).pipe(Effect.provide(services)),
    ),
  )

  console.log(
    `read file_mb=${megabytes} messages=${result.length} ms=${ms.toFixed(0)} mb_per_s=${((megabytes * 1_000) / ms).toFixed(0)} longest_stall_ms=${stall.toFixed(0)} rss_mb=${before}->${memory}`,
  )
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), "vibest-bench-search-"))

try {
  for (const megabytes of FILES) await read(root, megabytes)
  await Effect.runPromise(index(path.join(root, "search.db")))
} finally {
  await fs.rm(root, { recursive: true, force: true })
}
