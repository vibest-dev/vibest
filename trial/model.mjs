// A model without an account, for walking through Vibest with the real programs: it does what the last message of the
// person says, in the words of ASKS. It speaks the protocol of Claude Code, the one of Pi, OpenCode and Grok Build, and
// the one of Antigravity. GET /link answers the link to sign a phone in with; GET /do does what the same person does at
// the computer while the phone only looks on.
import childProcess from "node:child_process"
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

const LONG = Array.from(
  { length: 120 },
  (_, n) => `${n + 1}. The cart asks for plant ${n + 1} and waits for its answer before it goes on.`,
).join("\n")

const NAMED = `These are the plants:

![The plants](plants.png)

The words below the picture stay where they are.

![Not there](docs/gone.png)

![On the web](https://example.com/plant.png)

That is all of them.`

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
surface("main")
$/words = ""
root = Column([
  Text("The sign-in page is ready. How many days should somebody stay signed in?"),
  TextField("Your own words", $/words, variant="longText"),
  Row([
    Button(Text("One day"), "primary", action=Event("reply", userMessage="Keep people signed in for one day")),
    Button(Text("30 days"), action=Event("reply", userMessage="Keep people signed in for 30 days"))
  ])
])
</a2ui>`

const THOUGHT = `The greenhouse comes first. A cart with many plants asks the warehouse once for each of them, and that is slow. One
request for the whole list would answer all of it. The payment opens its session twice, so keeping the first one saves a
second. The email can go out after the page has answered, nobody waits for it. That leaves the tests: they never look at a
cart without plants.`

const PLAN = `# Faster checkout

1. Ask for all stock at once
2. Keep the session of the payment

**Nothing** of the cart changes.

## In detail

${Array.from({ length: 12 }, (_, n) => `- Step ${n + 1}: read what the checkout does there, change it, and run the tests of the cart, the payment and the checkout before going on.`).join("\n")}

The last word of the plan.`

const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"

// Each has the words of the person, then what the model does after 0, 1, 2 … finished steps.
const ASKS = [
  [
    /read the project/i,
    [
      { think: "I look at the files first.", shell: "cat README.md package.json", words: "Read the README" },
      { shell: "ls src test", words: "List the source and the tests" },
      { say: "It is a small shop: a cart, a payment and a checkout, with two tests." },
    ],
  ],
  [
    /change a file/i,
    [
      {
        write: ["notes.md", "# Notes\n\n- Ask for all stock at once\n- Keep the session\n"],
        words: "Write down the two decisions",
      },
      { say: "I wrote notes.md with the two decisions." },
    ],
  ],
  [/ask me a question/i, [{ question: QUESTION }, { say: "Thank you, I go on with that." }]],
  [
    /ask for permission/i,
    [
      { shell: "mkdir -p build && date > build/stamp.txt", words: "Make the build folder" },
      { say: "The build folder is there." },
    ],
  ],
  [/write a long answer/i, [{ say: LONG, slow: true }]],
  [
    /count the plants/i,
    [
      {
        say: "Ten plants in the first row, then twenty in the second one, then thirty in the third, and not one more in the fourth: that is all of them.",
        slow: true,
        pause: 1500,
      },
    ],
  ],
  // Every kind of step, a command that takes a while and fails among them.
  [
    /do the work/i,
    [
      { read: `${process.env.PROJECT}/src/cart.js`, words: "Read the cart" },
      { read: `${process.env.PROJECT}/test/cart.test.js`, words: "Read the test of the cart" },
      { search: "total", words: "Look for the total" },
      { todo: 1, words: "Write the list" },
      { shell: "node test/all.js", words: "Run all tests" },
      { say: "The work is done, one test failed." },
    ],
  ],
  // Nobody may see the words of a thought: they are about a greenhouse, and the answer is not.
  [
    /think it over/i,
    [
      { think: THOUGHT, shell: "ls src", words: "List the source" },
      { think: THOUGHT, say: "I thought it over: ask for all stock at once.", pause: 2000 },
    ],
  ],
  [/take one step/i, [{ shell: "ls src test", words: "List the files" }, { say: "One step is done." }]],
  // After the answer nothing new stands in the conversation for a while.
  [/ask me and wait/i, [{ question: QUESTION }, { say: "Thank you, I go on with that.", pause: 12000 }]],
  [
    /plan the change/i,
    [{ find: "plan" }, { planFile: PLAN }, { plan: PLAN }, { say: "The plan is agreed, I can start." }],
  ],
  [/show me everything/i, [{ think: "A list, code and a table show it best.", say: SAMPLE }]],
  // One is in the folder of the project, one is not there, one is on the web.
  [/show me the pictures/i, [{ say: NAMED }]],
  [/what is in the picture/i, [{ say: "" }]],
  [
    /look at all three/i,
    [
      ...["plants.png", "plants-2.png", "plants-3.png"].map((name) => ({
        read: `${process.env.PROJECT}/${name}`,
        words: `Look at ${name}`,
      })),
      { say: "I looked at all three." },
    ],
  ],
  [
    /look at the plants/i,
    [{ read: `${process.env.PROJECT}/plants.png`, words: "Look at plants.png" }, { say: "I looked at the plants." }],
  ],
  [
    /open a form/i,
    [
      {
        shell: `printf %s ${quote(FORM)} > /tmp/form.a2ui && vibest attention open 'How long should somebody stay signed in?' --ui /tmp/form.a2ui`,
        words: "Ask how long a sign-in lasts",
      },
      { say: "I wait for your answer in Attention." },
    ],
  ],
  [
    /start a helper/i,
    [
      { shell: "vibest run --title 'Read the project' -- 'Read the project'", words: "Start a helper" },
      { say: "A helper reads the project now." },
    ],
  ],
  [/wait a while/i, [{ shell: "node wait.mjs", words: "Ask the warehouse" }, { say: "The warehouse answered." }]],
  // A main agent with a list and a helper, which works for 40 seconds and then asks.
  [
    /do it with a helper/i,
    [
      { todo: 0, words: "Write the list" },
      {
        shell: "vibest run --harness opencode --title 'Ask the warehouse' -- 'Plan the delivery'",
        words: "Start a helper",
      },
      { todo: 1, words: "Go on with the list" },
      { shell: "node wait.mjs", words: "Wait for the helper" },
      { todo: 3, words: "Close the list" },
      { say: "The notes are written." },
    ],
  ],
  [
    /plan the delivery/i,
    [
      { shell: "node -e 'setTimeout(() => {}, 40000)'", words: "Ask the warehouse" },
      { question: QUESTION },
      { say: "Thank you, I go on with that." },
    ],
  ],
]

const TODOS = ["Ask the warehouse", "Write the notes", "Run the tests"]

const blocks = (m) => (typeof m?.content === "string" ? [{ type: "text", text: m.content }] : (m?.content ?? []))

const text = (m) =>
  blocks(m)
    .map((b) => b.text ?? "")
    .join("\n")

// What the person wrote, without what a program puts around it. vibest hands its messages to Claude Code through a plugin.
const own = (m) => {
  const plain = text(m).replace(
    /<(system-reminder|ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_MESSAGE)>[\s\S]*?<\/\1>|<\/?(user_query|USER_REQUEST)>/g,
    "",
  )

  // After a turn that failed Claude Code hands its message over again, before the new one.
  const given = [
    ...plain.matchAll(/The vibest plugin sent a message:\n([\s\S]*?)\n+This is how Claude Code surfaces/g),
  ].at(-1)?.[1]

  return (given ?? plain).trim()
}

const isResult = (b) => b.type === "tool_result"
const pictures = (m) => blocks(m).filter((b) => b.type === "image" || b.type === "image_url")

const next = (all) => {
  // Claude Code hands on a message that was sent while it worked with the next result, not as a message of its own.
  const midway = /Steer: arrived while you worked\.\s+([\s\S]+)$/.exec(text(all.at(-1)))

  if (midway) return { say: `Understood: "${midway[1].trim().slice(0, 80)}"` }

  // Antigravity lets a command go on in the background after a while, and says with a message of its own how it ended.
  if (/<SYSTEM_MESSAGE>[\s\S]*finished with result/.test(text(all.at(-1)))) return { say: "The warehouse answered." }
  let at = all.length - 1

  while (at >= 0 && !(all[at].role === "user" && ASKS.some(([words]) => words.test(text(all[at]))))) at--
  const later = all.slice(at + 1)

  // Something else was said since: the older words are done with.
  const newer = later.filter(
    (m) => m.role === "user" && !blocks(m).some(isResult) && pictures(m).length === 0 && own(m) !== "",
  )

  if (at < 0 || newer.length > 0)
    return {
      say: `Understood: "${own(newer.at(-1) ?? all.findLast((m) => m.role === "user"))
        .split("\n")
        .at(-1)
        .slice(0, 80)}"`,
    }
  const done = later.reduce((n, m) => n + (m.role === "tool" ? 1 : blocks(m).filter(isResult).length), 0)
  const [words, steps] = ASKS.findLast(([w]) => w.test(text(all[at])))

  if (words.test("what is in the picture")) {
    // vibest gives the file of a message as a path, the program opens it with its own tool.
    const file = /<attachment>(.+?)<\/attachment>/.exec(text(all[at]))?.[1]

    if (file && done === 0) return { read: file, words: "Look at the picture" }

    return {
      say: /"(image|image_url|inlineData)"|Read image file/.test(JSON.stringify(all.slice(at)))
        ? "A picture came with your message, and I can see it."
        : "No picture came with your message.",
    }
  }

  return steps[Math.min(done, steps.length - 1)]
}

const known = (tools) =>
  tools
    .flatMap((t) => t.functionDeclarations ?? t.function_declarations ?? [t])
    .map((t) => {
      const f = t.function ?? t
      const schema = f.parameters ?? f.input_schema ?? f.parametersJsonSchema ?? f.parameters_json_schema ?? {}

      return { name: f.name, fields: schema.properties ?? {}, required: schema.required ?? [] }
    })

// `words` say what a step is for, in the field a program has for that, as real models fill it.
const filled = (tool, given, words = "Run a command") =>
  Object.fromEntries(
    [
      ...new Set([
        ...Object.keys(given),
        ...tool.required,
        ...Object.keys(tool.fields).filter((name) => /^(description|toolSummary)$/.test(name)),
      ]),
    ].map((name) => {
      const type = String(tool.fields[name]?.type).toLowerCase()

      if (/^cwd$/i.test(name)) return [name, given[name] ?? process.env.PROJECT ?? process.cwd()]

      return [
        name,
        given[name] ??
          (type === "boolean"
            ? false
            : type === "number" || type === "integer"
              ? 60000
              : type === "array"
                ? []
                : words),
      ]
    }),
  )

const field = (tool, pattern) => Object.keys(tool.fields).find((name) => pattern.test(name))
const command = (tool) => field(tool, /^command(_?line)?$/i)

// The question in the words of the program's own tool.
const asked = (tool) => {
  const wanted = tool.fields.questions?.items?.properties ?? {}

  const all = {
    ...QUESTION,
    id: "day",
    prompt: QUESTION.question,
    multiple: false,
    allow_multiple: false,
    options: QUESTION.options.map((option, n) => ({ id: `option-${n + 1}`, ...option })),
  }

  const options = wanted.options?.items?.properties
  const words = /^string$/i.test(wanted.options?.items?.type ?? "")
  const pick = (given, fields) => Object.fromEntries(Object.entries(given).filter(([name]) => fields[name]))

  if (Object.keys(wanted).length === 0) return QUESTION

  return {
    ...pick(all, wanted),
    options: all.options.map((option) => (words ? option.label : pick(option, options ?? option))),
  }
}

// The call of the program's own tool for a step, whatever the program calls it.
const callOf = (step, tools, all = "") => {
  const able = known(tools)

  if (step.shell !== undefined) {
    const tool = able.find((t) => command(t) && /^(bash|shell|run_)/i.test(t.name)) ?? able.find(command)

    // A command that takes longer than this goes to the background, in Grok Build, or is ended.
    const patience = Object.fromEntries(
      Object.keys(tool?.fields ?? {})
        .filter((name) => /^(block_until_ms|timeout|WaitMsBeforeAsync)$/.test(name))
        .map((name) => [name, 240000]),
    )

    return tool && { name: tool.name, input: filled(tool, { [command(tool)]: step.shell, ...patience }, step.words) }
  }

  if (step.todo !== undefined) {
    const tool = able.find((t) => /^(todo_?write|update_steps)$/i.test(t.name))

    // The others keep no list: they do nothing here.
    if (tool === undefined) return callOf({ shell: "ls", words: step.words }, tools)
    const at = (n) => (n < step.todo ? "completed" : n === step.todo ? "in_progress" : "pending")
    const todos = TODOS.map((content, n) => ({ id: String(n + 1), content, status: at(n), priority: "medium" }))
    const steps = todos.map(({ content, status }) => ({ title: content, status: status.replace("completed", "done") }))

    return { name: tool.name, input: tool.fields.steps ? { steps } : { merge: false, todos } }
  }

  if (step.write !== undefined) {
    const tool = able.find(
      (t) => /^(write|write_file|write_to_file|create_file)$/i.test(t.name) && field(t, /content/i),
    )

    if (tool === undefined)
      return callOf({ shell: `printf %s ${quote(step.write[1])} > ${step.write[0]}`, words: step.words }, tools)
    const absolute = process.env.PROJECT ? `${process.env.PROJECT}/${step.write[0]}` : step.write[0]

    return {
      name: tool.name,
      input: filled(
        tool,
        { [field(tool, /path|file/i)]: absolute, [field(tool, /content/i)]: step.write[1] },
        step.words,
      ),
    }
  }

  if (step.read !== undefined) {
    const tool = able.find((t) => /^(read|read_file|view_file)$/i.test(t.name))

    return tool && { name: tool.name, input: filled(tool, { [field(tool, /path|file/i)]: step.read }, step.words) }
  }

  if (step.search !== undefined) {
    const tool = able.find((t) => /^grep$/i.test(t.name))

    if (tool === undefined) return callOf({ shell: `grep -rn ${step.search} src`, words: step.words }, tools)

    return { name: tool.name, input: { pattern: step.search } }
  }

  // The tool for a plan: Claude Code gives it after a search, Grok Build in a mode of its own.
  if (step.find !== undefined) {
    const has = (name) => able.some((t) => t.name === name)

    if (has("SwitchMode")) return { name: "SwitchMode", input: { target_mode_id: "plan" } }

    if (has("ToolSearch") && !has("ExitPlanMode"))
      return { name: "ToolSearch", input: { query: "select:ExitPlanMode", max_results: 1 } }

    return callOf({ shell: "ls", words: "Look around" }, tools)
  }

  if (step.planFile !== undefined) {
    // Claude Code says where its plan goes.
    const file = /\/[^\s"'\\]+\/\.claude\/plans\/[^\s"'\\]+?\.md/.exec(all)?.[0]
    const tool = able.find((t) => t.name === "Write")

    if (file && tool) return { name: tool.name, input: { file_path: file, content: step.planFile } }

    return callOf({ shell: "ls", words: "Look around" }, tools)
  }

  if (step.plan !== undefined) {
    const tool = able.find((t) => /^(ExitPlanMode|CreatePlan)$/.test(t.name))

    if (tool)
      return { name: tool.name, input: { ...(tool.fields.name && { name: "Faster checkout" }), plan: step.plan } }

    return able.some((t) => t.name === "ToolSearch") ? { name: "ExitPlanMode", input: { plan: step.plan } } : undefined
  }

  if (step.question !== undefined) {
    const tool = able.find((t) => /question/i.test(t.name) && t.fields.questions)
    const own = able.find((t) => t.name === "ask_person")

    return tool ? { name: tool.name, input: { questions: [asked(tool)] } } : own && { name: own.name, input: {} }
  }
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const words = (say) => say.match(/\S+\s*/g) ?? []
const usage = { input: 14200, output: 180 }

const openai = async (response, body, step, call) => {
  const id = `call_${body.messages.length}`

  const calls = call && [
    { index: 0, id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.input) } },
  ]

  const base = { id: "x", created: 1, model: body.model ?? "local" }
  const used = { prompt_tokens: usage.input, completion_tokens: usage.output, total_tokens: usage.input + usage.output }
  const finish = call ? "tool_calls" : "stop"

  if (!body.stream) {
    response.writeHead(200, { "content-type": "application/json" })
    response.end(
      JSON.stringify({
        ...base,
        object: "chat.completion",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: step.say ?? "", ...(calls && { tool_calls: calls }) },
            finish_reason: finish,
          },
        ],
        usage: used,
      }),
    )

    return
  }

  const line = (delta, reason = null, more = {}) =>
    response.write(
      `data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: reason }], ...more })}\n\n`,
    )

  response.writeHead(200, { "content-type": "text/event-stream" })
  line({ role: "assistant", content: "" })

  for (const part of words(step.think ?? "")) {
    line({ reasoning_content: part })
    await sleep(100)
  }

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
    ...(step.think && body.thinking && body.thinking.type !== "disabled"
      ? [{ type: "thinking", thinking: step.think, signature: "scripted" }]
      : []),
    ...(step.say ? [{ type: "text", text: step.say }] : []),
    ...(call ? [{ type: "tool_use", id: `toolu_${body.messages.length}`, name: call.name, input: call.input }] : []),
  ]

  const stop = call ? "tool_use" : "end_turn"

  const message = {
    id: `msg_${Date.now()}`,
    type: "message",
    role: "assistant",
    model: body.model,
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: usage.input, output_tokens: usage.output },
  }

  if (!body.stream) {
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify(message))

    return
  }

  const event = (type, data = {}) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
  response.writeHead(200, { "content-type": "text/event-stream" })
  event("message_start", { message: { ...message, content: [], stop_reason: null } })

  for (const [index, block] of content.entries()) {
    const empty = {
      text: { type: "text", text: "" },
      thinking: { type: "thinking", thinking: "", signature: "" },
      tool_use: { ...block, input: {} },
    }[block.type]

    event("content_block_start", { index, content_block: empty })

    if (block.type === "tool_use")
      event("content_block_delta", {
        index,
        delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) },
      })

    for (const part of words(block.text ?? block.thinking ?? "")) {
      if (response.destroyed) return
      event("content_block_delta", {
        index,
        delta: block.type === "text" ? { type: "text_delta", text: part } : { type: "thinking_delta", thinking: part },
      })
      await sleep(block.type === "thinking" ? 100 : step.slow ? 60 : 15)
    }

    if (block.type === "thinking")
      event("content_block_delta", { index, delta: { type: "signature_delta", signature: "scripted" } })
    event("content_block_stop", { index })
  }

  event("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: usage.output } })
  event("message_stop")
  response.end()
}

const gemini = async (response, step, call, stream) => {
  const answer = (parts, more = {}) => ({
    candidates: [{ index: 0, content: { role: "model", parts }, ...more }],
    usageMetadata: {
      promptTokenCount: usage.input,
      candidatesTokenCount: usage.output,
      totalTokenCount: usage.input + usage.output,
    },
    modelVersion: "local",
  })

  const last = call
    ? [{ functionCall: { id: `call_${Date.now()}`, name: call.name, args: call.input }, thoughtSignature: "c2ln" }]
    : []

  if (!stream) {
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify(answer([{ text: step.say ?? "" }, ...last], { finishReason: "STOP" })))

    return
  }

  const line = (...given) => response.write(`data: ${JSON.stringify(answer(...given))}\n\n`)
  response.writeHead(200, { "content-type": "text/event-stream" })

  if (step.think) {
    line([{ text: step.think, thought: true }])
    await sleep(4000)
  }

  for (const part of words(step.say ?? "")) {
    if (response.destroyed) return
    line([{ text: part }])
    await sleep(step.slow ? 60 : 15)
  }

  line(last.length > 0 ? last : [{ text: "" }], { finishReason: "STOP" })
  response.end()
}

const ofGemini = ({ role, parts = [] }) => ({
  role: role === "model" ? "assistant" : "user",
  content: parts.map((part) =>
    part.functionResponse
      ? { type: "tool_result", content: part.functionResponse }
      : part.inlineData
        ? { type: "image" }
        : { type: "text", text: part.text ?? "" },
  ),
})

const cli = (...args) =>
  new Promise((done) =>
    childProcess.execFile("vibest", args, { cwd: process.env.PROJECT, encoding: "utf8" }, (error, out, err) =>
      done(error ? `refused: ${out}${err}` : out),
    ),
  )

const atComputer = async ({ act, session, text }) => {
  const api = (name, ...more) => cli("api", `experimental.session.${name}`, "--session-id", session, ...more)

  const done = async () => {
    switch (act) {
      case "say":
        return cli("send", session, "--", text)
      case "pair": {
        // The second comes while the agent is busy with the first, and waits.
        const [first, second] = text.split("|")
        const until = async (runs) => {
          for (let n = 0; n < 300; n++) {
            const { data } = JSON.parse(await cli("ls"))
            if ((data.find((each) => each.sessionId === session)?.state === "running") === runs) return
            await sleep(100)
          }
        }
        await until(false)
        await cli("send", session, "--", first)
        await until(true)
        return cli("send", session, "--", second)
      }
      case "stop":
        return cli("interrupt", session)
      case "wait":
        return sleep(8_000)
      case "takeBack": {
        const { data } = JSON.parse(await api("inbox.list"))

        return api("inbox.cancel", "--inbox-id", String(data.at(-1)?.id))
      }

      case "answer": {
        const [form] = JSON.parse(await api("form.list")).data
        const choice = form.metadata.kind === "plan" ? 0 : 1

        const answers = form.fields
          .filter(({ options }) => options)
          .map(({ key, type, options }) => [
            key,
            type === "multiselect" ? [options[choice].value] : options[choice].value,
          ])

        return api(
          "form.reply",
          "--form-id",
          form.id,
          "--data",
          JSON.stringify({ answer: Object.fromEntries(answers) }),
        )
      }

      case "planMode": {
        // As in its terminal: from asking for each edit over taking them all to planning.
        const { data } = JSON.parse(await cli("ls"))
        const { address } = data.find((each) => each.sessionId === session).terminal.target

        for (const _ of [1, 2]) {
          childProcess.execFileSync("hc", ["keys", address, "shift+tab"])
          await sleep(1000)
        }

        return cli("read", session)
      }
    }
  }

  const started = new Date().toISOString()
  const said = String((await done().catch((error) => `refused: ${error.message}`)) ?? "").slice(-600)
  fs.appendFileSync(
    LOG,
    JSON.stringify({ at: started, over: new Date().toISOString(), act, session, asked: text, said }) + "\n",
  )

  return { said }
}

const offered = new Set()
const failed = {}

const noteTools = (tools) => {
  const names = known(tools)
    .map((t) => t.name)
    .join()

  if (offered.has(names)) return
  offered.add(names)
  fs.writeFileSync(`${LOG}.tools-${offered.size}.json`, JSON.stringify(tools, null, 1))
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

    if (url.pathname === "/do") return json(await atComputer(Object.fromEntries(url.searchParams)))

    if (url.pathname === "/link") {
      // The app signs in on this computer with the bearer that vibestd wrote down for it.
      const { http } = JSON.parse(fs.readFileSync(`${process.env.HOME}/.vibest/vibestd.json`, "utf8"))
      const { data } = JSON.parse(childProcess.execFileSync("vibest", ["ls"], { encoding: "utf8" }))

      return json({ link: `${http.url}/auth/enter?token=${data[0].environmentId}.${http.token}` })
    }

    if (request.method !== "POST")
      return json({ object: "list", data: ["local", "local-large"].map((id) => ({ id, object: "model" })) })

    if (url.pathname.endsWith("/count_tokens")) return json({ input_tokens: usage.input })

    if (url.pathname.endsWith(":countTokens")) return json({ totalTokens: usage.input })

    const body = JSON.parse(raw || "{}")
    const { tools = [] } = body
    const messages = body.messages ?? (body.contents ?? []).map(ofGemini)
    noteTools(tools)

    // The person asks for it with a command, so that one fails: the service refuses the request.
    const fails = /let the service fail[ \w]*/i.exec(own(messages.at(-1)))?.[0]
    if (fails && Date.now() - (failed[fails] ??= Date.now()) < 10_000) {
      response.writeHead(400, { "content-type": "application/json" })
      const error = { type: "invalid_request_error", message: "The service has no room for this conversation" }

      return response.end(JSON.stringify({ type: "error", error }))
    }

    // A request without a shell tool is a side question, such as a title for the conversation.
    const side = !known(tools).some(command)
    const step = side ? { say: "Work on the shop" } : next(messages)
    const call = side ? undefined : callOf(step, tools, raw)
    const said = call === undefined && step.say === undefined ? { say: "This program has no way to do that." } : step
    fs.appendFileSync(
      LOG,
      JSON.stringify({
        at: new Date().toISOString(),
        path: url.pathname,
        model: body.model,
        tools: known(tools).map((t) => t.name),
        last: messages.at(-1)?.role,
        text: text(messages.at(-1)).slice(-300),
        step: said,
        call,
      }) + "\n",
    )
    await sleep(said.pause ?? 300)

    if (body.contents) return gemini(response, said, call, url.pathname.endsWith(":streamGenerateContent"))
    await (url.pathname.endsWith("/messages") ? anthropic : openai)(response, body, said, call)
  })
  .listen(PORT, "127.0.0.1", () => console.log(`model on 127.0.0.1:${PORT}`))
