import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import zlib from "node:zlib"
import { Database } from "bun:sqlite"

const HOME = process.env.HOME
const repo = path.join(HOME, "Projects/opencode/shop")
const sh = async (argv, ms = 90000, cwd = repo) => {
  const p = Bun.spawn(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return { out, err, code }
}
const say = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a)
const hash = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 12)

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data])
  const size = Buffer.alloc(4), sum = Buffer.alloc(4)
  size.writeUInt32BE(data.length)
  sum.writeUInt32BE(zlib.crc32(body))
  return Buffer.concat([size, body, sum])
}
const side = 490
const head = Buffer.alloc(13)
head.writeUInt32BE(side, 0); head.writeUInt32BE(side, 4); head[8] = 8; head[9] = 2
const rows = Buffer.concat(Array.from({ length: side }, () => Buffer.concat([Buffer.from([0]), crypto.randomBytes(side * 3)])))
fs.writeFileSync(path.join(repo, "photo.png"), Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]))
const known = new Map(["logo.png", "photo.png"].map((name) => { const bytes = fs.readFileSync(path.join(repo, name)); say(name, bytes.length, "bytes", hash(bytes)); return [hash(bytes), name] }))

const transcript = async (id, ...more) => {
  const r = await sh(["vibest", "api", "experimental.session.transcript", "--session-id", id, ...more, "--full"])
  if (r.code !== 0) return { error: (r.out + r.err).trim().slice(0, 300) }
  return JSON.parse(r.out)
}
const pictures = async (id, name) => {
  const page = await transcript(id, "--limit", "50")
  if (page.error) return say(name, "PAGE", page.error)
  const parts = page.messages.flatMap((m) => m.parts)
  say(name, "page:", page.messages.map((m) => m.role + " [" + m.parts.map((p) => p.type === "text" ? p.text.replace(/\s+/g, " ").slice(-40) : p.type === "file" ? "PICTURE " + p.filename + " " + p.providerMetadata.vibest.size : p.type + " " + (p.toolName ?? p.data?.kind ?? "") + " " + (p.state ?? "")).join(", ") + "]").join(" "))
  const files = parts.filter((p) => p.type === "file")
  if (files.length === 0) say(name, "NO PICTURE ON THE PAGE")
  for (const file of files) {
    const ref = file.providerMetadata.vibest.ref
    const answer = await transcript(id, "--part", ref)
    if (answer.error) { say(name, "PART", ref, answer.error); continue }
    const bytes = Buffer.from(answer.part.url.slice(answer.part.url.indexOf(",") + 1), "base64")
    say(name, "PART", ref, answer.part.mediaType, bytes.length, "bytes", hash(bytes), "=", known.get(hash(bytes)) ?? "NOT THE FILE")
  }
}
const row = async (id) => JSON.parse((await sh(["vibest", "ls", "--stopped", "--full"])).out).data.find((s) => s.sessionId === id)
const answered = async (id, before) => {
  for (let n = 0; n < 150; n++) { const e = (await row(id))?.execution; if (e && e.executionId > before && e.outcome !== null) { await Bun.sleep(1000); return e } await Bun.sleep(400) }
  say("NOT ANSWERED", JSON.stringify(await row(id)).slice(0, 400))
}
const config = path.join(HOME, ".config/opencode/opencode.json")
const plain = JSON.parse(fs.readFileSync(config, "utf8"))
const made = []

for (const [version, flag] of [["2.5.1", false], ["2.5.1", true], ["2.6.0", false], ["2.6.0", true], ["2.6.7", false], ["2.6.7", true]]) {
  const name = version + (flag ? " with media_blob" : "")
  const put = await sh(["npm", "install", "--no-audit", "--no-fund", "@opencode/cli@" + version], 180000, path.join(HOME, "tools"))
  fs.writeFileSync(config, JSON.stringify({ ...plain, ...(flag && { experimental: { media_blob: true } }) }))
  say("=====", name, "npm", put.code, "opencode", (await sh(["opencode", "--version"])).out.trim())
  const opened = await sh(["vibest", "--harness", "opencode", "--runtime", "hc", "--detach", "--", "Look at the logo."], 180000)
  const id = /ses_[0-9A-Za-z]{26}/.exec(opened.out + opened.err)?.[0]
  if (!id) { say(name, "NOT OPENED", (opened.out + opened.err).slice(0, 400)); continue }
  const first = await answered(id, 0)
  say(name, "first", first?.outcome, "reply", JSON.stringify((await sh(["vibest", "result", id, "--full"])).out.slice(0, 200)))
  await sh(["vibest", "send", id, "--", "Now see the photo."])
  const second = await answered(id, first?.executionId ?? 0)
  say(name, "second", second?.outcome, "reply", JSON.stringify((await sh(["vibest", "result", id, "--full"])).out.slice(0, 200)))
  await pictures(id, name)
  made.push([name, id])
  await sh(["vibest", "stop", id])
  await Bun.sleep(1500)
}
say("===== every conversation again, with the last version installed")
for (const [name, id] of made) await pictures(id, name)
const db = new Database(HOME + "/.local/share/opencode/opencode.db", { readonly: true })
for (const table of ["blob", "blob_v2"]) say(table, JSON.stringify(db.query("SELECT hash, bytes FROM " + table).all().map((r) => [r.hash.slice(0, 12), r.bytes])))
for (const r of db.query("SELECT session_id, json_extract(data, '$.state.content') AS content FROM session_part WHERE type = 'tool'").all()) say("stored", r.session_id, String(r.content).replace(/base64,[^"]{40,}/g, (m) => "base64,<" + m.length + ">").slice(0, 260))
say("folder", (() => { try { return fs.readdirSync(HOME + "/.local/share/opencode/blobs").map((n) => n.slice(0, 12) + " " + fs.statSync(HOME + "/.local/share/opencode/blobs/" + n).size).join(", ") } catch (e) { return String(e) } })())
say("END")
