import type { Check } from "../check.ts"
import { ask, piDir, reply, text } from "../fake-model.ts"
import { expect, row, runtimeOf, Skip, until, type World } from "../world.ts"
import { gooseModel } from "../world/shadow.ts"
import { hcKey } from "./cursor.ts"
import { recordingModel } from "./delivery.ts"
import { isolatedCore } from "./hc.ts"
import { project } from "./inbox.ts"
import { rexServer } from "./rex.ts"

type Listed = { harness: string; available: boolean; version?: string | null; minVersion?: string | null }

const CEILING = "the tool guard and reply collection are not available for goose"

const requireGoose = () => {
  if (!Bun.which("goose")) throw new Skip("goose not on PATH")
}

const taskModel = () =>
  recordingModel(async (messages) => {
    const task = /done-(\w+)/.exec(text(messages.findLast((m) => m.role === "user")))?.[1]
    await Bun.sleep(task === "slow" ? 60_000 : 1_000)

    return reply(task ? `answered-${task}` : "ok")
  })

const outcomes = (w: World, id: string, outcome: string) =>
  row<{ n: number }>(w, "SELECT count(*) AS n FROM execution WHERE session_id = ? AND outcome = ?", id, outcome)?.n ?? 0

type Pane = {
  readonly screen: (id: string) => Promise<string>
  readonly type: (id: string, text: string) => Promise<void>
}

const sessionFlow = async (
  w: World,
  input: {
    readonly repo: string
    readonly pane: Pane
    readonly model: ReturnType<typeof taskModel>
    readonly run: (args: ReadonlyArray<string>) => Promise<string>
    readonly env?: Record<string, string>
  },
) => {
  const { pane, model } = input
  const vibest = (args: ReadonlyArray<string>) => w.ok(args, { cwd: input.repo, ...(input.env && { env: input.env }) })
  await gooseModel(w.config.goose, model.url.replace(/\/v1$/, ""))

  const ran = JSON.parse(await input.run(["run", "goose", "--model", "m", "--", ask("one")])) as {
    id: string
    notes?: Array<string>
  }

  const { id } = ran
  expect(ran.notes?.some((n) => n.includes(CEILING)) === true, `vibest run printed: ${JSON.stringify(ran)}`)
  const completed = () => outcomes(w, id, "completed")

  const shown = (what: string, ok: () => boolean | Promise<boolean>) =>
    until(what, ok, 120_000).catch(async (e: Error) => {
      throw new Error(`${e.message}; its screen:\n${(await pane.screen(id)).slice(-2000)}`)
    })

  await shown("the first execution completed", () => completed() === 1)
  expect((await vibest(["peek", id])).includes("answered-one"), "peek after the first task")

  await vibest(["send", id, "--", ask("two")])
  await shown("the sent message's execution completed", () => completed() === 2)
  expect((await vibest(["peek", id])).includes("answered-two"), "peek after the send")

  await pane.type(id, "a draft the user left GOOSEDRAFT")
  await shown("the draft in the input box", async () => (await pane.screen(id)).includes("GOOSEDRAFT"))
  await vibest(["send", id, "--", ask("three")])
  await shown("the message sent over a draft completed", () => completed() === 3)
  const typed = text(model.requests.findLast((m) => text(m.at(-1)).includes("done-three"))?.at(-1))
  expect(typed !== "" && !typed.includes("GOOSEDRAFT"), `the message reached goose as: ${typed}`)

  await vibest(["send", id, "--", ask("slow")])
  await shown("goose asked the model for the slow task", () =>
    model.requests.some((m) => text(m.at(-1)).includes("done-slow")),
  )
  await vibest(["interrupt", id])
  await shown("the slow task interrupted", () => outcomes(w, id, "interrupted") === 1)

  await vibest(["stop", id])
  await vibest(["send", id, "--", ask("four")])
  await shown("the message after its pane closed completed", () => completed() === 4)
  const resumed = model.requests.findLast((m) => text(m.at(-1)).includes("done-four")) ?? []
  expect(
    resumed.some((m) => text(m).includes("answered-two")),
    `the resumed goose kept its conversation: ${JSON.stringify(resumed).slice(-1500)}`,
  )
}

const checks: ReadonlyArray<Check> = [
  {
    id: "H22",
    tier: "agent",
    covers: ["H15"],
    title: "goose: loaded by default and listed available with its installed version and minimum 1.56.0",
    run: async (w) => {
      requireGoose()
      const listed = await w.json<Array<Listed>>(["harness", "ls"], { timeoutMs: 120_000 })
      const found = listed.find((h) => h.harness === "goose")
      expect(
        found?.available === true && found.minVersion === "1.56.0" && /^1\.\d+\.\d+/.test(found.version ?? ""),
        `harness ls: ${JSON.stringify(found)}`,
      )
    },
  },
  {
    id: "H23",
    tier: "agent",
    covers: ["H18", "H2"],
    title:
      "goose on herdr-core: vibest run goose --model m (a model its ACP session lists) prints the ceiling note and completes on its OSC 7501 idle; a send while idle is typed and completes; a draft in its input box is cleared first; vibest interrupt interrupts; after vibest stop a send resumes the same conversation",
    run: async (w) => {
      requireGoose()

      if (!Bun.which("hc")) throw new Skip("hc not on PATH")
      const model = taskModel()
      w.ownRuntimes.add("hc")
      await w.stopServer()
      const core = await isolatedCore(w, w.config.pi, "goose-hc")
      const repo = await project(w, "goose-hc")
      const address = (id: string) => (runtimeOf(w, id).id ?? "").split("@")[0] ?? ""

      try {
        await w.entry({
          cwd: repo,
          runtime: "hc",
          extra: ["--runtime", "hc"],
          hc: { run: core.hc },
          name: "goose-hc-entry",
        })
        await sessionFlow(w, {
          repo,
          model,
          run: (args) =>
            w.okViaEntry([...args.slice(0, 2), "--runtime", "hc", ...args.slice(2)], { cwd: repo, timeoutMs: 120_000 }),
          pane: {
            screen: async (id) => (await core.hc("read", address(id))).stdout,
            type: async (id, typed) => {
              const r = await core.hc("keys", address(id), ...[...typed].map(hcKey))
              expect(r.code === 0, `hc keys: ${r.stderr}${r.stdout}`)
            },
          },
        })
      } finally {
        model.stop()
        await w.stopServer()
        await core.stop()
      }
    },
  },
  {
    id: "H24",
    tier: "agent",
    covers: ["H18"],
    title:
      "goose on Rex: vibest run goose prints the ceiling note and completes on its OSC 7501 idle; a send while idle is typed and completes; a draft in its input box is cleared first; vibest interrupt interrupts; after vibest stop a send resumes the same conversation",
    run: async (w) => {
      requireGoose()

      if (!Bun.which("pi")) throw new Skip("pi not on PATH")
      const model = taskModel()
      const rex = await rexServer(w, { PI_CODING_AGENT_DIR: await piDir(w, "pi-goose-rex", model.url) })

      try {
        await w.freshServer({ env: rex.env })
        const repo = await project(w, "goose-rex")
        await w.ok(["--runtime", "rex", "--detach", "--harness", "pi"], { cwd: repo, env: rex.env, timeoutMs: 120_000 })
        await until("the entry session", async () => (await w.entryOf(repo)) !== undefined, 120_000)
        const block = (id: string) => runtimeOf(w, id).id ?? ""

        await sessionFlow(w, {
          repo,
          model,
          env: rex.env,
          run: (args) => w.okViaEntry(args, { cwd: repo, asIs: true, timeoutMs: 120_000 }),
          pane: {
            screen: (id) => rex.screen(block(id)),
            type: async (id, typed) => {
              const [session, blockId] = block(id).split("/")
              const r = await rex.rex(["send", "-s", session!, "-b", blockId!], typed)
              expect(r.code === 0, `rex send: ${r.stderr}${r.stdout}`)
            },
          },
        })
      } finally {
        model.stop()
        await w.stopServer()
        await rex.stop()
      }
    },
  },
]

export default checks
