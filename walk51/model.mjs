// Scripted local model for Round 51 away-from-the-desk walk (Mateo's workshop & rides).
import fs from "node:fs"
import http from "node:http"

const LOG = process.env.MODEL_LOG ?? "/tmp/model.log"
const PORT = Number(process.env.MODEL_PORT ?? 8931)

const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"

const CUTOFF_FORM = `<a2ui>
surface("main")
$/words = ""
root = Column([
  Text("The bench calendar says 15:30 and the flyer says 14:00. Which Saturday brake clinic cutoff should we post?"),
  TextField("Notes for Front Desk", $/words, variant="longText"),
  Row([
    Button(Text("14:00"), "primary", action=Event("reply", userMessage="Use 14:00 for Saturday clinic")),
    Button(Text("15:30"), action=Event("reply", userMessage="Keep 15:30 for Saturday clinic"))
  ])
])
</a2ui>`

const TUBES_FORM = `<a2ui>
surface("main")
$/words = ""
root = Column([
  Text("Distributor asked whether to ship 20 presta inner tubes for Saturday morning instead of 10."),
  TextField("Notes for Parts", $/words, variant="longText"),
  Row([
    Button(Text("Order 20 tubes"), "primary", action=Event("reply", userMessage="Approve 20 inner tubes")),
    Button(Text("Keep 10 tubes"), action=Event("reply", userMessage="Keep 10 inner tubes"))
  ])
])
</a2ui>`

const CLINIC_DRAFT = `# Saturday Brake Clinic

- Hydraulic bleed stations: bays 1 and 2
- Cable & pad swaps: bays 3 and 4
- Free safety check for youth bikes

## Cutoff

- Counter clinic cutoff: pending confirmation (I-1)
`

const CLINIC_WITH_GATE2 = `# Saturday Brake Clinic

- Hydraulic bleed stations: bays 1 and 2
- Cable & pad swaps: bays 3 and 4
- Free safety check for youth bikes

## Cutoff

- Counter clinic cutoff: 14:00 at Gate 2 (verified from bench board photo)
`

const SEALANT_MD = `# Tubeless Sealant Guide (I-2)

- Gravel 40–45 mm tires: 60 ml sealant per wheel.
- Trail 2.4 in tires: 90 ml sealant per wheel.
- Top up every 3 months before wet rides.
`

const ROUTE_MD = `# Sunday Gravel Ride

- Rollout: 07:30 from North Bridge trailhead
- Distance: 58 km loop via Pine Ridge (verified from route card photo)
- Carry spare quick-link and 28–45 mm tube.
`

const ASKS = [
  [
    /Check bike rack bolts/i,
    [{ say: "All six repair stand bolts are torqued and the bench floor is clear for Saturday." }],
  ],
  [
    /Check spare gravel tires/i,
    [{ say: "Checked the tire wall: 8 pairs of 42mm gravel tires are ready for Saturday." }],
  ],
  [
    /Lead Saturday workshop prep/i,
    [
      {
        shell: 'vibest run --harness pi --title "Rack Audit" -- "Check bike rack bolts and report status."',
        words: "Start Rack Audit colleague",
      },
      {
        shell:
          'vibest run --harness pi --title "Front Desk" --issue 1 -- "Update clinic.md for Saturday and ask Mateo which brake clinic cutoff to post."',
        words: "Start Front Desk colleague on I-1",
      },
      {
        shell: 'vibest run --harness pi --title Parts -- "Confirm Saturday inner tube order with Mateo in Attention."',
        words: "Start Parts colleague",
      },
      {
        say: "Front Desk updated clinic.md and asked about the Saturday cutoff on I-1, Parts asked about the inner tube order, and Rack Audit finished its check. Send a photo of the bench board here when you are ready.",
      },
    ],
  ],
  [
    /Update clinic\.md for Saturday/i,
    [
      {
        write: ["clinic.md", CLINIC_DRAFT],
        words: "Draft Saturday clinic schedule in clinic.md",
      },
      {
        shell: `printf %s ${quote(CUTOFF_FORM)} > /tmp/cutoff-form.a2ui && vibest attention open 'Which Saturday brake clinic cutoff should we post?' --issue 1 --ui /tmp/cutoff-form.a2ui`,
        words: "Ask Mateo for Saturday clinic cutoff on I-1",
      },
      {
        say: "Drafted clinic.md and asked in Attention on I-1 whether to post 14:00 or 15:30.",
      },
    ],
  ],
  [
    /Confirm Saturday inner tube order/i,
    [
      {
        shell: `printf %s ${quote(TUBES_FORM)} > /tmp/tubes-form.a2ui && vibest attention open 'Order 20 inner tubes for Saturday?' --ui /tmp/tubes-form.a2ui`,
        words: "Ask Mateo to confirm Saturday inner tube order",
      },
      {
        say: "Asked in Attention whether to order 20 presta inner tubes for Saturday.",
      },
    ],
  ],
  [
    /Approve 20 inner tubes|Keep 10 inner tubes/i,
    [
      {
        shell: 'printf "20 tubes (deliver by 08:30)\\n" > tubes.txt',
        words: "Record Saturday inner tube order",
      },
      {
        say: "Confirmed 20 presta inner tubes with the distributor and logged it in tubes.txt.",
      },
    ],
  ],
  [
    /Use 14:00 for Saturday clinic/i,
    [
      {
        shell:
          'printf "14:00 (Gate 2)\\n" > cutoff.txt && vibest send "$(cat /tmp/workshop-lead)" -- "Front Desk confirmed 14:00 brake clinic cutoff with Gate 2 note and saved cutoff.txt for I-1. Ready to update clinic.md when your bench board photo arrives."',
        words: "Save 14:00 cutoff and tell Weekend Bench",
      },
      {
        say: "Saved 14:00 to cutoff.txt and sent the update to Weekend Bench.",
      },
    ],
  ],
  [
    /Front Desk confirmed 14:00 brake clinic cutoff/i,
    [
      {
        say: "Got Front Desk's 14:00 Gate 2 confirmation from cutoff.txt. Ready for your bench board photo whenever you send it.",
      },
    ],
  ],
  [
    /bench board photo|save rack-map\.png/i,
    [
      {
        photo: true,
        slowCmd: "sleep 6 && cp /tmp/rack-map.png rack-map.png",
        slowWords: "Prepare rack-map.png and inspect bench board",
        write: ["clinic.md", CLINIC_WITH_GATE2],
        words: "Update clinic.md with Gate 2 cutoff from bench board photo",
      },
    ],
  ],
  [
    /Tubeless sealant guide|sealant\.md/i,
    [
      {
        write: ["sealant.md", SEALANT_MD],
        words: "Write tubeless sealant guide in sealant.md",
      },
      {
        say: "Wrote the tubeless sealant dosage guide to sealant.md for I-2.",
      },
    ],
  ],
  [
    /portrait route card|route\.md/i,
    [
      {
        photo: true,
        write: ["route.md", ROUTE_MD],
        words: "Write Sunday gravel route notes in route.md",
      },
    ],
  ],
  [
    /Checking in from the train/i,
    [{ say: "Standing by on Weekend Bench — go ahead and answer Front Desk when ready." }],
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
    const s = steps[0]
    const file = /<attachment>(.+?)<\/attachment>/.exec(text(all[at]))?.[1]
    const plan = []
    if (file) plan.push({ read: file, words: "Inspect attached photo" })
    if (s.slowCmd) plan.push({ shell: s.slowCmd, words: s.slowWords })
    if (s.write) plan.push({ write: s.write, words: s.words })
    if (done < plan.length) return plan[done]
    const sawImage = /"(image|image_url|inlineData)"|Read image file/i.test(JSON.stringify(all.slice(at)))
    const target = s.write?.[0] ?? "the file"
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
    const step = side ? { say: "Weekend Bench" } : next(messages)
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
