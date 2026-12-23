import { Database } from "bun:sqlite"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const MESSAGE = 1_500
const SESSIONS = 2_600
const PER_SESSION = 97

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

const MIXED = Array.from({ length: 200 }, () => "磁盘空间不足，无法写入文件。请先清理目录，再运行一次构建。".repeat(20))

const root = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-bench-scan-"))

const cold = () => {
  const cmd =
    process.platform === "darwin" ? ["sudo", "purge"] : ["sudo", "sh", "-c", "sync; echo 3 > /proc/sys/vm/drop_caches"]

  return Bun.spawnSync(cmd).exitCode === 0
}

const escaped = (query: string) => `%${query.replace(/[\\%_]/g, "\\$&")}%`

const WAYS = {
  instr: { where: "instr(lower(text), lower(?)) > 0", value: (q: string) => q },
  like: { where: "text LIKE ? ESCAPE '\\'", value: escaped },
}

const QUERIES = {
  rare: "error: ENOSPC while linking step 4711",
  absent: "zqxj never said this",
  common: page().slice(100, 130),
  "absent, common first letter": `${words[0]} ${words[1]} ${words[2]} ${words[3]} zq`,
  "absent two Chinese": "磁带",
  "said Chinese": "磁盘空间",
}

for (const pageSize of [4096, 32768]) {
  const file = path.join(root, `${pageSize}.db`)
  const db = new Database(file)
  db.run(`PRAGMA page_size = ${pageSize}`)
  db.run("PRAGMA journal_mode = WAL")
  db.run("PRAGMA synchronous = NORMAL")
  db.run(
    "CREATE TABLE said (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, message_id TEXT NOT NULL, said_by TEXT NOT NULL, said_at INTEGER NOT NULL, text TEXT NOT NULL)",
  )
  db.run("CREATE INDEX said_session ON said (session_id)")
  db.run("CREATE INDEX said_time ON said (said_at)")
  const insert = db.prepare(
    "INSERT INTO said (session_id, message_id, said_by, said_at, text) VALUES (?, ?, 'user', ?, ?)",
  )
  let size = 0
  const start = performance.now()

  for (let session = 0; session < SESSIONS; session++)
    db.transaction(() => {
      for (let n = 0; n < PER_SESSION; n++) {
        const said =
          n === 50 ? MIXED[session % MIXED.length]! : session === 7 && n === 7 ? `${page()}\n${QUERIES.rare}\n` : page()
        size += said.length
        insert.run(`ses_${session}`, `c${session}:${n}`, session * 1_000 + n, said)
      }
    })()

  db.run("PRAGMA wal_checkpoint(TRUNCATE)")
  console.log(
    `plain page_size=${pageSize} text_mb=${Math.round(size / 1e6)} file_mb=${Math.round(fs.statSync(file).size / 1e6)} write_s=${((performance.now() - start) / 1000).toFixed(1)}`,
  )

  for (const [way, { where, value }] of Object.entries(WAYS))
    for (const order of ["said_at DESC, id DESC", "id DESC"]) {
      const statement = db.prepare(`SELECT id, session_id FROM said WHERE ${where} ORDER BY ${order} LIMIT 200`)

      for (const [name, query] of Object.entries(QUERIES)) {
        const cleared = name === "absent" && cold()
        const took: Array<number> = []
        let found = 0

        for (let run = 0; run < 4; run++) {
          const at = performance.now()
          found = statement.all(value(query)).length
          took.push(Math.round(performance.now() - at))
        }

        console.log(
          `plain page_size=${pageSize} way=${way} order="${order}" query="${name}" found=${found} ms=${took.join(",")}${cleared ? " (first one cold)" : ""}`,
        )
      }
    }

  const batches = db.prepare("SELECT id, session_id AS s, text FROM said WHERE id < ? ORDER BY id DESC LIMIT 500")

  for (const [name, query] of Object.entries(QUERIES)) {
    const took: Array<number> = []
    const wanted = query.toLowerCase()

    for (let run = 0; run < 3; run++) {
      const at = performance.now()
      let found = 0

      for (let before = Number.MAX_SAFE_INTEGER; found < 200;) {
        const rows = batches.all(before) as Array<{ id: number; text: string }>

        if (rows.length === 0) break
        found += rows.filter((row) => row.text.toLowerCase().includes(wanted)).length
        before = rows.at(-1)!.id
      }

      took.push(Math.round(performance.now() - at))
    }

    console.log(`plain page_size=${pageSize} way=js query="${name}" ms=${took.join(",")}`)
  }

  db.close()
}

fs.rmSync(root, { recursive: true, force: true })
