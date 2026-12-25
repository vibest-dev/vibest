import { creatorIn, reply, sseHeaders, text, toolCall, type Message } from "../e2e/src/fake-model.ts"

let calls = 0
const bash = (command: string) => toolCall(`call${++calls}`, "bash", { command })

const helper = (file: string) => `vibest run --title 'Write ${file}' -- 'Write only the file ${file}. FILE=${file}'`

const answer = (messages: Array<Message>) => {
  const system = text(messages.find((m) => m.role === "system" || m.role === "developer"))
  const at = messages.findLastIndex((m) => m.role === "user")
  const user = text(messages[at])
  const results = messages.slice(at + 1).filter((m) => m.role === "tool")
  const creator = creatorIn(system)

  if (results.length === 0) {
    console.log(`== ${creator === undefined ? "main" : "helper"} asked: ${user.slice(0, 600)}`)
    console.log(system.split("\n").filter((l) => /^- Directory|^Directory|not a git repository|No git/.test(l)).join("\n"))
  } else console.log(`== ${creator === undefined ? "main" : "helper"} ran: ${text(results.at(-1)).slice(0, 600)}`)

  if (creator !== undefined) {
    const file = /FILE=([a-z]+\.md)/.exec(user)?.[1]

    if (file === undefined || results.length > 1) return reply("Done.")

    return results.length === 0
      ? bash(`command -v vibest; pwd; printf '# written by a helper\\n' > ${file}`)
      : bash(`vibest send ${creator} -- 'Wrote the file. Files changed: ${file}'`)
  }

  if (user.includes("按日期先后"))
    return results.length === 0
      ? bash("printf '| Date | What |\\n| --- | --- |\\n| 2 April | Cover |\\n| 9 April | Proofs |\\n| 30 April | Books |\\n' > dates.md; printf 'Still open: two wrong pages.\\n' >> summary.md")
      : reply("Sorted dates.md and added a line to summary.md.")

  if (!user.includes("sources.md") || user.includes("<vibest-agent-message>")) return reply("Noted.")

  return results.length === 0
    ? bash(helper("summary.md"))
    : results.length === 1
      ? bash(helper("dates.md"))
      : reply("Two helpers are at work.")
}

Bun.serve({
  port: 8787,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  fetch: async (req) => {
    const { messages = [] } = (await req.json()) as { messages?: Array<Message> }

    return new Response(answer(messages), { headers: sseHeaders })
  },
})
