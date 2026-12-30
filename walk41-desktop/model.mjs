// Scripted local model for Round 41 newcomer desktop + README walk (Noah's bookshop).
import fs from "node:fs"
import http from "node:http"

const LOG = process.env.MODEL_LOG ?? "/tmp/model.log"
const PORT = Number(process.env.MODEL_PORT ?? 8931)
const PROJECT = process.env.PROJECT ?? ""

const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"

const HOURS_AFTER_FIRST = `# Noah's Bookshop

## Opening Hours

- Monday–Friday: 10:00–18:00
- Saturday: 10:00–19:00
- Sunday: 11:00–16:00

## Events

- Sunday story hour: 11:00–12:00 in the reading corner.
`

const HOURS_AFTER_TEA = `# Noah's Bookshop

## Opening Hours

- Monday–Friday: 10:00–18:00
- Saturday: 10:00–19:00
- Sunday: 11:00–16:00

## Events

- Sunday story hour: 11:00–12:00 in the reading corner (hot tea served).
`

const HOURS_AFTER_HERBAL = `# Noah's Bookshop

## Opening Hours

- Monday–Friday: 10:00–18:00
- Saturday: 10:00–19:00
- Sunday: 11:00–16:00

## Events

- Sunday story hour: 11:00–12:00 in the reading corner (black and herbal tea served).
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

const buildSteps = (all) => {
  const full = all.map(text).join("\n")
  const lastUserIdx = (() => {
    for (let i = all.length - 1; i >= 0; i--) {
      if (all[i].role === "user" && !blocks(all[i]).some(isResult) && own(all[i]) !== "") return i
    }
    return -1
  })()
  if (lastUserIdx < 0) return { say: "Done." }
  const lastText = own(all[lastUserIdx])
  const later = all.slice(lastUserIdx + 1)
  const done = later.reduce((n, m) => n + (m.role === "tool" ? 1 : blocks(m).filter(isResult).length), 0)

  // Helper 1: layout reader
  if (/Read this project and report how it is organised/i.test(lastText)) {
    const parent = findParent(all)
    const steps = [
      { shell: "ls -la && cat README.md", words: "List files and read README.md" },
      ...(parent
        ? [{ shell: `vibest send ${parent} -- 'Layout report: bookshop contains README.md, hours.md, inventory.md, and docs/opening-checklist.md.'`, words: "Report layout to coordinator" }]
        : []),
      { say: "Reported the bookshop layout to the coordinator." },
    ]
    return steps[Math.min(done, steps.length - 1)]
  }

  // Helper 2: getting-started reader
  if (/Read this project and report how to get started/i.test(lastText)) {
    const parent = findParent(all)
    const steps = [
      { shell: "cat docs/opening-checklist.md", words: "Read opening checklist" },
      ...(parent
        ? [{ shell: `vibest send ${parent} -- 'Getting started report: check hours.md for weekend shifts and follow docs/opening-checklist.md.'`, words: "Report getting started to coordinator" }]
        : []),
      { say: "Reported how to get started to the coordinator." },
    ]
    return steps[Math.min(done, steps.length - 1)]
  }

  // Coordinator receiving helper reports
  if (/Layout report:|Getting started report:/i.test(lastText)) {
    const hasLayout = /Layout report:/i.test(full)
    const hasStart = /Getting started report:/i.test(full)
    if (hasLayout && hasStart) {
      return {
        say: "Summary from both read-only agents: bookshop contains README.md, hours.md, inventory.md, and docs/opening-checklist.md. To get started, review hours.md for weekend shifts and follow docs/opening-checklist.md.",
      }
    }
    return { say: "Received the first agent's report; waiting for the second agent." }
  }

  // README exact starter prompt (starts two read-only agents)
  if (/start two agents that only read this project/i.test(lastText)) {
    const steps = [
      {
        shell: `vibest run --title "Repo layout" -- 'Read this project and report how it is organised.'`,
        words: "Start Repo layout agent",
      },
      {
        shell: `vibest run --title "Getting started" -- 'Read this project and report how to get started with it.'`,
        words: "Start Getting started agent",
      },
      {
        say: "Started two read-only agents (Repo layout and Getting started). Waiting for both to report back.",
      },
    ]
    return steps[Math.min(done, steps.length - 1)]
  }

  // Changes line comment follow-up
  if (/herbal tea/i.test(lastText)) {
    const steps = [
      { write: ["hours.md", HOURS_AFTER_HERBAL], words: "Mention black and herbal tea in hours.md" },
      { say: "Updated hours.md to note that both black and herbal tea are served during story hour." },
    ]
    return steps[Math.min(done, steps.length - 1)]
  }

  // Desktop chat follow-up
  if (/tea is served|hot tea/i.test(lastText)) {
    const steps = [
      { write: ["hours.md", HOURS_AFTER_TEA], words: "Add hot tea note to hours.md" },
      { say: "Added a note to hours.md that hot tea is served during Sunday story hour." },
    ]
    return steps[Math.min(done, steps.length - 1)]
  }

  // First real edit in bookshop
  if (/19:00|story hour|story-hour/i.test(lastText)) {
    const steps = [
      { write: ["hours.md", HOURS_AFTER_FIRST], words: "Update Saturday hours and add Sunday story hour in hours.md" },
      { shell: "git diff -- hours.md", words: "Check hours.md diff" },
      { say: "Updated Saturday hours in hours.md to 10:00–19:00 and added Sunday story hour (11:00–12:00) under Events." },
    ]
    return steps[Math.min(done, steps.length - 1)]
  }

  // Default simple response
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
    const step = side ? { say: "Weekend bookshop hours" } : buildSteps(messages)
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
      response.end(
        JSON.stringify({
          ...base,
          object: "chat.completion",
          choices: [{ index: 0, message: { role: "assistant", content: said.say ?? "", ...(calls && { tool_calls: calls }) }, finish_reason: finish }],
          usage: used,
        }),
      )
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
