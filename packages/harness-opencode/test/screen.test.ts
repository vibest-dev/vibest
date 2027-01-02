import { assert, describe, it } from "@effect/vitest"

import type { RewindOrder, Shown } from "../src/opencode.ts"
import { followRewinds, openFromHome, screenReport, sessionShown } from "../src/screen.ts"

type Route = { readonly type: string; readonly sessionID?: string }

const terminal = (start: Route) => {
  const told: Array<Shown> = []
  let route = start
  let down = false

  const ctx = {
    client: {
      rpc: () => ({
        shown: async (shown: Shown) => {
          if (down) throw new Error("rpc.unavailable")
          told.push(shown)

          return {}
        },
      }),
    },
    ui: {
      router: {
        current: () => route,
        navigate: (to: Route) => {
          route = to
        },
      },
      model: { current: () => ({ providerID: "zai", modelID: "glm-5.4", variant: "high" }) },
    },
  }

  return {
    ctx,
    told,
    route: () => route,
    go: (to: Route) => {
      route = to
    },
    fail: (now: boolean) => {
      down = now
    },
  }
}

const model = { providerID: "zai", id: "glm-5.4", variant: "high" }

describe("the conversation on OpenCode's screen", () => {
  it("is told once each time it changes, and again when the plugin's server part did not take it", async () => {
    const screen = terminal({ type: "home" })
    const report = screenReport(screen.ctx)
    screen.fail(true)
    await report()
    screen.fail(false)
    await report()
    await report()
    screen.go({ type: "session", sessionID: "ses_1" })
    await report()
    screen.go({ type: "plugin" })
    await report()

    assert.deepStrictEqual(screen.told, [{ model }, { session: "ses_1", model }])
  })

  it("is created with the model of the start screen when there is none", async () => {
    const created: Array<unknown> = []

    const ctx: Parameters<typeof sessionShown>[0] = {
      location: { directory: "/work" },
      session: {
        create: async (input) => {
          created.push(input)

          return { id: "ses_new" }
        },
      },
    }

    assert.strictEqual(await sessionShown(ctx, { session: "ses_1", model }), "ses_1")
    assert.strictEqual(await sessionShown(ctx, { model }), "ses_new")
    assert.deepStrictEqual(created, [{ location: { directory: "/work" }, model, metadata: { vibest: {} } }])
  })

  it("opens from the start screen only when vibest created it", () => {
    const screen = terminal({ type: "home" })
    const open = openFromHome(screen.ctx)
    open({ data: { sessionID: "ses_other" } })
    assert.strictEqual(screen.route().type, "home")
    open({ data: { sessionID: "ses_new", metadata: { vibest: {} } } })
    assert.deepStrictEqual(screen.route(), { type: "session", sessionID: "ses_new" })
    open({ data: { sessionID: "ses_later", metadata: { vibest: {} } } })
    assert.strictEqual(screen.route().sessionID, "ses_new")
  })
})

describe("changing an earlier message on OpenCode", () => {
  it("is refused while the person's own undo of files stands, and nothing is staged", async () => {
    const answers: Array<unknown> = []
    const staged: Array<unknown> = []
    let asked: ((event: { data: RewindOrder }) => Promise<void>) | undefined

    followRewinds({
      client: {
        rpc: () => ({
          shown: async () => ({}),
          rewound: async (answer) => (answers.push(answer), {}),
          events: { on: (_, handler) => ((asked = handler), () => {}) },
        }),
        session: {
          get: async () => ({ revert: { files: [{ file: "a.txt" }] } }),
          revert: { stage: async (input) => (staged.push(input), {}) },
        },
      },
    })
    await asked?.({ data: { sessionID: "ses_1", messageID: "msg_2", rewindId: "rwd_1" } })

    assert.deepStrictEqual(staged, [])
    assert.deepStrictEqual(answers, [{ rewindId: "rwd_1", failure: "The agent cannot go back to before this message" }])
  })
})
