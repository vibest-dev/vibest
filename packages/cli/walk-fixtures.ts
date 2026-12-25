import { Database } from "bun:sqlite"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { Effect } from "effect"

import { grokReader } from "../plugin-harnesses/src/grok-transcript.ts"
import { SqliteFile } from "../plugin-harnesses/src/sqlite-file.ts"
import { sqliteFiles } from "./src/vibestd/sqlite.bun.ts"

const OUT = "/tmp/out/fixtures"
fs.mkdirSync(OUT, { recursive: true })
const home = os.homedir()
const idOf = (h: string) => JSON.parse(fs.readFileSync(`/tmp/out/${h}/first.json`, "utf8")).page.messages[0].id.split(":")[0]
const save = (name: string, value: unknown) => fs.writeFileSync(path.join(OUT, name), JSON.stringify(value, null, 1) + "\n")
const each = async (name: string, run: () => unknown) => {
  try { await run(); console.log("fixture", name) } catch (error) { console.log("NO fixture", name, error) }
}

await each("pi", () => {
  const id = idOf("pi")
  const dir = path.join(home, ".pi/agent/sessions")
  const file = fs.readdirSync(dir, { recursive: true }).map(String).find((f) => f.endsWith("_" + id + ".jsonl"))!
  fs.copyFileSync(path.join(dir, file), path.join(OUT, "pi-session.jsonl"))
})
await each("agy", () => fs.copyFileSync(path.join(home, ".gemini/antigravity-cli/brain", idOf("agy"), ".system_generated/logs/transcript.jsonl"), path.join(OUT, "agy-session.jsonl")))
await each("opencode", () => {
  const session = "ses_" + idOf("opencode")
  const db = new Database(path.join(home, ".local/share/opencode/opencode.db"), { readonly: true })
  save("opencode-session.json", {
    session,
    session_message: db.query("SELECT id, session_id, type, seq, time_created, data FROM session_message WHERE session_id = ? ORDER BY seq").all(session),
    session_part: db.query("SELECT message_id, session_id, ordinal, type, data FROM session_part WHERE session_id = ? ORDER BY message_id, ordinal").all(session),
    blob: db.query("SELECT DISTINCT blob.hash, blob.data FROM blob JOIN blob_ref ON blob_ref.hash = blob.hash WHERE blob_ref.session_id = ?").all(session).map((row: any) => ({ hash: row.hash, data: Buffer.from(row.data).toString("base64") })),
    blob_ref: db.query("SELECT hash, session_id FROM blob_ref WHERE session_id = ?").all(session),
  })
})
await each("grok", async () => {
  const id = idOf("grok")
  const file = "/tmp/grok-copy.sqlite"
  const from = new Database(path.join(home, ".grok/agent-host/sessions", id, "session.sqlite"), { readonly: true })
  from.run(`VACUUM INTO '${file}'`)
  const sqlite = await Effect.runPromise(SqliteFile.Service.pipe(Effect.provide(sqliteFiles)))
  const read = () => Effect.runPromise(grokReader(sqlite).read(file, id, 0)).then((m) => JSON.stringify(m))
  const whole = await read()
  const db = new Database(file)
  db.run("PRAGMA journal_mode = DELETE")
  for (const row of db.query("SELECT key, value FROM cursorDiskKV").all() as Array<{ key: string; value: Uint8Array }>) {
    db.query("DELETE FROM cursorDiskKV WHERE key = ?").run(row.key)
    if ((await read().catch(() => "")) !== whole) db.query("INSERT INTO cursorDiskKV (key, value) VALUES (?, ?)").run(row.key, row.value)
  }
  save("grok-session.json", {
    session: id,
    ItemTable: db.query("SELECT key, CAST(value AS TEXT) AS value FROM ItemTable WHERE key = 'agentHost:sessionManifest'").all(),
    cursorDiskKV: db.query("SELECT key, CAST(value AS BLOB) AS value FROM cursorDiskKV ORDER BY key").all().map((row: any) => ({ key: row.key, value: Buffer.from(row.value).toString("base64") })),
  })
})
