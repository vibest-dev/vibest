import { describe, expect, it } from "vitest"

import { encodeArchive } from "../script/assets-archive.ts"
import { decodeArchive } from "../src/vibestd/assets.ts"

const archive = (exec: number, plain: number) =>
  encodeArchive([
    { path: "harnesses/a/run", mode: exec, data: new Uint8Array([1]) },
    { path: "skills/a/SKILL.md", mode: plain, data: new Uint8Array([2]) },
  ])

describe("assets archive", () => {
  it("stores 0755 or 0644 whatever the umask gave the files, so the bytes are the same in every checkout", () => {
    expect(Buffer.from(archive(0o775, 0o664))).toEqual(Buffer.from(archive(0o755, 0o644)))
    expect(decodeArchive(archive(0o700, 0o600)).map((e) => e.mode)).toEqual([0o755, 0o644])
  })
})
