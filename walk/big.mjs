// A long history in the format of Claude Code 2.1.358, put before the lines Claude Code itself wrote, and a large picture
// in the newest messages. The sizes of the kinds of lines are those of a real conversation of 2.18 GB.
import crypto from "node:crypto"
import fs from "node:fs"
import { picture } from "./picture.mjs"

const WORDS = 'the agent reads a file and then writes what it found in "quotes" with\nlines, paths/like/this.ts and numbers 12345 '.repeat(40_000)
let cursor = 0
const text = (size) => {
  if (cursor + size > WORDS.length) cursor = 0
  cursor += size + 7
  return WORDS.slice(cursor - size - 7, cursor - 7)
}
const image = (width, height) => ({ type: "image", source: { type: "base64", media_type: "image/png", data: picture(width, height).toString("base64") } })

export const grow = (file, megabytes) => {
  const real = fs.readFileSync(file, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
  const seed = real.find((l) => l.type === "user" && l.uuid)
  const { cwd, sessionId, version, gitBranch } = seed
  const total = megabytes * 1024 * 1024
  const out = fs.openSync(file + ".new", "w")
  let bytes = 0, lines = 0, turns = 0, pictures = 0, buffer = [], held = 0, parent = null
  let time = Date.parse(seed.timestamp) - 40 * 86400_000
  const flush = () => { fs.writeSync(out, buffer.join("")); buffer = []; held = 0 }
  const write = (value) => {
    const line = JSON.stringify(value) + "\n", size = Buffer.byteLength(line)
    buffer.push(line); held += size; bytes += size; lines++
    if (held > 8 << 20) flush()
  }
  const go = (extra) => {
    const uuid = crypto.randomUUID()
    time += 700
    write({ parentUuid: parent, isSidechain: false, userType: "external", cwd, sessionId, version, gitBranch, ...extra, uuid, timestamp: new Date(time).toISOString() })
    parent = uuid
    return uuid
  }
  const usage = { model: "claude", type: "message", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 2 } }
  const old = image(900, 700)
  const turn = (rounds) => {
    turns++
    const first = go({ type: "user", message: { role: "user", content: "Old question " + turns + ": " + text(200) } })
    write({ type: "file-history-snapshot", messageId: first, snapshot: { messageId: first, trackedFileBackups: {}, timestamp: new Date(time).toISOString() }, isSnapshotUpdate: false })
    for (let round = 0; round < rounds; round++) {
      const id = "msg_" + turns + "_" + round, tool = "toolu_" + turns + "_" + round
      go({ type: "assistant", message: { id, role: "assistant", ...usage, stop_reason: null, content: [{ type: "text", text: text(300) }] } })
      const look = turns % 12 === 0 && round === 2
      go({ type: "assistant", message: { id, role: "assistant", ...usage, stop_reason: "tool_use", content: [{ type: "tool_use", id: tool, name: look ? "Read" : "Bash", input: look ? { file_path: cwd + "/garden.png" } : { command: text(2800), description: "Step " + round } }] } })
      if (look) pictures++
      const output = text(5400)
      go({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: tool, content: look ? [old] : output, is_error: false }] }, toolUseResult: look ? { type: "image", file: { base64: old.source.data, type: "image/png", originalSize: 1 } } : { stdout: output, stderr: "", interrupted: false, isImage: false } })
      go({ type: "attachment", attachment: { type: "todo_reminder", content: [{ type: "text", text: text(7300) }] } })
      write({ type: "file-history-snapshot", messageId: parent, snapshot: { messageId: parent, trackedFileBackups: { "src/a.ts": { backupFileName: text(Math.round(44_000 * (bytes / total) ** 3)), version: 1 } } }, isSnapshotUpdate: true })
    }
    go({ type: "assistant", message: { id: "msg_" + turns + "_end", role: "assistant", ...usage, stop_reason: "end_turn", content: [{ type: "text", text: "Old answer " + turns + ": " + text(800) }] } })
    time += 5000
  }
  while (bytes < total) turn(10 + (turns * 7) % 41)
  const joined = parent
  for (const line of real) write(line.uuid && line.parentUuid === null ? { ...line, parentUuid: joined } : line)
  const last = real.findLast((l) => l.uuid && (l.type === "user" || l.type === "assistant"))
  parent = last.uuid
  time = Date.parse(last.timestamp)
  // The newest messages: a picture the person put in, 5 MB, and the answer.
  const large = image(1500, 900)
  go({ type: "user", message: { role: "user", content: [{ type: "text", text: "This is a photo of my garden." }, large] } })
  go({ type: "assistant", message: { id: "msg_photo", role: "assistant", ...usage, stop_reason: "end_turn", content: [{ type: "text", text: "Your garden is full of colours." }] } })
  flush()
  fs.closeSync(out)
  fs.renameSync(file + ".new", file)
  return { bytes, lines, turns, pictures, newestPicture: large.source.data.length, linesOfTheProgramItself: real.length, largestOfThose: Math.max(...real.map((l) => JSON.stringify(l).length)) }
}
