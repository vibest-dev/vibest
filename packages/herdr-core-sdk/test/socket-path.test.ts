import { assert, describe, it } from "@effect/vitest"
import { ConfigProvider, Effect, Layer, Path } from "effect"

import { defaultSocketPath, SocketHost, type SocketHostInput } from "../src/index.js"

const resolve = (env: Record<string, string>, host: SocketHostInput = {}) =>
  defaultSocketPath().pipe(
    Effect.provide(
      Layer.mergeAll(Path.layer, ConfigProvider.layer(ConfigProvider.fromEnv({ env })), SocketHost.testLayer(host)),
    ),
  )

describe("defaultSocketPath", () => {
  it.effect("uses XDG_RUNTIME_DIR when set without probing /run/user", () =>
    Effect.gen(function* () {
      const probed: Array<string> = []

      const host: SocketHostInput = {
        uid: 1000,
        isDirectory: (dir) => {
          probed.push(dir)

          return true
        },
      }

      assert.strictEqual(
        yield* resolve({ HOME: "/home/me", XDG_RUNTIME_DIR: "/run/me" }, host),
        "/run/me/herdr-core/default.sock",
      )
      assert.strictEqual(
        yield* resolve({ HOME: "/home/me", XDG_RUNTIME_DIR: "/run/me", HC_SESSION: "vt" }, host),
        "/run/me/herdr-core/vt.sock",
      )
      assert.strictEqual(
        yield* resolve({ HOME: "/home/me", XDG_RUNTIME_DIR: "/run/me", HC_SOCKET: "/tmp/hc.sock" }, host),
        "/tmp/hc.sock",
      )
      assert.deepStrictEqual(probed, [])
    }),
  )

  it.effect("uses /run/user/<uid> when XDG_RUNTIME_DIR is unset or empty and that directory exists", () =>
    Effect.gen(function* () {
      const host: SocketHostInput = { uid: 1000, isDirectory: (dir) => dir === "/run/user/1000" }

      assert.strictEqual(yield* resolve({ HOME: "/home/me" }, host), "/run/user/1000/herdr-core/default.sock")
      assert.strictEqual(
        yield* resolve({ HOME: "/home/me", XDG_RUNTIME_DIR: "", HC_SESSION: "vt" }, host),
        "/run/user/1000/herdr-core/vt.sock",
      )
      assert.strictEqual(
        yield* resolve({ HOME: "/home/me", XDG_STATE_HOME: "/state" }, host),
        "/run/user/1000/herdr-core/default.sock",
      )
    }),
  )

  it.effect("falls back to the state folder when XDG_RUNTIME_DIR is unset and /run/user/<uid> is missing", () =>
    Effect.gen(function* () {
      const probed: Array<string> = []

      const missing: SocketHostInput = {
        uid: 1000,
        isDirectory: (dir) => {
          probed.push(dir)

          return false
        },
      }

      assert.strictEqual(
        yield* resolve({ HOME: "/home/me" }, missing),
        "/home/me/.local/state/herdr-core/default/default.sock",
      )
      assert.strictEqual(
        yield* resolve({ HOME: "/home/me", XDG_STATE_HOME: "/state", HC_SESSION: "vt" }, missing),
        "/state/herdr-core/vt/vt.sock",
      )
      assert.strictEqual(
        yield* resolve(
          { HOME: "/home/me", HC_SOCKET: "", HC_SESSION: "", XDG_RUNTIME_DIR: "", XDG_STATE_HOME: "" },
          missing,
        ),
        "/home/me/.local/state/herdr-core/default/default.sock",
      )
      assert.deepStrictEqual(probed, ["/run/user/1000", "/run/user/1000", "/run/user/1000"])
      assert.strictEqual(
        yield* resolve({ HOME: "/home/me" }, { uid: undefined, isDirectory: () => true }),
        "/home/me/.local/state/herdr-core/default/default.sock",
      )
    }),
  )
})
