import { assert, describe, it } from "@effect/vitest"
import { ByteSize, ConfigProvider, Effect, FileSystem, Layer, Option, Path } from "effect"

import { defaultSocketPath } from "../src/index.js"

const noop = FileSystem.makeNoop({})

const entry = (type: FileSystem.File.Type): FileSystem.File.Info => ({
  type,
  mtime: Option.none(),
  atime: Option.none(),
  birthtime: Option.none(),
  dev: 0n,
  ino: Option.none(),
  mode: 0o700,
  nlink: Option.none(),
  uid: Option.none(),
  gid: Option.none(),
  rdev: Option.none(),
  size: ByteSize.bytes(0),
  blksize: Option.none(),
  blocks: Option.none(),
})

const fsLayer = (entries: Readonly<Record<string, FileSystem.File.Type>>, probed?: Array<string>) =>
  FileSystem.layerNoop({
    stat: (target) => {
      probed?.push(target)
      const kind = entries[target]

      return kind === undefined ? noop.stat(target) : Effect.succeed(entry(kind))
    },
  })

const resolve = (
  env: Record<string, string>,
  uid: number | undefined,
  fs: Layer.Layer<FileSystem.FileSystem> = FileSystem.layerNoop({}),
) =>
  defaultSocketPath(uid).pipe(
    Effect.provide(Layer.mergeAll(Path.layer, fs, ConfigProvider.layer(ConfigProvider.fromEnv({ env })))),
  )

describe("defaultSocketPath", () => {
  it.effect("uses XDG_RUNTIME_DIR when set without probing /run/user", () =>
    Effect.gen(function* () {
      const probed: Array<string> = []
      const fs = fsLayer({ "/run/user/1000": "Directory" }, probed)

      assert.strictEqual(
        yield* resolve({ HOME: "/home/me", XDG_RUNTIME_DIR: "/run/me" }, 1000, fs),
        "/run/me/herdr-core/default.sock",
      )
      assert.strictEqual(
        yield* resolve({ HOME: "/home/me", XDG_RUNTIME_DIR: "/run/me", HC_SESSION: "vt" }, 1000, fs),
        "/run/me/herdr-core/vt.sock",
      )
      assert.strictEqual(
        yield* resolve({ HOME: "/home/me", XDG_RUNTIME_DIR: "/run/me", HC_SOCKET: "/tmp/hc.sock" }, 1000, fs),
        "/tmp/hc.sock",
      )
      assert.deepStrictEqual(probed, [])
    }),
  )

  it.effect("uses /run/user/<uid> when XDG_RUNTIME_DIR is unset or empty and that directory exists", () =>
    Effect.gen(function* () {
      const fs = fsLayer({ "/run/user/1000": "Directory" })

      assert.strictEqual(yield* resolve({ HOME: "/home/me" }, 1000, fs), "/run/user/1000/herdr-core/default.sock")
      assert.strictEqual(
        yield* resolve({ HOME: "/home/me", XDG_RUNTIME_DIR: "", HC_SESSION: "vt" }, 1000, fs),
        "/run/user/1000/herdr-core/vt.sock",
      )
      assert.strictEqual(
        yield* resolve({ HOME: "/home/me", XDG_STATE_HOME: "/state" }, 1000, fs),
        "/run/user/1000/herdr-core/default.sock",
      )
    }),
  )

  it.effect("falls back to the state folder when XDG_RUNTIME_DIR is unset and /run/user/<uid> is missing", () =>
    Effect.gen(function* () {
      const probed: Array<string> = []
      const missing = fsLayer({}, probed)

      assert.strictEqual(
        yield* resolve({ HOME: "/home/me" }, 1000, missing),
        "/home/me/.local/state/herdr-core/default/default.sock",
      )
      assert.strictEqual(
        yield* resolve({ HOME: "/home/me", XDG_STATE_HOME: "/state", HC_SESSION: "vt" }, 1000, missing),
        "/state/herdr-core/vt/vt.sock",
      )
      assert.strictEqual(
        yield* resolve(
          { HOME: "/home/me", HC_SOCKET: "", HC_SESSION: "", XDG_RUNTIME_DIR: "", XDG_STATE_HOME: "" },
          1000,
          missing,
        ),
        "/home/me/.local/state/herdr-core/default/default.sock",
      )
      assert.deepStrictEqual(probed, ["/run/user/1000", "/run/user/1000", "/run/user/1000"])
      assert.strictEqual(
        yield* resolve({ HOME: "/home/me" }, 1000, fsLayer({ "/run/user/1000": "File" })),
        "/home/me/.local/state/herdr-core/default/default.sock",
      )
      assert.strictEqual(
        yield* resolve({ HOME: "/home/me" }, undefined, fsLayer({ "/run/user/1000": "Directory" })),
        "/home/me/.local/state/herdr-core/default/default.sock",
      )
    }),
  )
})
