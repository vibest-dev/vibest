// Scripted OpenAI-compatible model for Round 39 phone + terminal walk (Lines 18, 19, 24).
import fs from "node:fs"
import http from "node:http"

const LOG = process.env.MODEL_LOG ?? "/tmp/model.log"
const PORT = Number(process.env.MODEL_PORT ?? 8931)

const textOf = (m) => {
  if (!m) return ""
  if (typeof m.content === "string") return m.content
  if (Array.isArray(m.content)) {
    return m.content.map((p) => (typeof p === "string" ? p : p?.text ?? "")).join("\n")
  }
  return ""
}

const known = (tools = []) =>
  tools.map((t) => {
    const f = t.function ?? t
    const schema = f.parameters ?? f.input_schema ?? {}
    return { name: f.name, fields: schema.properties ?? {}, required: schema.required ?? [] }
  })

const field = (tool, pattern) => Object.keys(tool.fields).find((name) => pattern.test(name))
const command = (tool) => field(tool, /^command(_?line)?$/i)

const filled = (tool, given, words = "Run a command") =>
  Object.fromEntries(
    [...new Set([...Object.keys(given), ...tool.required, ...Object.keys(tool.fields).filter((name) => /^(description|toolSummary)$/.test(name))])].map((name) => {
      const type = String(tool.fields[name]?.type).toLowerCase()
      return [name, given[name] ?? (type === "boolean" ? false : type === "number" || type === "integer" ? 60000 : type === "array" ? [] : words)]
    }),
  )

const callOf = (step, tools) => {
  const able = known(tools)
  if (step.write !== undefined) {
    const tool = able.find((t) => /^(write|write_file|create_file)$/i.test(t.name))
    if (tool) {
      const pathField = field(tool, /^path|file_?path$/i) ?? "path"
      const contentField = field(tool, /^content|text$/i) ?? "content"
      return { name: tool.name, input: filled(tool, { [pathField]: step.write.path, [contentField]: step.write.content }, step.words) }
    }
  }
  if (step.shell !== undefined) {
    const tool = able.find((t) => command(t) && /^(bash|shell|run_)/i.test(t.name)) ?? able.find(command)
    return tool && { name: tool.name, input: filled(tool, { [command(tool)]: step.shell }, step.words) }
  }
  return undefined
}

const PACK_MD = `# January Reading-Club Pack

Prepared for the Thursday evening reading club at 42 Elm Street.

## Meeting schedule

| Date | Book | Copies needed |
| --- | --- | ---: |
| 8 Jan | Winter Harbor | 12 |
| 15 Jan | Salt & Ink | 10 |
| 22 Jan | North Light | 9 |

## Stock check

<table>
  <thead>
    <tr><th>Title</th><th>In stock</th><th>Reorder</th></tr>
  </thead>
  <tbody>
    <tr><td>Winter Harbor</td><td>14</td><td>No</td></tr>
    <tr><td>Salt &amp; Ink</td><td>3</td><td>Yes (order 7)</td></tr>
    <tr><td>North Light</td><td>11</td><td>No</td></tr>
  </tbody>
</table>

<details>
  <summary>January tea and print budget</summary>
  <p><strong>Total budget:</strong> £48 across four evenings.<br/>Includes 40 printed flyers and loose-leaf tea.</p>
</details>

![Storefront banner](banner.png)

Event handout: [Open flyer](flyer.html)
`

const FLYER_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>January Reading Club</title></head>
<body><h1>January Reading Club</h1><p>Thursdays at 18:30 · 42 Elm Street Bookshop</p></body></html>
`

const decide = (messages) => {
  const last = messages.at(-1)
  const lastUser = [...messages].reverse().find((m) => m.role === "user")
  const u = textOf(lastUser)
  const toolCount = messages.filter((m) => m.role === "tool").length

  if (last?.role === "tool") {
    const t = textOf(last)
    if (/Prepare the January reading-club pack/i.test(u)) {
      if (toolCount === 1) {
        return { write: { path: "docs/flyer.html", content: FLYER_HTML }, words: "Write docs/flyer.html" }
      }
      if (toolCount === 2) {
        return {
          shell: 'vibest run --harness pi --title "Stock Clerk" -- "Count remaining Salt & Ink copies and report back." | tee /tmp/shop-clerk.json && grep -oE "ses_[0-9A-Za-z]{26}" /tmp/shop-clerk.json | head -n1 > /tmp/shop-clerk && echo clerk_started',
          words: "Start Stock Clerk helper",
        }
      }
      if (/clerk_started/.test(t)) {
        return {
          say: "Updated `docs/january-pack.md` and `docs/flyer.html` for the January reading club, and asked Stock Clerk to confirm remaining Salt & Ink stock.",
        }
      }
      return { say: "January pack is ready." }
    }
    if (/Count remaining Salt & Ink/i.test(u)) {
      return { say: "3 copies of Salt & Ink remain on the front shelf; reorder 7 copies." }
    }
    if (/Commit, push and open a pull request/i.test(u)) {
      return { say: "Committed the January pack files (`docs/`) to `january-pack` and pushed to `origin`, leaving `notes.txt` unstaged." }
    }
    if (/Update local shop checklist/i.test(u)) {
      return { say: "Updated `checklist.txt` with the Thursday tea setup reminder." }
    }
    if (/Check portrait card|Check wide banner|<attachment>/i.test(u)) {
      return { say: "Checked the attached print artwork — typography and dates match docs/january-pack.md." }
    }
    return { say: "ok" }
  }

  if (/Prepare the January reading-club pack/i.test(u)) {
    return { write: { path: "docs/january-pack.md", content: PACK_MD }, words: "Write docs/january-pack.md" }
  }
  if (/Count remaining Salt & Ink/i.test(u)) {
    return { shell: "echo 'Salt & Ink shelf count: 3' > /tmp/stock-count.txt && cat /tmp/stock-count.txt", words: "Check stock count" }
  }
  if (/Commit, push and open a pull request/i.test(u)) {
    return {
      shell: 'git add docs/ && git commit -m "Add January reading-club pack" && git push -u origin january-pack && git log -1 --stat',
      words: "Commit and push January pack",
    }
  }
  if (/Update local shop checklist/i.test(u)) {
    return {
      write: { path: "checklist.txt", content: "# Thursday checklist\n- Unlock elm street door\n- Brew loose-leaf tea at 18:10\n" },
      words: "Update checklist.txt",
    }
  }
  if (/Check portrait card|Check wide banner|<attachment>/i.test(u)) {
    const m = u.match(/<attachment>([^<]+)<\/attachment>/)
    if (m) {
      return { shell: `ls -lh "${m[1]}"`, words: "Inspect attached picture" }
    }
    return { say: "Checked the attached print artwork." }
  }
  if (/Pack ready check|Monday stock check|Stock helper check/i.test(u)) {
    return { say: "Stock check verified: Salt & Ink reorder still needed (3 in stock)." }
  }
  return { say: "ok" }
}

const usage = { prompt_tokens: 120, completion_tokens: 24, total_tokens: 144 }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

http
  .createServer(async (request, response) => {
    let raw = ""
    for await (const part of request) raw += part
    if (request.method !== "POST") {
      response.writeHead(200, { "content-type": "application/json" })
      response.end(JSON.stringify({ object: "list", data: [{ id: "local", object: "model" }] }))
      return
    }
    const body = JSON.parse(raw || "{}")
    const { tools = [], messages = [] } = body
    const side = !known(tools).some(command)
    const step = side ? { say: "Bookshop Lead" } : decide(messages)
    const call = side ? undefined : callOf(step, tools)
    const said = call === undefined && step.say === undefined ? { say: "ok" } : step

    fs.appendFileSync(
      LOG,
      JSON.stringify({
        at: new Date().toISOString(),
        last: messages.at(-1)?.role,
        text: textOf(messages.at(-1)).slice(-200),
        step: said.shell ? { words: said.words } : said,
      }) + "\n",
    )
    await sleep(60)

    const id = `call_${messages.length}`
    const calls = call && [{ index: 0, id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.input) } }]
    const base = { id: "x", created: 1, model: body.model ?? "local" }
    const finish = call ? "tool_calls" : "stop"

    if (!body.stream) {
      response.writeHead(200, { "content-type": "application/json" })
      response.end(
        JSON.stringify({
          ...base,
          object: "chat.completion",
          choices: [{ index: 0, message: { role: "assistant", content: said.say ?? "", ...(calls && { tool_calls: calls }) }, finish_reason: finish }],
          usage,
        }),
      )
      return
    }
    response.writeHead(200, { "content-type": "text/event-stream" })
    const line = (delta, reason = null) =>
      response.write(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: reason }] })}\n\n`)
    line({ role: "assistant", content: "" })
    if (said.say) line({ content: said.say })
    if (calls) line({ tool_calls: calls })
    line({}, finish)
    response.end("data: [DONE]\n\n")
  })
  .listen(PORT, "127.0.0.1", () => console.log(`model on 127.0.0.1:${PORT}`))
