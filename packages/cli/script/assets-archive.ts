import fs from "node:fs"
import zlib from "node:zlib"

import { type ArchiveEntry, MAGIC } from "../src/vibestd/assets.ts"

export const encodeArchive = (entries: ReadonlyArray<ArchiveEntry>): Uint8Array => {
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : Number(a.path > b.path)))
  const parts: Array<Buffer> = []
  const header = Buffer.alloc(8)
  MAGIC.copy(header, 0)
  header.writeUInt32BE(sorted.length, 4)
  parts.push(header)

  for (const entry of sorted) {
    const name = Buffer.from(entry.path, "utf8")
    const meta = Buffer.alloc(2 + name.length + 8)
    meta.writeUInt16BE(name.length, 0)
    name.copy(meta, 2)
    meta.writeUInt32BE(entry.mode & 0o111 ? 0o755 : 0o644, 2 + name.length)
    meta.writeUInt32BE(entry.data.byteLength, 2 + name.length + 4)
    parts.push(meta, Buffer.from(entry.data))
  }

  return zlib.gzipSync(Buffer.concat(parts), { level: 9 })
}

export const packFiles = (files: ReadonlyArray<{ readonly path: string; readonly file: string }>): Uint8Array =>
  encodeArchive(files.map(({ path, file }) => ({ path, mode: fs.statSync(file).mode, data: fs.readFileSync(file) })))
