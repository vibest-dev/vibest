// Scripted local model for Round 57 newcomer walk (Elena's greenhouse).
import fs from "node:fs"
import http from "node:http"

const LOG = process.env.MODEL_LOG ?? "/tmp/model.log"
const PORT = Number(process.env.MODEL_PORT ?? 8931)
const PROJECT = process.env.PROJECT ?? ""

const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"

const SCHEDULE_FIRST = `# Elena's Greenhouse

## Opening Hours

- Monday–Friday: 09:00–18:00
- Saturday: 09:00–19:00
- Sunday: 10:00–16:00

## Weekend Events

- Saturday seed swap: 14:00–15:00 by the potting bench.
`

const SCHEDULE_SOIL = `# Elena's Greenhouse

## Opening Hours

- Monday–Friday: 09:00–18:00
- Saturday: 09:00–19:00
- Sunday: 10:00–16:00

## Weekend Events

- Saturday seed swap: 14:00–15:00 by the potting bench (free potting soil included).
`

const SCHEDULE_RAIN = `# Elena's Greenhouse

## Opening Hours

- Monday–Friday: 09:00–18:00
- Saturday: 09:00–19:00
- Sunday: 10:00–16:00

## Weekend Events

- Saturday seed swap: 14:00–15:00 by the potting bench (free potting soil included, rain or shine).
`

const SCHEDULE_PHONE = `# Elena's Greenhouse

## Opening Hours

- Monday–Friday: 09:00–18:00
- Saturday: 09:00–19:00
- Sunday: 10:00–16:00

## Weekend Events

- Saturday seed swap: 14:00–15:00 by the potting bench.
- Sunday potting workshop: 10:00–12:00 in the glasshouse.
`

const blocks = (m) => (typeof m?.content === "string" ? [{ type: "text", text: m.content }] : (m?.content ?? []))
const text = (m) => blocks(m).map((b) => b.text ?? "").join("\n")
const own = (m) =>
  text(m)
    .replace(/<(system-reminder|ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_MESSAGE)>[\s\S]*?<\/\1>/g, "")
    .trim()
const isResult = (b) => b.type === "tool_result"

const findParent = (all) => {
  const joined = all.map(text).join("\n")
  const m =
    joined.match(/vibest send (ses_[A-Za-z0-9]+)/) ??
    joined.match(/Started by:\s*(ses_[A-Za-z0-9]+)/) ??
    joined.match(/<session-id>(ses_[A-Za-z0-9]+)<\/session-id>/)
  return m ? m[1] : null
}

const buildStep = (all) => {
  const full = all.map(text).join("\n")
  let lastUserIdx = -1
  for (let i = all.length - 1; i >= 0; i--) {
    if (all[i].role === "user" && !blocks(all[i]).some(isResult) && own(all[i]) !== "") {
      lastUserIdx = i
      break
    }
  }
  if (lastUserIdx < 0) return { say: "Done." }
  const lastText = own(all[lastUserIdx])
  const later = all.slice(lastUserIdx + 1)
  const done = later.reduce((n, m) => n + (m.role === "tool" ? 1 : blocks(m).filter(isResult).length), 0)

  // Helper 1: layout reader
  if (/organis|layout|how this project is structured/i.test(lastText) && /Started by:/i.test(full) && !/two agents/i.test(lastText)) {
    const parent = findParent(all)
    const steps = [
      { shell: "ls -la && ls -la docs", words: "List repository files" },
      ...(parent
        ? [{
            shell: `vibest send ${parent} -- ${quote("Layout report: root has README.md, schedule.md, plants.md, and docs/care-guide.md.")}`,
            words: "Report layout to coordinator",
          }]
        : []),
      { say: "Reported the repository layout (README.md, schedule.md, plants.md, docs/care-guide.md)." },
    ]
    return steps[Math.min(done, steps.length - 1)]
  }

  // Helper 2: getting started reader
  if (/get started|care-guide|opening checklist/i.test(lastText) && /Started by:/i.test(full) && !/two agents/i.test(lastText)) {
    const parent = findParent(all)
    const steps = [
      { shell: "cat README.md && cat docs/care-guide.md", words: "Read README and care guide" },
      ...(parent
        ? [{
            shell: `vibest send ${parent} -- ${quote("Getting started report: check schedule.md for hours and follow docs/care-guide.md for morning watering and misting.")}`,
            words: "Report getting started guide to coordinator",
          }]
        : []),
      { say: "Reported how to get started from README.md and docs/care-guide.md." },
    ]
    return steps[Math.min(done, steps.length - 1)]
  }

  // Coordinator receiving helper reports
  if (/Layout report:|Getting started report:/i.test(lastText)) {
    const hasLayout = /Layout report:/i.test(full)
    const hasStart = /Getting started report:/i.test(full)
    if (hasLayout && hasStart) {
      return {
        say:
          "Summary from both agents:\n\n" +
          "- **Layout (`Nursery layout`):** `README.md`, `schedule.md`, `plants.md`, and `docs/care-guide.md`.\n" +
          "- **Getting started (`Getting started`):** review `schedule.md` for greenhouse hours and follow `docs/care-guide.md` for morning watering and misting.",
      }
    }
    return { say: "Received the first report; waiting for the second agent to finish." }
  }

  // Coordinator: exact README two-agent starter prompt
  if (/two agents that only read this project/i.test(lastText)) {
    const steps = [
      {
        shell:
          `vibest run --title 'Nursery layout' -- 'Inspect how this project is organised (read-only) and send your short layout report back.' && ` +
          `vibest run --title 'Getting started' -- 'Inspect how to get started with this project from README.md and docs/care-guide.md (read-only) and send your short report back.'`,
        words: "Start two read-only agents",
      },
      { say: "Started Nursery layout and Getting started in separate worktrees; I will summarize once both report back." },
    ]
    return steps[Math.min(done, steps.length - 1)]
  }

  // Phone follow-up: Sunday potting workshop
  if (/potting workshop|10:00-12:00|10:00–12:00/i.test(lastText)) {
    const steps = [
      { write: ["schedule.md", SCHEDULE_PHONE], words: "Add Sunday potting workshop to schedule.md" },
      { say: "Added Sunday potting workshop (10:00–12:00 in the glasshouse) to `schedule.md`." },
    ]
    return steps[Math.min(done, steps.length - 1)]
  }

  // Desktop inline comment: rain or shine
  if (/rain or shine/i.test(lastText)) {
    const steps = [
      { write: ["schedule.md", SCHEDULE_RAIN], words: "Add rain-or-shine note to schedule.md" },
      { say: "Added the rain-or-shine note to the Saturday seed swap in `schedule.md`." },
    ]
    return steps[Math.min(done, steps.length - 1)]
  }

  // Desktop chat follow-up: free potting soil
  if (/potting soil/i.test(lastText)) {
    const steps = [
      { write: ["schedule.md", SCHEDULE_SOIL], words: "Mention free potting soil in schedule.md" },
      { say: "Updated `schedule.md` to note that free potting soil is included at the Saturday seed swap." },
    ]
    return steps[Math.min(done, steps.length - 1)]
  }

  // First real edit: Saturday 09:00-19:00 + seed swap
  if (/seed swap|19:00/i.test(lastText)) {
    const steps = [
      { write: ["schedule.md", SCHEDULE_FIRST], words: "Update Saturday hours and add seed swap in schedule.md" },
      { shell: "git diff -- schedule.md", words: "Check schedule.md diff" },
      { say: "Updated Saturday hours in `schedule.md` to 09:00–19:00 and added the Saturday seed swap (14:00–15:00) under Weekend Events." },
    ]
    return steps[Math.min(done, steps.length - 1)]
  }

  // Clean-home Check README.md
  if (/Check README\.md/i.test(lastText)) {
    const steps = [
      { shell: "cat README.md", words: "Read README.md" },
      { say: "Checked `README.md`: it describes the nursery notes repository." },
    ]
    return steps[Math.min(done, steps.length - 1)]
  }

  return { say: `Understood: "${lastText.split("\n").at(-1).slice(0, 80)}"` }
}

const known = (tools) =>
  tools.map((t) => {
    const f = t.function ?? t
    const schema = f.parameters ?? f.input_schema ?? f.parametersJsonSchema ?? {}
    return { name: f.name, fields: schema.properties ?? {}, required: schema.required ?? [] }
  })

const field = (tool, pattern) => Object.keys(tool.fields).find((name) => pattern.test(name))
const command = (tool) => field(tool, /^command(_?line)?$/i)

const filled = (tool, given, words = "Run a command") =>
  Object.fromEntries(
    [...new Set([...Object.keys(given), ...tool.required, ...Object.keys(tool.fields).filter((name) => /^(description|toolSummary)$/.test(name))])].map((name) => {
      const type = String(tool.fields[name]?.type).toLowerCase()
      if (/^cwd$/i.test(name)) return [name, given[name] ?? PROJECT]
      return [name, given[name] ?? (type === "boolean" ? false : type === "number" || type === "integer" ? 60000 : type === "array" ? [] : words)]
    }),
  )

const callOf = (step, tools) => {
  const able = known(tools)
  if (step.shell !== undefined) {
    const tool = able.find((t) => command(t) && /^(bash|shell|run_)/i.test(t.name)) ?? able.find(command)
    return tool && { name: tool.name, input: filled(tool, { [command(tool)]: step.shell }, step.words) }
  }
  if (step.write !== undefined) {
    const tool = able.find((t) => /^(write|write_file|write_to_file|create_file)$/i.test(t.name) && field(t, /content/i))
    if (tool === undefined) return callOf({ shell: `printf %s ${quote(step.write[1])} > ${step.write[0]}`, words: step.words }, tools)
    const absolute = PROJECT ? `${PROJECT}/${step.write[0]}` : step.write[0]
    return { name: tool.name, input: filled(tool, { [field(tool, /path|file/i)]: absolute, [field(tool, /content/i)]: step.write[1] }, step.words) }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const words = (say) => say.match(/\S+\s*/g) ?? []
const usage = { input: 11200, output: 140 }

http
  .createServer(async (request, response) => {
    let raw = ""
    for await (const part of request) raw += part
    if (request.method !== "POST") {
      response.writeHead(200, { "content-type": "application/json" })
      response.end(JSON.stringify({ object: "list", data: [{ id: "local", object: "model" }, { id: "local-large", object: "model" }] }))
      return
    }
    const body = JSON.parse(raw || "{}")
    const { tools = [], messages = [] } = body
    const side = !known(tools).some(command)
    const step = side ? { say: "Greenhouse schedule" } : buildStep(messages)
    const call = side ? undefined : callOf(step, tools)
    const said = call === undefined && step.say === undefined ? { say: "Done." } : step
    fs.appendFileSync(
      LOG,
      JSON.stringify({ at: new Date().toISOString(), model: body.model, last: messages.at(-1)?.role, text: text(messages.at(-1)).slice(-200), step: said, call }) + "\n",
    )
    await sleep(220)

    const id = `call_${messages.length}`
    const calls = call && [{ index: 0, id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.input) } }]
    const base = { id: "x", created: 1, model: body.model ?? "local" }
    const used = { prompt_tokens: usage.input, completion_tokens: usage.output, total_tokens: usage.input + usage.output }
    const finish = call ? "tool_calls" : "stop"

    if (!body.stream) {
      response.writeHead(200, { "content-type": "application/json" })
      response.end(JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: said.say ?? "", ...(calls && { tool_calls: calls }) }, finish_reason: finish }], usage: used }))
      return
    }
    response.writeHead(200, { "content-type": "text/event-stream" })
    const line = (delta, reason = null, more = {}) =>
      response.write(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: reason }], ...more })}\n\n`)
    line({ role: "assistant", content: "" })
    for (const part of words(said.say ?? "")) {
      if (response.destroyed) return
      line({ content: part })
      await sleep(12)
    }
    if (calls) line({ tool_calls: calls })
    line({}, finish, { usage: used })
    response.end("data: [DONE]\n\n")
  })
  .listen(PORT, "127.0.0.1", () => console.log(`model on 127.0.0.1:${PORT}`))
