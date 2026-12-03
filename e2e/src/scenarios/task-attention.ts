import path from "node:path"

import type { Check } from "../check.ts"
import { creatorIn, entryRun, type Message, piDir, reply, sseHeaders, text, toolCall } from "../fake-model.ts"
import { binary, expect, Skip, until } from "../world.ts"
import { dropHerdrSession, project as newRepository } from "./inbox.ts"

type Task = { id: string; number: number; status: string; sessions: Array<string>; artifacts: Array<string> }

type Item = { id: string; sessionId: string | null; taskId: string | null; summary: string; resolvedAt: number | null }

const ANSWER = "choose-a-please"

const firstExecution = [
  `${binary} task update 1 --status in_progress`,
  `${binary} task update 1 --status blocked`,
  `${binary} attention open 'pick a or b' --task 1`,
  `${binary} attention open 'pick a or b for the login form' --task 1`,
  `${binary} attention reply att_ -- self-answer`,
]

const answeredExecution = [`${binary} task update 1 --status done`, `${binary} attention open 'one more question'`]

const workerModel = () => {
  const outputs: Array<string> = []
  const prompts: Array<string> = []
  let calls = 0

  const answer = (messages: ReadonlyArray<Message>) => {
    const system = text(messages.find((m) => m.role === "system" || m.role === "developer"))

    if (creatorIn(system) === undefined) return entryRun(messages) ?? reply("ok")
    const lastUser = messages.findLastIndex((m) => m.role === "user")
    const prompt = text(messages[lastUser])
    const done = messages.slice(lastUser + 1).filter((m) => m.role === "tool")
    const last = messages.at(-1)

    if (last?.role === "tool") outputs.push(text(last))
    else prompts.push(prompt)
    const steps = prompt.includes(ANSWER) ? answeredExecution : firstExecution
    const next = steps[done.length]

    return next === undefined ? reply("waiting") : toolCall(`call${++calls}`, "bash", { command: next })
  }

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      const { messages = [] } = (await req.json()) as { messages?: Array<Message> }

      return new Response(answer(messages), { headers: sseHeaders })
    },
  })

  return { outputs, prompts, url: `http://127.0.0.1:${server.port}/v1`, stop: () => server.stop(true) }
}

const checks: ReadonlyArray<Check> = [
  {
    id: "P10",
    covers: ["P11"],
    title:
      "tasks and the attention queue: a Pi subagent (fake model) moves T-1 to blocked and asks twice (one item), cannot reply itself; the user's reply reaches it and resolves the item, it marks T-1 done; a closed task and an archive resolve the others",
    run: async (w) => {
      for (const bin of ["pi", "herdr"]) if (!Bun.which(bin)) throw new Skip(`${bin} not on PATH`)
      const model = workerModel()
      const session = `${w.herdrSession}-tasks`

      try {
        const repo = await newRepository(w, "tasks")
        const cwd = { cwd: repo }
        const env = `PI_CODING_AGENT_DIR=${await piDir(w, "pi-tasks", model.url)}`
        await w.daemon()
        const info = await w.api<{ directory: string; notes: string }>("/api/project/info", cwd)
        expect(info.notes === path.join(info.directory, "notes.md"), `project info notes: ${info.notes}`)

        const t1 = await w.json<Task>(["task", "create", "Ship login"], cwd)
        const t2 = await w.json<Task>(["task", "create", "Write docs", "--status", "backlog"], cwd)
        expect(t1.number === 1 && t1.status === "todo", `T-1: ${JSON.stringify(t1)}`)
        expect(t2.number === 2 && t2.status === "backlog", `T-2: ${JSON.stringify(t2)}`)
        const planned = await w.json<Task>(["task", "update", "T-1", "--add-artifact", "artifacts/plan.md"], cwd)
        expect(planned.artifacts.includes("artifacts/plan.md"), `T-1 artifacts: ${planned.artifacts}`)
        const absolute = await w.vibest(["task", "update", "1", "--add-artifact", "/etc/hosts"], cwd)
        expect(absolute.code !== 0, `an absolute artifact path was accepted: ${absolute.stdout}`)

        await w.startEntry({
          harness: "pi",
          session,
          cwd: repo,
          env: { PI_CODING_AGENT_DIR: env.slice("PI_CODING_AGENT_DIR=".length) },
          timeoutMs: 60_000,
        })

        const { id: worker } = JSON.parse(
          await w.okViaEntry(["run", "pi", "--env", env, "--session", session, "--", "Work on T-1."], {
            cwd: repo,
            timeoutMs: 60_000,
          }),
        ) as { id: string }

        const linked = await w.json<Task>(["task", "update", "1", "--add-session", worker], cwd)
        expect(linked.sessions.includes(worker), `T-1 sessions: ${linked.sessions}`)

        const open = () => w.json<Array<Item>>(["attention", "ls"], cwd)
        const task = (n: string) => w.json<Task>(["task", "get", n], cwd)

        await until("the worker asked twice and tried to answer itself", () => model.outputs.length >= 5, 180_000)
        expect((await task("1")).status === "blocked", `T-1 is ${(await task("1")).status}`)
        const [asked, ...more] = await open()
        expect(
          asked !== undefined &&
            more.length === 0 &&
            asked.sessionId === worker &&
            asked.taskId === t1.id &&
            asked.summary === "pick a or b for the login form",
          `the queue after two asks: ${JSON.stringify(await open())}`,
        )
        expect(asked!.resolvedAt === null, "the worker's own reply resolved its item")

        const replied = await w.json<Item>(["attention", "reply", asked!.id, "--", ANSWER], cwd)
        expect(replied.resolvedAt !== null, `reply: ${JSON.stringify(replied)}`)
        const afterReply = await open()
        expect(!afterReply.some((i) => i.id === asked!.id), `open after the reply: ${JSON.stringify(afterReply)}`)
        const all = await w.json<Array<Item>>(["attention", "ls", "--all"], cwd)
        expect(
          all.some((i) => i.id === asked!.id && i.resolvedAt !== null),
          `--all: ${JSON.stringify(all)}`,
        )

        await until(
          "the worker got the answer and closed T-1",
          async () => (await task("1")).status === "done",
          180_000,
        )
        expect(
          model.prompts.some((p) => p.includes(ANSWER)),
          `the worker's prompts: ${model.prompts}`,
        )
        await until("the worker asked one more question", async () => (await open()).length === 1, 60_000)

        const docs = await w.json<Item>(["attention", "open", "review the docs", "--task", "2"], cwd)
        await w.ok(["task", "update", "2", "--status", "canceled"], cwd)
        const items = await w.json<Array<Item>>(["attention", "ls", "--all"], cwd)
        const closed = items.find((item) => item.id === docs.id)
        expect(
          closed !== undefined && closed.resolvedAt !== null,
          `a canceled task left its item open: ${JSON.stringify(closed)}`,
        )

        const [last] = await open()
        expect(last?.sessionId === worker && last.summary === "one more question", `open: ${JSON.stringify(last)}`)
        await w.ok(["archive", worker], cwd)
        expect((await open()).length === 0, `open after the archive: ${JSON.stringify(await open())}`)
      } finally {
        model.stop()
        await dropHerdrSession(w, session)
      }
    },
  },
]

export default checks
