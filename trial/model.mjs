// A model without an account, for walking through Vibest with the real programs: it does what the last message of the
// person says, in the words of ASKS. It speaks the protocol of Claude Code and the one of Pi, OpenCode and Grok Build.
import fs from "node:fs"
import http from "node:http"

const LOG = process.env.MODEL_LOG ?? "/tmp/model.log"
const PORT = Number(process.env.MODEL_PORT ?? 8931)

const SAMPLE = `The checkout asks for the stock of **one plant at a time**. Three things change:

1. Ask for all of them at once
2. Keep the session of the payment
3. Send the email after the answer

\`\`\`js
const stock = await stockOf(cart.map((plant) => plant.id))
\`\`\`

| Step | Before | After |
| --- | --- | --- |
| Stock | 3.0 s | 0.3 s |
| Payment | 1.2 s | 0.4 s |

> The tests in \`test/cart.test.js\` still pass. 结账现在快了十倍。

More in [the notes](https://example.com/notes).`

const LONG = Array.from({ length: 60 }, (_, n) => `${n + 1}. The cart asks for plant ${n + 1} and waits for its answer before it goes on.`).join("\n")

const QUESTION = {
  question: "Where should the delivery day show?",
  header: "Delivery day",
  multiSelect: false,
  options: [
    { label: "In the cart", description: "People see it early" },
    { label: "At the checkout", description: "People see it before they pay" },
  ],
}

const FORM = `<a2ui>
text = Text("The sign-in page is ready. How many days should somebody stay signed in?")
words = TextField(label="Your own words", variant="longText", value=path("words"))
one = Button(Text("One day"), action=Event("reply", userMessage="Keep people signed in for one day"), variant="primary")
month = Button(Text("30 days"), action=Event("reply", userMessage="Keep people signed in for 30 days"))
root = Column([text, words, Row([one, month])])
</a2ui>`

const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"

// Each has the words of the person, then what the model does after 0, 1, 2 … finished steps.
const ASKS = [
  [/read the project/i, [{ think: "I look at the files first.", shell: "cat README.md package.json" }, { shell: "ls src test" }, { say: "It is a small shop: a cart, a payment and a checkout, with two tests." }]],
  [/change a file/i, [{ write: ["notes.md", "# Notes\n\n- Ask for all stock at once\n- Keep the session\n"] }, { say: "I wrote notes.md with the two decisions." }]],
  [/ask me a question/i, [{ question: QUESTION }, { say: "Thank you, I go on with that." }]],
  [/ask for permission/i, [{ shell: "mkdir -p build && date > build/stamp.txt" }, { say: "The build folder is there." }]],
  [/write a long answer/i, [{ say: LONG, slow: true }]],
  [/show me everything/i, [{ think: "A list, code and a table show it best.", say: SAMPLE }]],
  [/what is in the picture/i, [{ say: "" }]],
  [/open a form/i, [{ shell: `printf %s ${quote(FORM)} > /tmp/form.a2ui && vibest attention open 'How long should somebody stay signed in?' --ui /tmp/form.a2ui` }, { say: "I wait for your answer in Attention." }]],
  [/start a helper/i, [{ shell: "vibest run --title 'Read the project' -- 'Read the project'" }, { say: "A helper reads the project now." }]],
  [/wait a while/i, [{ shell: "sleep 45" }, { say: "I waited 45 seconds." }]],
]

const blocks = (m) => (typeof m?.content === "string" ? [{ type: "text", text: m.content }] : (m?.content ?? []))
const text = (m) => blocks(m).map((b) => b.text ?? "").join("\n")
const isResult = (b) => b.type === "tool_result"
const pictures = (m) => blocks(m).filter((b) => b.type === "image" || b.type === "image_url")

const next = (all) => {
  let at = all.length - 1
  while (at >= 0 && !(all[at].role === "user" && ASKS.some(([words]) => words.test(text(all[at]))))) at--
  const later = all.slice(at + 1)
  // Something else was said since: the older words are done with.
  const newer = later.filter((m) => m.role === "user" && !blocks(m).some(isResult) && !/^\s*<system-reminder>/.test(text(m)))
  if (at < 0 || newer.length > 0) return { say: `Understood: "${text(newer.at(-1) ?? all.findLast((m) => m.role === "user")).trim().split("\n").at(-1).slice(0, 80)}"` }
  const done = later.reduce((n, m) => n + (m.role === "tool" ? 1 : blocks(m).filter(isResult).length), 0)
  const [words, steps] = ASKS.findLast(([w]) => w.test(text(all[at])))
  if (words.test("what is in the picture")) return { say: pictures(all[at]).length > 0 ? "A picture came with your message, and I can see it." : "No picture came with your message." }

  return steps[Math.min(done, steps.length - 1)]
}

const known = (tools) =>
  tools.map((t) => {
    const f = t.function ?? t
    const schema = f.parameters ?? f.input_schema ?? {}

    return { name: f.name, fields: schema.properties ?? {}, required: schema.required ?? [] }
  })
const filled = (tool, given) =>
  Object.fromEntries(
    [...new Set([...Object.keys(given), ...tool.required])].map((name) => {
      const type = tool.fields[name]?.type

      return [name, given[name] ?? (type === "boolean" ? false : type === "number" || type === "integer" ? 60000 : type === "array" ? [] : "Run a command")]
    }),
  )
const field = (tool, pattern) => Object.keys(tool.fields).find((name) => pattern.test(name))

// The call of the program's own tool for a step, whatever the program calls it.
const callOf = (step, tools) => {
  const able = known(tools)

  if (step.shell !== undefined) {
    const tool = able.find((t) => t.fields.command && /^(bash|shell|run_terminal)/i.test(t.name)) ?? able.find((t) => t.fields.command)

    return tool && { name: tool.name, input: filled(tool, { command: step.shell }) }
  }
  if (step.write !== undefined) {
    const tool = able.find((t) => /^(write|write_file|create_file)$/i.test(t.name) && field(t, /content/i))

    if (tool === undefined) return callOf({ shell: `printf %s ${quote(step.write[1])} > ${step.write[0]}` }, tools)
    const absolute = process.env.PROJECT ? `${process.env.PROJECT}/${step.write[0]}` : step.write[0]

    return { name: tool.name, input: filled(tool, { [field(tool, /path|file/i)]: absolute, [field(tool, /content/i)]: step.write[1] }) }
  }
  if (step.question !== undefined) {
    const tool = able.find((t) => /question/i.test(t.name) && t.fields.questions)

    return tool && { name: tool.name, input: { questions: [step.question] } }
  }
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const words = (say) => say.match(/\S+\s*/g) ?? []
const usage = { input: 14200, output: 180 }

const openai = async (response, body, step, call) => {
  const id = `call_${body.messages.length}`
  const calls = call && [{ index: 0, id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.input) } }]
  const base = { id: "x", created: 1, model: body.model ?? "local" }
  const used = { prompt_tokens: usage.input, completion_tokens: usage.output, total_tokens: usage.input + usage.output }
  const finish = call ? "tool_calls" : "stop"

  if (!body.stream) {
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: step.say ?? "", ...(calls && { tool_calls: calls }) }, finish_reason: finish }], usage: used }))
    return
  }

  const line = (delta, reason = null, more = {}) =>
    response.write(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: reason }], ...more })}\n\n`)
  response.writeHead(200, { "content-type": "text/event-stream" })
  line({ role: "assistant", content: "" })
  for (const part of words(step.think ?? "")) { line({ reasoning_content: part }); await sleep(20) }
  for (const part of words(step.say ?? "")) {
    if (response.destroyed) return
    line({ content: part })
    await sleep(step.slow ? 60 : 15)
  }
  if (calls) line({ tool_calls: calls })
  line({}, finish, { usage: used })
  response.end("data: [DONE]\n\n")
}

const anthropic = async (response, body, step, call) => {
  const content = [
    ...(step.think && body.thinking && body.thinking.type !== "disabled" ? [{ type: "thinking", thinking: step.think, signature: "scripted" }] : []),
    ...(step.say ? [{ type: "text", text: step.say }] : []),
    ...(call ? [{ type: "tool_use", id: `toolu_${body.messages.length}`, name: call.name, input: call.input }] : []),
  ]
  const stop = call ? "tool_use" : "end_turn"
  const message = { id: `msg_${Date.now()}`, type: "message", role: "assistant", model: body.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: usage.input, output_tokens: usage.output } }

  if (!body.stream) {
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify(message))
    return
  }

  const event = (type, data = {}) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
  response.writeHead(200, { "content-type": "text/event-stream" })
  event("message_start", { message: { ...message, content: [], stop_reason: null } })
  for (const [index, block] of content.entries()) {
    const empty = { text: { type: "text", text: "" }, thinking: { type: "thinking", thinking: "", signature: "" }, tool_use: { ...block, input: {} } }[block.type]
    event("content_block_start", { index, content_block: empty })
    if (block.type === "tool_use") event("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } })
    for (const part of words(block.text ?? block.thinking ?? "")) {
      if (response.destroyed) return
      event("content_block_delta", { index, delta: block.type === "text" ? { type: "text_delta", text: part } : { type: "thinking_delta", thinking: part } })
      await sleep(step.slow ? 60 : 15)
    }
    if (block.type === "thinking") event("content_block_delta", { index, delta: { type: "signature_delta", signature: "scripted" } })
    event("content_block_stop", { index })
  }
  event("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: usage.output } })
  event("message_stop")
  response.end()
}

http
  .createServer(async (request, response) => {
    let raw = ""
    for await (const part of request) raw += part
    const url = new URL(request.url, "http://x")
    const json = (value) => {
      response.writeHead(200, { "content-type": "application/json" })
      response.end(JSON.stringify(value))
    }

    if (request.method !== "POST") return json({ object: "list", data: ["local", "local-large"].map((id) => ({ id, object: "model" })) })
    if (url.pathname.endsWith("/count_tokens")) return json({ input_tokens: usage.input })

    const body = JSON.parse(raw || "{}")
    const { messages = [], tools = [] } = body
    // A request without a shell tool is a side question, such as a title for the conversation.
    const side = !known(tools).some((t) => t.fields.command)
    const step = side ? { say: "Work on the shop" } : next(messages)
    const call = side ? undefined : callOf(step, tools)
    const said = call === undefined && step.say === undefined ? { say: "This program has no way to do that." } : step
    fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), path: url.pathname, model: body.model, tools: known(tools).map((t) => t.name), last: messages.at(-1)?.role, text: text(messages.at(-1)).slice(-300), step: said, call }) + "\n")
    await sleep(300)
    await (url.pathname.endsWith("/messages") ? anthropic : openai)(response, body, said, call)
  })
  .listen(PORT, "127.0.0.1", () => console.log(`model on 127.0.0.1:${PORT}`))
