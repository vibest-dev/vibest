import { assert, describe, it } from "@effect/vitest"
import { attachPlace, callerTarget, type CallerHit } from "@vibest/core/caller"

describe("where the root session runs", () => {
  const hc = { id: "hc", terminal: { address: "t4", socket: "/run/hc/default.sock" } } satisfies CallerHit
  const herdr = { id: "herdr", terminal: { session: "vibest", pane: "p1" } } satisfies CallerHit
  it("no detected runtime is refused, and --runtime launches one", () => {
    const refused = attachPlace({ runtime: undefined, hits: [] })
    assert.strictEqual(refused.type, "undetected")
    assert.match(refused.type === "undetected" ? refused.message : "", /pass --runtime/)
    assert.deepStrictEqual(attachPlace({ runtime: "herdr", hits: [] }), {
      type: "launch",
      runtime: "herdr",
    })
  })
  it("one detected runtime starts the root session in that terminal", () => {
    assert.deepStrictEqual(attachPlace({ runtime: undefined, hits: [hc] }), {
      type: "terminal",
      runtime: "hc",
      terminal: hc.terminal,
    })
    assert.deepStrictEqual(attachPlace({ runtime: undefined, hits: [herdr] }), {
      type: "terminal",
      runtime: "herdr",
      terminal: herdr.terminal,
    })
    assert.strictEqual(attachPlace({ runtime: undefined, hits: [{ ...herdr, terminal: undefined }] }).type, "refused")
  })
  it("two detected runtimes follow load order, and --runtime overrides", () => {
    assert.deepStrictEqual(attachPlace({ runtime: undefined, hits: [hc, herdr] }), {
      type: "terminal",
      runtime: "hc",
      terminal: hc.terminal,
    })
    assert.deepStrictEqual(attachPlace({ runtime: undefined, hits: [herdr, hc] }), {
      type: "terminal",
      runtime: "herdr",
      terminal: herdr.terminal,
    })
    assert.deepStrictEqual(attachPlace({ runtime: "herdr", hits: [herdr, hc] }), {
      type: "terminal",
      runtime: "herdr",
      terminal: herdr.terminal,
    })
    assert.deepStrictEqual(attachPlace({ runtime: "hc", hits: [herdr] }), {
      type: "launch",
      runtime: "hc",
    })
  })
  it("detach always chooses launch even inside a detected runtime terminal", () => {
    assert.deepStrictEqual(attachPlace({ runtime: undefined, hits: [hc], detach: true }), {
      type: "launch",
      runtime: "hc",
    })
    assert.deepStrictEqual(attachPlace({ runtime: "hc", hits: [hc], detach: true }), {
      type: "launch",
      runtime: "hc",
    })
    assert.deepStrictEqual(attachPlace({ runtime: undefined, hits: [{ ...hc, terminal: undefined }], detach: true }), {
      type: "launch",
      runtime: "hc",
    })
    assert.strictEqual(attachPlace({ runtime: undefined, hits: [], detach: true }).type, "undetected")
  })
})

describe("callerTarget", () => {
  it("callerTarget uses the socket path, a named session, or no target, and a plugin never sees keys it did not declare", () => {
    const seen: Array<Record<string, string | undefined>> = []

    const herdr = {
      id: "herdr",
      env: ["HERDR_SOCKET_PATH"],
      target: (env: Readonly<Record<string, string | undefined>>, named?: string) => {
        seen.push({ ...env })

        if (named !== undefined) return `session:${named}`

        return env.HERDR_SOCKET_PATH === undefined ? undefined : `socket:${env.HERDR_SOCKET_PATH}`
      },
    }

    const env = { HERDR_SOCKET_PATH: "/h.sock", HERDR_PANE_ID: "p1", OTHER: "x" }
    assert.deepStrictEqual(callerTarget([herdr], env, undefined), { target: "socket:/h.sock" })
    assert.deepStrictEqual(seen, [{ HERDR_SOCKET_PATH: "/h.sock" }])
    assert.deepStrictEqual(callerTarget([herdr], env, "herdr", "other"), { target: "session:other" })
    assert.deepStrictEqual(callerTarget([herdr], {}, "herdr"), {})
    assert.deepStrictEqual(callerTarget([{ id: "rex", env: ["REX_PANE"] }], env, undefined), {})
  })

  it("callerTarget asks only the chosen runtime, so --runtime hc --runtime-session never gets herdr's target", () => {
    const herdr = {
      id: "herdr",
      env: ["HERDR_SOCKET_PATH"],
      target: (_env: Readonly<Record<string, string | undefined>>, named?: string) => named ?? "herdr",
    }

    const hc = { id: "hc", env: ["HC_TERMINAL_ID"] }
    const env = { HERDR_SOCKET_PATH: "/h.sock" }

    assert.deepStrictEqual(callerTarget([herdr, hc], env, "hc"), {})
    assert.deepStrictEqual(callerTarget([herdr, hc], env, "hc", "foo"), {
      refused: "--runtime hc does not take --runtime-session",
    })
    assert.deepStrictEqual(callerTarget([herdr, hc], {}, undefined, "foo"), {
      refused: "--runtime-session names a runtime's session; pass --runtime (herdr, hc)",
    })
    assert.deepStrictEqual(callerTarget([herdr, hc], env, "herdr", "foo"), { target: "foo" })
  })
})
