// node picture.mjs <file> <width> <height>: a PNG of coloured noise, so that it stays large.
import crypto from "node:crypto"
import fs from "node:fs"
import zlib from "node:zlib"

export const picture = (width, height) => {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(zlib.crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2
  const rows = crypto.randomBytes(height * (width * 3 + 1))
  for (let y = 0; y < height; y++) rows[y * (width * 3 + 1)] = 0
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(rows, { level: 1 })), chunk("IEND", Buffer.alloc(0))])
}
if (process.argv[2] && import.meta.filename === process.argv[1]) fs.writeFileSync(process.argv[2], picture(Number(process.argv[3]), Number(process.argv[4])))
