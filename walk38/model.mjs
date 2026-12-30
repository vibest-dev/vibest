// Fast scripted OpenAI-compatible model for Round 38 phone + terminal team walk.
import fs from "node:fs"
import http from "node:http"

const LOG = process.env.MODEL_LOG ?? "/tmp/model.log"
const PORT = Number(process.env.MODEL_PORT ?? 8931)

const FORM_KILN = `<a2ui>
surface("main")
$/note = ""
root = Column([
  Text("The stoneware clay body fires cleanly at Cone 5 (1196 C) or Cone 6 (1222 C). Which firing cone should I load for the weekend batch?"),
  TextField("Your note", $/note, placeholder="e.g. hold 15 min at peak", variant="longText"),
  Row([
    Button(Text("Cone 5 (1196 C)"), action=Event("reply", userMessage=formatString("Fire at Cone 5 (1196 C). Note: \${/note}"))),
    Button(Text("Cone 6 (1222 C)"), "primary", action=Event("reply", userMessage=formatString("Fire at Cone 6 (1222 C). Note: \${/note}")))
  ])
])
</a2ui>`

const FORM_DISPLAY = `<a2ui>
surface("main")
$/note = ""
root = Column([
  Text("Should we arrange the stoneware bowls across two long tables or a center island display?"),
  TextField("Layout note", $/note, placeholder="e.g. leave front aisle wide", variant="longText"),
  Row([
    Button(Text("Island display"), action=Event("reply", userMessage=formatString("Use island display. Note: \${/note}"))),
    Button(Text("Two long tables"), "primary", action=Event("reply", userMessage=formatString("Use two long tables. Note: \${/note}")))
  ])
])
</a2ui>`

const textOf = (m) => {
  if (!m) return ""
  if (typeof m.content === "string") return m.content
  if (Array.isArray(m.content)) {
    return m.content
      .map((p) => (typeof p === "string" ? p : p?.text ?? ""))
      .join("\n")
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
  if (step.shell !== undefined) {
    const tool = able.find((t) => command(t) && /^(bash|shell|run_)/i.test(t.name)) ?? able.find(command)
    return tool && { name: tool.name, input: filled(tool, { [command(tool)]: step.shell }, step.words) }
  }
  return undefined
}

const decide = (messages) => {
  const last = messages.at(-1)
  const lastUser = [...messages].reverse().find((m) => m.role === "user")
  const u = textOf(lastUser)

  if (last?.role === "tool") {
    const t = textOf(last)
    if (/Split the January open-studio prep/i.test(u)) {
      if (/issues_ready/.test(t)) {
        return {
          shell: 'vibest run --harness pi --title Kiln --issue 1 -- "Prepare the weekend stoneware firing schedule and ask which cone to load." | tee /tmp/shop-kiln.json',
          words: "Start Kiln agent",
        }
      }
      if (/Prepare the weekend stoneware firing|"sessionId":/.test(t) && !/Display Desk/.test(t) && !/display_done/.test(t)) {
        return {
          shell:
            'vibest run --harness pi --title "Display Desk" --issue 2 --with "$(grep -oE \'ses_[0-9A-Za-z]{26}\' /tmp/shop-kiln.json | head -n1)" -- "Prepare shelf price cards for the stoneware bowls and ask which table layout to use." | tee /tmp/shop-display.json && ' +
            'KILN_ID=$(grep -oE "ses_[0-9A-Za-z]{26}" /tmp/shop-kiln.json | head -n1) && ' +
            'DISP_ID=$(grep -oE "ses_[0-9A-Za-z]{26}" /tmp/shop-display.json | head -n1) && ' +
            'echo "$KILN_ID" > /tmp/shop-kiln && echo "$DISP_ID" > /tmp/shop-display && ' +
            'vibest issue update 3 --add-session "$KILN_ID" --add-session "$DISP_ID" > /dev/null && ' +
            'vibest automation create "Kiln temp check" "Check cone 6 soak temperature." --at "in 18 minutes" --send-to "$KILN_ID" > /dev/null && ' +
            'echo "display_done kiln=$KILN_ID display=$DISP_ID"',
          words: "Start Display Desk agent and schedule Kiln temp check",
        }
      }
      return { say: "Created I-1, I-2, and I-3, started Kiln and Display Desk with direct peer link, and scheduled Kiln temp check." }
    }
    if (/Prepare the weekend stoneware firing/i.test(u)) {
      return { say: "Opened a firing cone question in Attention. Waiting on your choice." }
    }
    if (/Prepare shelf price cards/i.test(u)) {
      return { say: "Opened a table layout question in Attention. Waiting on your choice." }
    }
    if (/Fire at Cone/i.test(u)) {
      return { say: "Saved the Cone 6 firing schedule in glaze.txt, moved I-1 to in review, and handed off to Display Desk." }
    }
    if (/Kiln confirmed Cone/i.test(u)) {
      return { say: "Updated prices.txt with Cone 6 stoneware labels, moved I-2 to in review, and reported back to Studio Lead." }
    }
    if (/Use two long tables|Use island display/i.test(u)) {
      return { say: "Recorded the two long tables floor layout in prices.txt." }
    }
    if (/Cross-check glaze and price cards/i.test(u)) {
      return { say: "Cross-check passed: glaze.txt and prices.txt both match the Cone 6 open-studio lineup." }
    }
    return { say: "Done." }
  }

  // 1. Studio Lead splits work into Kiln (unquoted --title Kiln) + Display Desk (quoted --title "Display Desk" --with)
  if (/Split the January open-studio prep/i.test(u)) {
    const shell = [
      'vibest issue create "Confirm stoneware glaze cone and firing curve" --status in_progress > /dev/null',
      'vibest issue create "Prepare open-studio shelf price cards" --status in_progress > /dev/null',
      'vibest issue create "Sign off January open-studio checklist" --status todo > /dev/null',
      'vibest issue update 3 --add-session "$VIBEST_SESSION_ID" > /dev/null',
      'echo "issues_ready"',
    ].join(" && ")
    return { shell, words: "Create issues I-1, I-2, and I-3" }
  }

  // 2. Kiln opens Attention form
  if (/Prepare the weekend stoneware firing/i.test(u)) {
    const shell = `cat > /tmp/kiln-form.a2ui <<'EOF'\n${FORM_KILN}\nEOF\nvibest attention open "How hot for the weekend stoneware firing?" --issue 1 --ui /tmp/kiln-form.a2ui`
    return { shell, words: "Open kiln firing cone question in Attention" }
  }

  // 3. Display Desk opens Attention form
  if (/Prepare shelf price cards/i.test(u)) {
    const shell = `cat > /tmp/display-form.a2ui <<'EOF'\n${FORM_DISPLAY}\nEOF\nvibest attention open "Which table layout for the stoneware bowls?" --issue 2 --ui /tmp/display-form.a2ui`
    return { shell, words: "Open table layout question in Attention" }
  }

  // 4. Kiln gets user answer from phone -> writes glaze.txt -> moves I-1 to in_review -> messages Display Desk via --with
  if (/Fire at Cone/i.test(u)) {
    const noteMatch = /Note:\s*(.+)/i.exec(u)
    const note = noteMatch ? noteMatch[1].trim() : "standard ramp"
    const shell = [
      "set -euo pipefail",
      `printf "Cone 6 (1222 C)\\nNote: ${note.replaceAll('"', '\\"')}\\n" > glaze.txt`,
      'vibest issue update 1 --status in_review > /dev/null',
      'DISP_ID=$(cat /tmp/shop-display)',
      'vibest send "$DISP_ID" -- "Kiln confirmed Cone 6 (1222 C) with hold note. Please update prices.txt, move I-2 to in review, and report back to Studio Lead."',
    ].join("\n")
    return { shell, words: "Save glaze.txt, move I-1 to in review, and hand off to Display Desk" }
  }

  // 5. Display Desk gets Kiln's peer message -> writes prices.txt -> moves I-2 to in_review -> reports to Studio Lead
  if (/Kiln confirmed Cone/i.test(u)) {
    const shell = [
      "set -euo pipefail",
      'printf "Stoneware bowls (Cone 6): $28\\nMugs (Cone 6): $18\\n" > prices.txt',
      'vibest issue update 2 --status in_review > /dev/null',
      'LEAD_ID=$(cat /tmp/shop-lead)',
      'vibest send "$LEAD_ID" -- "Handoff complete: Kiln logged Cone 6 in glaze.txt (I-1 in review) and Display Desk updated prices.txt (I-2 in review)."',
    ].join("\n")
    return { shell, words: "Write prices.txt, move I-2 to in review, and report to Studio Lead" }
  }

  // 6. Display Desk gets table layout answer from phone
  if (/Use two long tables|Use island display/i.test(u)) {
    const shell = 'printf "Layout: two long tables\\n" >> prices.txt'
    return { shell, words: "Record table layout in prices.txt" }
  }

  // 7. Studio Lead receives Display Desk's handoff report
  if (/Handoff complete:/i.test(u)) {
    return { say: "Received Display Desk's handoff report: both I-1 (Kiln) and I-2 (Display Desk) are now in review." }
  }

  // 8. Studio Lead receives scheduled automation
  if (/Cross-check glaze and price cards/i.test(u)) {
    const shell = 'vibest issue ls > /dev/null && echo "cross-check-ok"'
    return { shell, words: "Verify glaze and price card readiness" }
  }

  return { say: "ok" }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const usage = { prompt_tokens: 1400, completion_tokens: 32, total_tokens: 1432 }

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
    const step = side ? { say: "Studio Lead" } : decide(messages)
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
    const line = (delta, reason = null, more = {}) =>
      response.write(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: reason }], ...more })}\n\n`)
    line({ role: "assistant", content: "" })
    if (said.say) line({ content: said.say })
    if (calls) line({ tool_calls: calls })
    line({}, finish, { usage })
    response.end("data: [DONE]\n\n")
  })
  .listen(PORT, "127.0.0.1", () => console.log(`model on 127.0.0.1:${PORT}`))
