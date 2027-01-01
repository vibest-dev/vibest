// Fast scripted OpenAI-compatible model for Round 46 phone + terminal team walk (vinyl record store).
import fs from "node:fs"
import http from "node:http"

const LOG = process.env.MODEL_LOG ?? "/tmp/model.log"
const PORT = Number(process.env.MODEL_PORT ?? 8931)

const FORM_CRATE = `<a2ui>
surface("main")
$/note = ""
root = Column([
  Text("We pulled 48 Blue Note and Prestige LPs for the front crate. Should we open the New Year sale with Japanese pressings or original US mono cuts?"),
  TextField("Crate note", $/note, placeholder="e.g. keep mint sleeves behind the counter", variant="longText"),
  Row([
    Button(Text("Japanese pressings"), action=Event("reply", userMessage=formatString("Feature Japanese pressings. Note: \${/note}"))),
    Button(Text("Original US mono"), "primary", action=Event("reply", userMessage=formatString("Feature original US mono. Note: \${/note}")))
  ])
])
</a2ui>`

const FORM_SOUND = `<a2ui>
surface("main")
$/note = ""
root = Column([
  Text("For the evening listening room, should we run two Technics booths with headphones or one open-speaker lounge deck?"),
  TextField("Sound note", $/note, placeholder="e.g. warm up the tube amp 20 min early", variant="longText"),
  Row([
    Button(Text("Open lounge deck"), action=Event("reply", userMessage=formatString("Use open lounge deck. Note: \${/note}"))),
    Button(Text("Two headphone booths"), "primary", action=Event("reply", userMessage=formatString("Use two headphone booths. Note: \${/note}")))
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
    if (/Split the New Year vinyl sale prep/i.test(u)) {
      if (/issues_ready/.test(t)) {
        return {
          shell: 'vibest run --harness pi --title "Crate Picker" --issue 1 -- "Sort the New Year jazz and soul crate and ask which pressings to feature." | tee /tmp/shop-crate.json',
          words: "Start Crate Picker agent",
        }
      }
      if (/Sort the New Year jazz|"sessionId":/.test(t) && !/Sound Desk/.test(t) && !/sound_done/.test(t)) {
        return {
          shell:
            'vibest run --harness pi --title "Sound Desk" --issue 2 --with "$(grep -oE \'ses_[0-9A-Za-z]{26}\' /tmp/shop-crate.json | head -n1)" -- "Set up the evening listening room stations and ask which playback layout to use." | tee /tmp/shop-sound.json && ' +
            'CRATE_ID=$(grep -oE "ses_[0-9A-Za-z]{26}" /tmp/shop-crate.json | head -n1) && ' +
            'SOUND_ID=$(grep -oE "ses_[0-9A-Za-z]{26}" /tmp/shop-sound.json | head -n1) && ' +
            'echo "$CRATE_ID" > /tmp/shop-crate && echo "$SOUND_ID" > /tmp/shop-sound && ' +
            'vibest issue update 3 --add-session "$CRATE_ID" --add-session "$SOUND_ID" > /dev/null && ' +
            'vibest automation create "Bin restock check" "Check front jazz crate stock." --at "in 18 minutes" --session "$CRATE_ID" > /dev/null && ' +
            'echo "sound_done crate=$CRATE_ID sound=$SOUND_ID"',
          words: "Start Sound Desk agent and schedule Bin restock check",
        }
      }
      return { say: "Created I-1, I-2, and I-3, started Crate Picker and Sound Desk with direct peer link, and scheduled Bin restock check." }
    }
    if (/Sort the New Year jazz/i.test(u)) {
      return { say: "Opened a crate selection question in Attention. Waiting on your choice." }
    }
    if (/Set up the evening listening room/i.test(u)) {
      return { say: "Opened a listening layout question in Attention. Waiting on your choice." }
    }
    if (/Feature original US mono|Feature Japanese pressings/i.test(u)) {
      return { say: "Saved the original US mono lineup in crates.txt, moved I-1 to in review, and handed off to Sound Desk." }
    }
    if (/Crate Picker confirmed/i.test(u)) {
      return { say: "Updated listening.txt with the US mono showcase set, moved I-2 to in review, and reported back to Floor Lead." }
    }
    if (/Use two headphone booths|Use open lounge deck/i.test(u)) {
      return { say: "Recorded two headphone booths in listening.txt." }
    }
    if (/Cross-check crate tags and listening sheet/i.test(u)) {
      return { say: "Cross-check passed: crates.txt and listening.txt both match the New Year US mono night." }
    }
    if (/Check turntable needles/i.test(u)) {
      return { say: "Checked both Technics 1200 needles: tracking force at 2.0g, clean stylus on both decks." }
    }
    if (/Also check slipmats/i.test(u)) {
      return { say: "Both felt slipmats are brushed and seated flat on the platters." }
    }
    return { say: "Done." }
  }

  // 1. Floor Lead splits work into Crate Picker (I-1) + Sound Desk (I-2 --with Crate Picker) + shared I-3
  if (/Split the New Year vinyl sale prep/i.test(u)) {
    const shell = [
      'vibest issue create "Pick featured New Year jazz and soul crate" --status in_progress > /dev/null',
      'vibest issue create "Configure evening listening stations and playlist" --status in_progress > /dev/null',
      'vibest issue create "Sign off New Year sale and listening night" --status todo > /dev/null',
      'vibest issue update 3 --add-session "$VIBEST_SESSION_ID" > /dev/null',
      'echo "issues_ready"',
    ].join(" && ")
    return { shell, words: "Create issues I-1, I-2, and I-3" }
  }

  // 2. Crate Picker opens Attention form
  if (/Sort the New Year jazz/i.test(u)) {
    const shell = `cat > /tmp/crate-form.a2ui <<'EOF'\n${FORM_CRATE}\nEOF\nvibest attention open "Which pressings should lead the front crate?" --issue 1 --ui /tmp/crate-form.a2ui`
    return { shell, words: "Open front crate question in Attention" }
  }

  // 3. Sound Desk opens Attention form
  if (/Set up the evening listening room/i.test(u)) {
    const shell = `cat > /tmp/sound-form.a2ui <<'EOF'\n${FORM_SOUND}\nEOF\nvibest attention open "Which setup for the evening listening room?" --issue 2 --ui /tmp/sound-form.a2ui`
    return { shell, words: "Open listening room layout question in Attention" }
  }

  // 4. Crate Picker receives phone answer -> writes crates.txt -> moves I-1 to in_review -> hands off to Sound Desk
  if (/Feature original US mono|Feature Japanese pressings/i.test(u)) {
    const noteMatch = /Note:\s*(.+)/i.exec(u)
    const note = noteMatch ? noteMatch[1].trim() : "standard display"
    const safeNote = note.replaceAll("'", "'\\''")
    const shell = [
      "set -euo pipefail",
      `printf 'Featured: Original US mono\\nNote: %s\\n' '${safeNote}' > crates.txt`,
      'vibest issue update 1 --status in_review > /dev/null',
      'SOUND_ID=$(cat /tmp/shop-sound)',
      'vibest send "$SOUND_ID" -- "Crate Picker confirmed original US mono pressings. Please update listening.txt, move I-2 to in review, and report back to Floor Lead."',
    ].join("\n")
    return { shell, words: "Save crates.txt, move I-1 to in review, and hand off to Sound Desk" }
  }

  // 5. Sound Desk receives Crate Picker peer message -> writes listening.txt -> moves I-2 to in_review -> reports to Floor Lead
  if (/Crate Picker confirmed/i.test(u)) {
    const shell = [
      "set -euo pipefail",
      "printf 'Showcase: Blue Note US mono (1958-64) — $45 avg\\nPrestige Soul Jazz — $32 avg\\n' > listening.txt",
      'vibest issue update 2 --status in_review > /dev/null',
      'LEAD_ID=$(cat /tmp/shop-lead)',
      'vibest send "$LEAD_ID" -- "Handoff complete: Crate Picker logged US mono in crates.txt (I-1 in review) and Sound Desk updated listening.txt (I-2 in review)."',
    ].join("\n")
    return { shell, words: "Write listening.txt, move I-2 to in review, and report to Floor Lead" }
  }

  // 6. Sound Desk gets listening layout answer from phone
  if (/Use two headphone booths|Use open lounge deck/i.test(u)) {
    const shell = "printf 'Layout: two headphone booths\\n' >> listening.txt"
    return { shell, words: "Record listening booth layout in listening.txt" }
  }

  // 7. Floor Lead receives Sound Desk handoff report
  if (/Handoff complete:/i.test(u)) {
    return { say: "Received Sound Desk's handoff report: both I-1 (Crate Picker) and I-2 (Sound Desk) are now in review." }
  }

  // 8. Floor Lead receives scheduled automation
  if (/Cross-check crate tags and listening sheet/i.test(u)) {
    const shell = 'vibest issue ls > /dev/null && echo "cross-check-ok"'
    return { shell, words: "Verify crate tags and listening sheet" }
  }

  // 9. Floor Lead runs a slow 12s step so phone can verify folded running steps (#2121) + waiting message pill (#2125)
  if (/Check turntable needles/i.test(u)) {
    const shell = 'sleep 12 && echo "needles-ok"'
    return { shell, words: "Check Technics 1200 turntable needles" }
  }

  if (/Also check slipmats/i.test(u)) {
    const shell = 'echo "slipmats-ok"'
    return { shell, words: "Check felt slipmats on both decks" }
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
    const step = side ? { say: "Floor Lead" } : decide(messages)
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
