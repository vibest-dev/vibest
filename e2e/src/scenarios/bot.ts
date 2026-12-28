import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { claudeEnv, entryRunMessage, fakeAnthropic, nextEntryRun } from "../fake-model.ts"
import { expect, needs, row, until } from "../world.ts"

type Execution = { readonly executionId: number; readonly outcome: string | null }

const checks: ReadonlyArray<Check> = [
  {
    id: "BOT9",
    title:
      "a bot (Claude Code, fake model) runs a vibest command without asking; it asks before another command and before a line that joins one to a vibest command, and what the person refuses does not run",
    run: async (w) => {
      needs("claude")
      const model = fakeAnthropic(() => "ok")
      const folder = path.join(w.vibestHome, "bots", "juno")
      await fs.mkdir(folder, { recursive: true })
      await fs.writeFile(path.join(folder, "soul.md"), "You are dry and kind.\n")

      try {
        await w.freshServer({ env: await claudeEnv(w, "bot", model.url) })
        const bot = () => row<{ id: string }>(w, "SELECT id FROM session WHERE runtime = 'none'")
        await until("the session of the bot", () => bot() !== undefined, 30_000)
        const { id } = bot()!
        const about = (operation: string) => ["api", operation, "--session-id", id]

        const execution = async () =>
          (await w.json<{ session: { execution: Execution | null } }>(about("session.get"))).session.execution

        const asked = async () =>
          (await w.json<{ data: ReadonlyArray<{ id: string }> }>(about("experimental.session.permission.list"))).data

        const asksFor = async (command: string) => {
          const before = (await execution())?.executionId ?? 0

          const ended = async () => {
            const turn = await execution()

            return turn !== null && turn.executionId > before && turn.outcome !== null
          }

          await w.ok(["send", id, "--", entryRunMessage(nextEntryRun(), command)])
          await until(`"${command}" asks or ends`, async () => (await asked()).length > 0 || (await ended()), 90_000)
          const [request] = await asked()

          if (request === undefined) return false
          const data = JSON.stringify({ decision: "reject", message: "No" })
          await w.ok([...about("experimental.session.permission.reply"), "--request-id", request.id, "--data", data])
          await until(`the turn of "${command}" ends`, ended, 60_000)

          return true
        }

        expect(!(await asksFor("vibest ls > listed.json")), "a vibest command asked")
        expect(await asksFor("touch other"), "another command did not ask")
        expect(await asksFor("vibest ls && touch joined"), "a command joined to vibest did not ask")
        const files = await fs.readdir(folder)
        expect(files.includes("listed.json"), `the vibest command did not run: ${files.join()}`)
        expect(!files.includes("other") && !files.includes("joined"), `a refused command ran: ${files.join()}`)
      } finally {
        model.stop()
      }
    },
  },
]

export default { source: import.meta.filename, checks }
