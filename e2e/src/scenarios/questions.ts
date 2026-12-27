import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { entryRun, type Message, piDir, reply, sseHeaders, text, toolCall } from "../fake-model.ts"
import { askedOf } from "../requests.ts"
import { expect, needs, row, runId, until, type World } from "../world.ts"
import { isolatedCore } from "./hc.ts"
import { project } from "./inbox.ts"
import { terminalControls } from "./terminal.ts"

type Tool = { readonly function: { readonly name: string } }

const askingModel = (tool: RegExp, ...inputs: ReadonlyArray<Parameters<typeof toolCall>[2]>) => {
  const told: Array<{ readonly role: string; readonly text: string }> = []
  const offered: Array<string> = []

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      if (req.method !== "POST") return new Response(null, { status: 404 })

      const { messages = [], tools = [] } = (await req.json()) as { messages?: Array<Message>; tools?: Array<Tool> }
      const asking = tools.find((each) => tool.test(each.function.name))

      if (asking) offered.splice(0, 1, JSON.stringify(asking))

      const last = messages.at(-1)
      const asks = text(last).includes("ask-now")
      const answered = asking !== undefined && !asks

      if (answered) told.push({ role: last?.role ?? "", text: text(last) })

      const input = inputs[messages.filter(({ role }) => role === "tool").length] ?? {}

      const answer =
        asking && asks
          ? toolCall(`call-${messages.length}`, asking.function.name, input)
          : reply(answered ? "WENT-ON" : "ok")

      return new Response(entryRun(messages) ?? answer, { headers: sseHeaders })
    },
  })

  return { url: `http://127.0.0.1:${server.port}/v1`, told, offered, stop: () => server.stop(true) }
}

const wentOn =
  (w: World, id: string, model: ReturnType<typeof askingModel>, asked: ReturnType<typeof askedOf>) =>
  async (count: number, question: string, as: "tool" | "user") => {
    await until("the agent went on with the answer", () => model.told.length === count, 30_000)
    await until(
      "the execution ended",
      () =>
        row<{ reply: string | null }>(
          w,
          "SELECT reply FROM execution WHERE session_id = ? ORDER BY id DESC LIMIT 1",
          id,
        )?.reply === "WENT-ON",
      30_000,
    )
    await asked.none(question)

    const { role, text: words } = model.told.at(-1)!
    expect(role === as, `the answer came as a message of ${role}, not of ${as}: ${words}`)

    return words
  }

const grokAsks = (question: string) => ({
  questions: [
    {
      id: "choice",
      question,
      prompt: question,
      options: [
        { id: "red", label: "Red", description: "Warm" },
        { id: "blue", label: "Blue", description: "Cold" },
      ],
    },
  ],
})

const grokConfig = (url: string) => `[models]
default = "local"
[model.local]
model = "local"
name = "Local"
base_url = "${url}"
api_key = "none"
api_backend = "chat_completions"
`

const ASKING_EXTENSION = `import { Type } from "typebox"

export default (pi) =>
  pi.registerTool({
    name: "ask_person",
    label: "Ask",
    description: "Asks the person",
    parameters: Type.Object({}),
    execute: async (_id, _params, _signal, _onUpdate, ctx) => {
      const color = await ctx.ui.select("Which color?", ["Red", "Blue"])
      const sure = await ctx.ui.confirm("Delete it?", "The old file goes.")
      const name = await ctx.ui.input("Which name?")

      return { content: [{ type: "text", text: JSON.stringify({ color, sure, name }) }], details: {} }
    },
  })
`

const checks: ReadonlyArray<Check> = [
  {
    id: "S96-pi",
    covers: ["S96"],
    title:
      "a Pi extension (fake model) asks for a choice, a yes or no and an input: each is listed while its dialog is open and the session needs an answer; answers through the api close the dialogs and reach the extension, and so do answers in the terminal, which empty the list",
    run: async (w, evidence) => {
      needs("hc", "pi")
      const model = askingModel(/^ask_person$/)
      const agentDir = await piDir(w, "pi-questions", model.url)
      await fs.mkdir(path.join(agentDir, "extensions"), { recursive: true })
      await fs.writeFile(path.join(agentDir, "extensions/ask.ts"), ASKING_EXTENSION)
      const repo = await project(w, "questions")
      await w.stopServer()
      const core = await isolatedCore(w, w.config.pi, "questions")
      w.ownRuntimes.add("hc")
      const terminal = terminalControls(w, core, "")

      try {
        await w.entry({
          cwd: repo,
          runtime: "hc",
          extra: ["--runtime", "hc"],
          hc: { run: core.hc },
          name: "questions-entry",
        })

        const id = await runId(
          w,
          {
            harness: "pi",
            flags: ["--runtime", "hc", "--env", `PI_CODING_AGENT_DIR=${agentDir}`],
            prompt: "ask-now",
          },
          { cwd: repo, timeoutMs: 120_000 },
        )

        const at = { cwd: repo, env: {} }
        const asked = askedOf(w, id, at, () => terminal.screen(id))

        const told = wentOn(w, id, model, asked)

        try {
          await asked.shown("Which color?")
          await asked.answer(["Blue"])
          await asked.shown("The old file goes.")
          await asked.answer(["Yes"])
          await asked.shown("Which name?")
          await asked.answer(["Ada"])
          const outside = await told(1, "The old file goes.", "tool")
          expect(outside === '{"color":"Blue","sure":true,"name":"Ada"}', `answered through the api: ${outside}`)

          await w.ok(["send", id, "--", "ask-now"], at)
          await asked.shown("Which color?")
          await terminal.pressKeys(id, ["down", "enter"])
          await asked.shown("The old file goes.")
          await terminal.pressKeys(id, ["down", "enter"])
          await asked.shown("Which name?")
          await terminal.typeText(id, "Grace")
          await terminal.pressKeys(id, ["enter"])
          const inside = await told(2, "The old file goes.", "tool")
          expect(inside === '{"color":"Blue","sure":false,"name":"Grace"}', `answered in the terminal: ${inside}`)
        } finally {
          await asked.note("the end")
          await asked.write(evidence, "S96-pi")
        }
      } finally {
        await w.stopServer()
        await core.stop()
        model.stop()
      }
    },
  },
  {
    id: "S96-grok",
    covers: ["S96"],
    title:
      "Grok Build (fake model) asks its question tool: the question is listed with its choices while its dialog is open and the session needs an answer; an answer in the terminal empties the list and Grok goes on with it as the tool's result; an answer through the api closes the dialog, stops the turn and reaches Grok as the person's next message, the chosen label alone; the session needs no answer after either",
    run: async (w, evidence) => {
      needs("hc", "grok", "pi")
      const model = askingModel(/question/i, grokAsks("Which color?"), grokAsks("Which frame?"))
      const home = path.join(w.root, "grok-home")
      await fs.mkdir(home, { recursive: true })
      await fs.writeFile(path.join(home, "config.toml"), grokConfig(model.url))
      const repo = await project(w, "grok-questions")
      await w.stopServer()
      const core = await isolatedCore(w, w.config.pi, "grokask")
      w.ownRuntimes.add("hc")
      const terminal = terminalControls(w, core, "")

      try {
        await w.entry({
          cwd: repo,
          runtime: "hc",
          extra: ["--runtime", "hc"],
          hc: { run: core.hc },
          name: "grokask-entry",
        })

        const id = await runId(
          w,
          {
            harness: "grok",
            flags: ["--runtime", "hc", "--env", `GROK_HOME=${home}`, "--env", "GROK_DISABLE_AUTOUPDATER=1"],
            prompt: "ask-now",
          },
          { cwd: repo, timeoutMs: 120_000 },
        )

        const at = { cwd: repo, env: {} }
        const asked = askedOf(w, id, at, () => terminal.screen(id))
        const told = wentOn(w, id, model, asked)

        try {
          await asked.shown("Which color?")
          const [form] = await asked.open()
          expect(
            form?.fields[0]?.options?.map(({ label }) => label).join() === "Red,Blue",
            `the choices listed: ${JSON.stringify(form)}`,
          )
          await terminal.pressKeys(id, ["down", "enter"])
          const inside = await told(1, "Which color?", "tool")
          expect(/blue/i.test(inside), `answered in the terminal: ${inside}`)

          await w.ok(["send", id, "--", "ask-now"], at)
          await asked.shown("Which frame?")
          await asked.answer(["Red"])
          const outside = await told(2, "Which frame?", "user")
          expect(outside.replace(/<\/?user_query>/g, "").trim() === "Red", `answered through the api: ${outside}`)
        } finally {
          await asked.note(`the end: ${JSON.stringify({ told: model.told, offered: model.offered })}`)
          await asked.write(evidence, "S96-grok")
          const listed = await w.ok(["api", "experimental.session.message.list", "--session-id", id], at)
          await w.writeEvidence(path.join(evidence, "S96-grok-messages.json"), listed)
        }
      } finally {
        await w.stopServer()
        await core.stop()
        model.stop()
        await fs.cp(path.join(home, "agent-host", "sessions"), path.join(evidence, "S96-grok-sessions"), {
          recursive: true,
        })
      }
    },
  },
]

export default { source: import.meta.filename, checks }
