// A picture of about 1 MB, as a photo is: noise with a white band, on stdout.
import crypto from "node:crypto"
import zlib from "node:zlib"

const [wide, high] = [640, 640]
const name = process.argv[2]
const tint = name && crypto.createHash("sha256").update(name).digest().subarray(0, 3)
const rows = Array.from({ length: high }, (_, y) => {
  const row = tint ? Buffer.concat([Buffer.alloc(1), ...Array(wide).fill(tint)]) : crypto.randomBytes(1 + wide * 3)
  row[0] = 0

  return y >= 280 && y < 360 ? row.fill(255, 1) : row
})
const chunk = (type, data) => {
  const [size, sum, body] = [Buffer.alloc(4), Buffer.alloc(4), Buffer.concat([Buffer.from(type), data])]
  size.writeUInt32BE(data.length)
  sum.writeUInt32BE(zlib.crc32(body))

  return Buffer.concat([size, body, sum])
}
const head = Buffer.alloc(13)
head.writeUInt32BE(wide, 0)
head.writeUInt32BE(high, 4)
head.set([8, 2, 0, 0, 0], 8)
process.stdout.write(
  Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", head),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]),
)
