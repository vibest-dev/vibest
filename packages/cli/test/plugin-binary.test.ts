import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { assert, it } from "@effect/vitest"
import { connect, probe, protocolHeaders } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import { withoutRuntimePlugins } from "@vibest/core/fakes/directory"
import type { PluginInfo } from "@vibest/core/plugin"
import { workspaceCli } from "@vibest/harness-build/cli"
import { note } from "@vibest/vitest/reap"
import { Effect } from "effect"

import { services } from "../src/vibestd/platform.bun.ts"

const { daemon: vibestd } = workspaceCli()

const plugins = {
  "shared.ts": `import { Plugin, SessionRefused } from "@vibest/plugin"
export default Plugin.define({
  id: "shared",
  setup: async (ctx) => {
    if (new SessionRefused({ reason: "r" })._tag !== "SessionRefused") throw new Error("@vibest/plugin is not usable")
    await ctx.session.hook("start.before", () => {})
  },
})
`,
  "bundled/index.ts": `import * as P from "@vibest/plugin"
export default P.Plugin.define({ id: "bundled", setup: async (ctx) => { if ("ownCopy" in P) throw new Error("own copy"); await ctx.session.hook("start.before", () => {}) } })
`,
  "bundled/node_modules/@vibest/plugin/package.json": `{ "name": "@vibest/plugin", "version": "0.0.0", "type": "module", "main": "index.js" }`,
  "bundled/node_modules/@vibest/plugin/index.js": "export const ownCopy = true\n",
  "effect-form.ts": `import { Effect } from "effect"\nexport default { id: "effect-form", effect: () => Effect.void }\n`,
  "broken.ts": "export default 42\n",
}

const withVibestd = async (home: string, f: (list: () => Promise<ReadonlyArray<PluginInfo>>) => Promise<void>) => {
  const socket = path.join(home, "vibest.sock")
  const log = path.join(home, "vibestd.log")

  const rpc = <A>(effect: Effect.Effect<A, unknown, Effect.Services<ReturnType<typeof probe>>>) =>
    Effect.runPromise(effect.pipe(Effect.provide(services)))

  await fs.writeFile(path.join(home, "vibest.json"), JSON.stringify(withoutRuntimePlugins), { flag: "wx" })

  const server = Bun.spawn([vibestd], {
    cwd: home,
    env: {
      HOME: home,
      VIBEST_HOME: home,
      TMPDIR: home,
      PATH: "/usr/bin:/bin",
      VIBEST_REAP_FILE: process.env.VIBEST_REAP_FILE,
      BUN_OPTIONS: process.env.BUN_OPTIONS,
    },
    stdout: "ignore",
    stderr: Bun.file(log),
  })

  note(server.pid, vibestd)

  try {
    for (const deadline = Date.now() + 30_000; !(await rpc(probe(socket))); await Bun.sleep(100)) {
      if (server.exitCode !== null || Date.now() > deadline)
        assert.fail(`vibestd did not come up:\n${await fs.readFile(log, "utf8").catch(() => "")}`)
    }

    await f(() =>
      rpc(
        connect(socket).pipe(
          Effect.flatMap((client) => withHeaders(client["server.plugin"]["plugin.list"]({}), protocolHeaders())),
          Effect.map((listed) => listed.data.filter((p) => !p.source.startsWith("builtin:"))),
          Effect.scoped,
        ),
      ),
    )
  } finally {
    if (server.exitCode === null) server.kill()

    for (const deadline = Date.now() + 2_000; server.exitCode === null && Date.now() < deadline;) await Bun.sleep(50)

    if (server.exitCode === null) server.kill("SIGKILL")
    await server.exited
  }
}

it(
  "P11: the compiled binary gives a plugin its own @vibest/plugin, even one with its own copy, and its own effect, and loads the { id, effect } and { id, setup } forms",
  { timeout: 60_000 },
  async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), "vibest-p11-"))

    for (const [file, content] of Object.entries(plugins)) {
      await fs.mkdir(path.dirname(path.join(home, "plugins", file)), { recursive: true })
      await fs.writeFile(path.join(home, "plugins", file), content)
    }

    try {
      await withVibestd(home, async (list) => {
        const listed = await listUntil(list, (rows) => {
          const status = Object.fromEntries(rows.map((p) => [path.basename(p.pluginId), p.status]))

          return (
            status["shared"] === "active" &&
            status["bundled"] === "active" &&
            status["effect-form"] === "active" &&
            status["broken.ts"] === "failed"
          )
        })

        const status = Object.fromEntries(listed.map((p) => [path.basename(p.pluginId), [p.status, p.error]]))
        assert.deepStrictEqual(status["shared"], ["active", undefined])
        assert.deepStrictEqual(status["bundled"], ["active", undefined])
        assert.strictEqual(status["broken.ts"]?.[0], "failed")
        assert.deepStrictEqual(status["effect-form"], ["active", undefined])
        assert.include(status["broken.ts"]?.[1], "Plugin.define({ id, effect })")
      })
    } finally {
      await fs.rm(home, { recursive: true, force: true })
    }
  },
)

const fsEventsDeliveryUnderLoadMs = 60_000

const listUntil = async (
  list: () => Promise<ReadonlyArray<PluginInfo>>,
  done: (listed: ReadonlyArray<PluginInfo>) => boolean,
) => {
  let listed: ReadonlyArray<PluginInfo> = []

  for (const deadline = Date.now() + fsEventsDeliveryUnderLoadMs; Date.now() < deadline; await Bun.sleep(100)) {
    listed = await list()

    if (done(listed)) return listed
  }

  return assert.fail(`gave up; last listing: ${JSON.stringify(listed)}`)
}

it(
  "a plugin's lazy import, imported again once another plugin loads, is the same module evaluated once",
  { timeout: 180_000 },
  async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), "vibest-lazy-"))
    const log = path.join(home, "lazy.log")
    await fs.mkdir(path.join(home, "plugins", "lazy"), { recursive: true })
    await fs.writeFile(
      path.join(home, "plugins", "lazy", "lazy.ts"),
      `import fs from "node:fs"\nfs.appendFileSync(process.env.VIBEST_HOME + "/lazy.log", "evaluated\\n")\n`,
    )
    await fs.writeFile(
      path.join(home, "plugins", "lazy", "index.ts"),
      `import { Plugin } from "@vibest/plugin"
import fs from "node:fs"
const home = process.env.VIBEST_HOME!
const lazy = () => import("./lazy.ts")
export default Plugin.define({
  id: "lazy",
  setup: async () => {
    const first = await lazy()
    const timer = setInterval(() => {
      if (!fs.existsSync(home + "/trigger")) return
      clearInterval(timer)
      void lazy().then((again) => fs.appendFileSync(home + "/lazy.log", (again === first ? "same" : "different") + "\\n"))
    }, 50)
    return () => clearInterval(timer)
  },
})
`,
    )

    try {
      await withVibestd(home, async (list) => {
        await listUntil(list, (l) => l[0]?.status === "active")
        await fs.writeFile(
          path.join(home, "plugins", "zz-other.ts"),
          `import { Plugin } from "@vibest/plugin"\nexport default Plugin.define({ id: "other", setup: () => {} })\n`,
        )
        await listUntil(list, (l) => l[1]?.status === "active")
        await fs.writeFile(path.join(home, "trigger"), "")
        const lines = async () => (await fs.readFile(log, "utf8")).trim().split("\n")

        for (const deadline = Date.now() + 15_000; (await lines()).length < 2 && Date.now() < deadline;)
          await Bun.sleep(100)
        assert.deepStrictEqual(await lines(), ["evaluated", "same"])
      })
    } finally {
      await fs.rm(home, { recursive: true, force: true })
    }
  },
)

it(
  "the compiled binary loads user plugins with third-party CJS and ESM node_modules packages, one found only through its package.json exports, that import @vibest/plugin and effect",
  { timeout: 60_000 },
  async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), "vibest-disk-plugins-"))

    const files = {
      "third-party/index.ts": `import { Plugin } from "@vibest/plugin"
import cjsHelper from "cjs-helper"

export default Plugin.define({
  id: "third-party",
  setup: async (ctx) => {
    const esmHelper = await import("esm-helper")
    if (cjsHelper.check() !== "cjs:SessionRefused:42") throw new Error("unexpected cjs result: " + cjsHelper.check())
    if (esmHelper.check() !== "esm:SessionRefused:42") throw new Error("unexpected esm result: " + esmHelper.check())
    await ctx.session.hook("start.before", () => {})
  },
})
`,
      "third-party/node_modules/cjs-helper/package.json": `{ "name": "cjs-helper", "version": "1.0.0", "main": "index.js" }`,
      "third-party/node_modules/cjs-helper/index.js": `const { SessionRefused } = require("@vibest/plugin")
const { Effect } = require("effect")
module.exports = {
  check: () => "cjs:" + new SessionRefused({ reason: "r" })._tag + ":" + Effect.runSync(Effect.succeed(42)),
}
`,
      "third-party/node_modules/esm-helper/package.json": `{ "name": "esm-helper", "version": "1.0.0", "type": "module", "exports": "./dist/helper.mjs" }`,
      "third-party/node_modules/esm-helper/dist/helper.mjs": `import { SessionRefused } from "@vibest/plugin"
import { Effect } from "effect"
export const check = () => "esm:" + new SessionRefused({ reason: "r" })._tag + ":" + Effect.runSync(Effect.succeed(42))
`,
    }

    for (const [file, content] of Object.entries(files)) {
      await fs.mkdir(path.dirname(path.join(home, "plugins", file)), { recursive: true })
      await fs.writeFile(path.join(home, "plugins", file), content)
    }

    try {
      await withVibestd(home, async (list) => {
        const listed = await listUntil(list, (rows) => rows.some((p) => p.pluginId === "third-party"))
        const thirdParty = listed.find((p) => p.pluginId === "third-party")
        assert.deepStrictEqual([thirdParty?.status, thirdParty?.error], ["active", undefined])
      })
    } finally {
      await fs.rm(home, { recursive: true, force: true })
    }
  },
)
