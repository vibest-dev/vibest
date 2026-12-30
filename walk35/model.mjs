// Scripted local model for Round 35 away-from-the-desk walk (Nadia's bakery & events).
import fs from "node:fs"
import http from "node:http"

const LOG = process.env.MODEL_LOG ?? "/tmp/model.log"
const PORT = Number(process.env.MODEL_PORT ?? 8931)

const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"

const CUTOFF_FORM = `<a2ui>
surface("main")
$/words = ""
root = Column([
  Text("The counter sheet says 16:00 and the website says 15:00. Which Saturday pickup cutoff should we print?"),
  TextField("Notes for Menu", $/words, variant="longText"),
  Row([
    Button(Text("15:00"), "primary", action=Event("reply", userMessage="Use 15:00 for Saturday pickup")),
    Button(Text("16:00"), action=Event("reply", userMessage="Keep 16:00 for Saturday pickup"))
  ])
])
</a2ui>`

const OAT_FORM = `<a2ui>
surface("main")
$/words = ""
root = Column([
  Text("Supplier asked whether to deliver 12 cartons of oat milk for Saturday morning instead of 8."),
  TextField("Notes for Pantry", $/words, variant="longText"),
  Row([
    Button(Text("Order 12 cartons"), "primary", action=Event("reply", userMessage="Approve 12 cartons of oat milk")),
    Button(Text("Keep 8 cartons"), action=Event("reply", userMessage="Keep 8 cartons of oat milk"))
  ])
])
</a2ui>`

const MENU_DRAFT = `# Saturday Pastry Menu

- Cardamom buns (fresh at 08:00)
- Almond croissants (contains tree nuts)
- Country sourdough loaves

## Pickup

- Counter pickup cutoff: pending confirmation (I-1)
`

const MENU_WITH_GATE4 = `# Saturday Pastry Menu

- Cardamom buns (fresh at 08:00)
- Almond croissants (contains tree nuts)
- Country sourdough loaves

## Pickup

- Counter pickup cutoff: 15:00 at Gate 4 (verified from chalkboard photo)
`

const ALLERGENS_MD = `# Saturday Allergen Notice (I-2)

- Almond croissant: contains tree nuts (almonds), wheat (gluten), milk, and eggs.
- Cardamom bun: contains wheat (gluten), milk, and eggs.
`

const TASTING_MD = `# Saturday Tasting Event

- Hours: 11:00 to 14:00
- Allergen notice: almond croissant samples contain tree nuts (verified from allergen card photo).
`

const ASKS = [
  [/Prepare Friday prep checklist/i, [{ say: "Friday prep checklist is packed and ready for Saturday morning." }]],
  [
    /Lead Saturday bakery prep/i,
    [
      {
        shell: 'vibest run --harness pi --title "Friday Prep" -- "Prepare Friday prep checklist for Saturday."',
        words: "Start Friday Prep checklist colleague",
      },
      {
        shell:
          'vibest run --harness pi --title Menu --issue 1 -- "Update menu.md for Saturday and ask which pickup cutoff to print."',
        words: "Start Menu colleague on I-1",
      },
      {
        shell: 'vibest run --harness pi --title Pantry -- "Confirm Saturday oat milk order with Nadia in Attention."',
        words: "Start Pantry colleague",
      },
      {
        say: "Menu is drafting menu.md and checking the Saturday pickup cutoff on I-1, and Pantry is checking the oat milk order. Please send a photo of the chalkboard sign here when you are ready.",
      },
    ],
  ],
  [
    /Update menu\.md for Saturday/i,
    [
      {
        write: ["menu.md", MENU_DRAFT],
        words: "Draft Saturday items in menu.md",
      },
      {
        shell: `printf %s ${quote(CUTOFF_FORM)} > /tmp/cutoff-form.a2ui && vibest attention open 'Which Saturday pickup cutoff should we print?' --issue 1 --ui /tmp/cutoff-form.a2ui`,
        words: "Ask Nadia for Saturday pickup cutoff on I-1",
      },
      {
        say: "I drafted menu.md and asked in Attention on I-1 whether to print 15:00 or 16:00.",
      },
    ],
  ],
  [
    /Confirm Saturday oat milk order/i,
    [
      {
        shell: `printf %s ${quote(OAT_FORM)} > /tmp/oat-form.a2ui && vibest attention open 'Confirm Saturday oat milk order (12 cartons)?' --ui /tmp/oat-form.a2ui`,
        words: "Ask Nadia to confirm Saturday oat milk order",
      },
      {
        say: "Asked in Attention whether to bump Saturday oat milk to 12 cartons.",
      },
    ],
  ],
  [
    /Approve 12 cartons of oat milk|Keep 8 cartons of oat milk/i,
    [
      {
        shell: 'echo "12 cartons" > oat-milk.txt',
        words: "Record Saturday oat milk quantity",
      },
      {
        say: "Confirmed 12 cartons of oat milk with the supplier and noted it in oat-milk.txt.",
      },
    ],
  ],
  [
    /Use 15:00 for Saturday pickup/i,
    [
      {
        shell:
          'printf "15:00 (Gate 4)\\n" > cutoff.txt && vibest send "$(cat /tmp/bakery-lead)" -- "Menu confirmed 15:00 pickup cutoff with Gate 4 note and saved cutoff.txt."',
        words: "Save 15:00 cutoff and tell Weekend Menu",
      },
      {
        say: "Saved 15:00 to cutoff.txt and sent the update to Weekend Menu.",
      },
    ],
  ],
  [
    /Menu confirmed 15:00 pickup cutoff/i,
    [
      {
        say: "Menu confirmed 15:00 in cutoff.txt. Send the chalkboard photo here whenever you have it so I can add Gate 4 to menu.md.",
      },
    ],
  ],
  [
    /chalkboard photo|add Gate 4/i,
    [{ photo: true, write: ["menu.md", MENU_WITH_GATE4], words: "Add Gate 4 pickup from chalkboard photo" }],
  ],
  [
    /Check almond croissant allergen sign/i,
    [
      {
        write: ["allergens.md", ALLERGENS_MD],
        words: "Write Saturday allergen notice in allergens.md",
      },
      {
        say: "Updated allergens.md with the almond croissant tree-nut notice for I-2.",
      },
    ],
  ],
  [
    /almond tasting notice|tasting\.md/i,
    [{ photo: true, write: ["tasting.md", TASTING_MD], words: "Write tasting allergen notice in tasting.md" }],
  ],
  [
    /Read sign\.png/i,
    [
      { read: "sign.png", words: "Read chalkboard sign.png" },
      { say: "The sign says Saturday Chalkboard, pickup at Gate 4 by 15:00." },
    ],
  ],
  [
    /Check this allergen card/i,
    [
      {
        photo: true,
        write: ["allergens.md", ALLERGENS_MD],
        words: "Update allergens.md from allergen card photo",
      },
    ],
  ],
  [/lock the back door/i, [{ say: "Noted, we will lock the back door before 17:00." }]],
  [
    /Count the oven trays slowly/i,
    [{ shell: "sleep 35", words: "Count oven trays slowly" }, { say: "Counted 6 oven trays ready for Saturday." }],
  ],
]

const blocks = (m) => (typeof m?.content === "string" ? [{ type: "text", text: m.content }] : (m?.content ?? []))
const text = (m) =>
  blocks(m)
    .map((b) => b.text ?? "")
    .join("\n")
const own = (m) =>
  text(m)
    .replace(
      /<(system-reminder|ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_MESSAGE)>[\s\S]*?<\/\1>|<\/?(user_query|USER_REQUEST)>/g,
      "",
    )
    .trim()
const isResult = (b) => b.type === "tool_result"
const pictures = (m) => blocks(m).filter((b) => b.type === "image" || b.type === "image_url")

const next = (all) => {
  let at = all.length - 1
  while (at >= 0 && !(all[at].role === "user" && ASKS.some(([words]) => words.test(text(all[at]))))) at--
  const later = all.slice(at + 1)
  const newer = later.filter(
    (m) => m.role === "user" && !blocks(m).some(isResult) && pictures(m).length === 0 && own(m) !== "",
  )
  if (at < 0 || newer.length > 0) {
    const last = own(newer.at(-1) ?? all.findLast((m) => m.role === "user") ?? { content: "" })
    return { say: `Understood: "${last.split("\n").at(-1).slice(0, 80)}"` }
  }
  const done = later.reduce((n, m) => n + (m.role === "tool" ? 1 : blocks(m).filter(isResult).length), 0)
  const [, steps] = ASKS.findLast(([w]) => w.test(text(all[at])))
  if (steps[0]?.photo) {
    const file = /<attachment>(.+?)<\/attachment>/.exec(text(all[at]))?.[1]
    if (file && done === 0) return { read: file, words: "Inspect attached photo" }
    const writeStep = steps[0].write
    const afterRead = file ? 1 : 0
    if (writeStep && done === afterRead) return { write: writeStep, words: steps[0].words }
    const sawImage = /"(image|image_url|inlineData)"|Read image file/i.test(JSON.stringify(all.slice(at)))
    const target = writeStep?.[0] ?? "the file"
    return {
      say: sawImage
        ? `I saw the photo and updated ${target} with your notes.`
        : `No photo arrived with that message, so I updated ${target} from text only.`,
    }
  }
  return steps[Math.min(done, steps.length - 1)]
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
    [
      ...new Set([
        ...Object.keys(given),
        ...tool.required,
        ...Object.keys(tool.fields).filter((name) => /^(description|toolSummary)$/.test(name)),
      ]),
    ].map((name) => {
      const type = String(tool.fields[name]?.type).toLowerCase()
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

const callOf = (step, tools) => {
  const able = known(tools)
  if (step.shell !== undefined) {
    const tool = able.find((t) => command(t) && /^(bash|shell|run_)/i.test(t.name)) ?? able.find(command)
    return tool && { name: tool.name, input: filled(tool, { [command(tool)]: step.shell }, step.words) }
  }
  if (step.write !== undefined) {
    const tool = able.find(
      (t) => /^(write|write_file|write_to_file|create_file)$/i.test(t.name) && field(t, /content/i),
    )
    if (tool === undefined)
      return callOf({ shell: `printf %s ${quote(step.write[1])} > ${step.write[0]}`, words: step.words }, tools)
    return {
      name: tool.name,
      input: filled(
        tool,
        { [field(tool, /path|file/i)]: step.write[0], [field(tool, /content/i)]: step.write[1] },
        step.words,
      ),
    }
  }
  if (step.read !== undefined) {
    const tool = able.find((t) => /^(read|read_file|view_file)$/i.test(t.name))
    return tool && { name: tool.name, input: filled(tool, { [field(tool, /path|file/i)]: step.read }, step.words) }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const words = (say) => say.match(/\S+\s*/g) ?? []
const usage = { input: 12400, output: 180 }

http
  .createServer(async (request, response) => {
    let raw = ""
    for await (const part of request) raw += part
    if (request.method !== "POST") {
      response.writeHead(200, { "content-type": "application/json" })
      response.end(
        JSON.stringify({
          object: "list",
          data: [
            { id: "local", object: "model" },
            { id: "local-fast", object: "model" },
          ],
        }),
      )
      return
    }
    const body = JSON.parse(raw || "{}")
    const { tools = [], messages = [] } = body
    const side = !known(tools).some(command)
    const step = side ? { say: "Weekend Menu" } : next(messages)
    const call = side ? undefined : callOf(step, tools)
    const said = call === undefined && step.say === undefined ? { say: "Done." } : step
    const lastMsg = messages.at(-1)
    fs.appendFileSync(
      LOG,
      JSON.stringify({
        at: new Date().toISOString(),
        model: body.model,
        last: lastMsg?.role,
        hasImage: /"(image|image_url|inlineData)"|Read image file/i.test(JSON.stringify(messages.slice(-3))),
        text: text(lastMsg).slice(-240),
        step: said,
        call,
      }) + "\n",
    )
    await sleep(220)

    const id = `call_${messages.length}`
    const calls = call && [
      { index: 0, id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.input) } },
    ]
    const base = { id: "x", created: 1, model: body.model ?? "local" }
    const used = {
      prompt_tokens: usage.input,
      completion_tokens: usage.output,
      total_tokens: usage.input + usage.output,
    }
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
              message: { role: "assistant", content: said.say ?? "", ...(calls && { tool_calls: calls }) },
              finish_reason: finish,
            },
          ],
          usage: used,
        }),
      )
      return
    }
    response.writeHead(200, { "content-type": "text/event-stream" })
    const line = (delta, reason = null, more = {}) =>
      response.write(
        `data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: reason }], ...more })}\n\n`,
      )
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
