import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import zlib from "node:zlib"

const MAGIC = Buffer.from("VBST")
const READY_MARKER = ".ready"

export interface ArchiveEntry {
  readonly path: string
  readonly mode: number
  readonly data: Uint8Array
}

export interface MaterializedAssets {
  readonly root: string
  readonly harnesses: string
  readonly skills: string
}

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

export const decodeArchive = (compressed: Uint8Array): ReadonlyArray<ArchiveEntry> => {
  const raw = zlib.gunzipSync(compressed)

  if (raw.byteLength < 8 || !raw.subarray(0, 4).equals(MAGIC))
    throw new Error("embedded vibest assets archive is corrupt")
  const count = raw.readUInt32BE(4)
  const entries: Array<ArchiveEntry> = []
  let offset = 8

  for (let i = 0; i < count; i++) {
    const nameLength = raw.readUInt16BE(offset)
    offset += 2
    const relPath = raw.subarray(offset, offset + nameLength).toString("utf8")
    offset += nameLength
    const mode = raw.readUInt32BE(offset)
    offset += 4
    const dataLength = raw.readUInt32BE(offset)
    offset += 4
    const data = new Uint8Array(raw.subarray(offset, offset + dataLength))
    offset += dataLength
    entries.push({ path: relPath, mode, data })
  }

  return entries
}

export const packFiles = (files: ReadonlyArray<{ readonly path: string; readonly file: string }>): Uint8Array =>
  encodeArchive(files.map(({ path, file }) => ({ path, mode: fs.statSync(file).mode, data: fs.readFileSync(file) })))

export const materializeAssets = (home: string, version: string, archive: Uint8Array): MaterializedAssets => {
  const hash = crypto.createHash("sha256").update(archive).digest("hex").slice(0, 16)
  const cacheRoot = path.join(home, "cache", "assets")
  const target = path.join(cacheRoot, `${version}-${hash}`)
  const ready = path.join(target, READY_MARKER)

  if (!fs.existsSync(ready)) {
    fs.mkdirSync(cacheRoot, { recursive: true })

    const tmp = path.join(
      cacheRoot,
      `.tmp-${version}-${hash}-${process.pid}-${Math.random().toString(36).slice(2, 10)}`,
    )

    try {
      fs.mkdirSync(tmp, { recursive: true })

      for (const entry of decodeArchive(archive)) {
        const dest = path.join(tmp, entry.path)
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        fs.writeFileSync(dest, entry.data)
        fs.chmodSync(dest, entry.mode)
      }

      fs.writeFileSync(path.join(tmp, READY_MARKER), `${version}-${hash}\n`)

      try {
        fs.renameSync(tmp, target)
      } catch (error) {
        fs.rmSync(tmp, { recursive: true, force: true })

        if (!fs.existsSync(ready)) throw error
      }
    } catch (error) {
      fs.rmSync(tmp, { recursive: true, force: true })
      throw error
    }
  }

  return {
    root: target,
    harnesses: path.join(target, "harnesses"),
    skills: path.join(target, "skills"),
  }
}
