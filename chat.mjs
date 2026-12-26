// The chat of each program from the first message to the last, as a person uses it. Writes a table of what works.
import { execFileSync } from "node:child_process"
import fs from "node:fs"

import {
  by,
  enter,
  has,
  hasWords,
  input,
  keyed,
  line,
  nodes,
  openTab,
  OUT,
  pic,
  say,
  sleep,
  startPage,
  tap,
  type,
  until,
} from "./hand.mjs"

const act = (name, session, text = "") =>
  fetch("http://127.0.0.1:8931/do?" + new URLSearchParams({ act: name, session, text })).then((r) => r.json())
const model = () =>
  fs
    .readFileSync(OUT + "/model.log", "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
const said = (n) => (n.name ?? "") + " " + (n.value ?? "")
const WHOLE = process.platform === "darwin" ? { logo: true } : { cmd: true }
const clear = async () => {
  await input({ type: "key", name: "a", ...WHOLE })
  await input({ type: "key", name: "Backspace" })
}
const COMPACT = {
  claude: "/compact let the service fail",
  pi: "/compact",
  opencode: "/compact the plan",
  grok: "/compact",
  agy: "/compact",
}
const table = {}

for (const [harness, session] of Object.entries(by)) {
  console.log("\n################ " + harness)
  let pane = await openTab(session)
  const mark = (what, ok, note = "") => {
    ;(table[what] ??= {})[harness] = (ok === undefined ? "–" : ok ? "works" : "FAULT") + (note ? " (" + note + ")" : "")
    console.log("  >>", what + ":", table[what][harness])
  }
  const shot = (name) => pic(harness + "-" + name)
  const field = () => nodes().find((n) => n.role === "multiline-text-input")?.value ?? ""
  const narrow = async () => {
    if (!has(nodes(), /^panel-edge/)) await input({ menu: "panel.toggle" })
    await sleep(800)
    await input({ type: "drag", key: "panel-edge", dx: -900 })
    await sleep(1500)
    // The open tab, the words and the buttons must stand in the pane.
    const all = nodes()
    const [left, , wide] = all.find((n) => n.key === "pane-" + pane)?.bounds ?? [0, 0, 0]
    const wanted = (n) => n.key === "tab-" + pane || /^chat-(to-terminal|now|back|frame|runs|button)-/.test(n.key ?? "")
    const outside = all.filter(
      (n) => n.bounds && wanted(n) && (n.bounds[0] < left || n.bounds[0] + n.bounds[2] > left + wide),
    )
    const names = outside.map((n) => n.key.slice(0, 20) + " " + n.bounds.map(Math.round))
    console.log("  the pane:", left, wide, "| outside of it:", names.join(" ; ") || "nothing")
  }
  const widen = async () => {
    await input({ type: "drag", key: "panel-edge", dx: 900 })
    await sleep(600)
    await input({ menu: "panel.toggle" })
    await sleep(1000)
  }
  const ask = async (text) => {
    await tap("chat-field-" + pane)
    await type(text)
    await enter()
  }
  // What the scripted model answers to words it does not know.
  const understood = (text) => hasWords(new RegExp("Understood: .{0,3}" + text))
  const sees = async (test, seconds, what) => test(await until(test, seconds, what))
  const rests = () => until((all) => !has(all, new RegExp("^chat-now-" + pane)), 60, "that it rests")
  // How often each text stands in the window and how many messages wait, each time that changes: nothing may stand twice,
  // go away for a moment, or wait on after the agent has it.
  const frames = async (texts, seconds, isOver) => {
    const seen = []
    let over
    for (
      const from = Date.now();
      Date.now() - from < seconds * 1000 && !(over && Date.now() - over > 4000);
      await sleep(20)
    ) {
      const all = nodes()
      const now = texts.map((text) => all.filter((n) => said(n).trim().startsWith(text)).length)
      now.push(all.filter((n) => /^chat-back-\d+$/.test(n.key ?? "")).length)
      if (seen.at(-1)?.slice(1).join() !== now.join()) seen.push([Date.now() - from, ...now])
      if (isOver(all)) over ??= Date.now()
    }
    console.log("  each time it changes, ms |", texts.join(" | "), "| waiting messages")
    seen.forEach((row) => console.log("   ", row.join(" | ")))
  }
  const part = async (name, run) => {
    console.log("\n===== " + name)
    try {
      await run()
    } catch (error) {
      mark(name, false, "the walk itself broke: " + String(error.message).slice(0, 120))
    }
    await rests()
  }

  await part("Terminal and Chat", async () => {
    await tap("pane-terminal-" + pane)
    await sleep(2500)
    await shot("terminal")
    const isTerminal = !has(nodes(), /^chat-field-/)
    await tap("pane-chat-" + pane)
    mark("Terminal and Chat", isTerminal && (await sees((all) => has(all, /^chat-field-/), 10, "the chat")))
    await sleep(1000)
    await shot("chat")
  })

  await part("Send", async () => {
    await ask("Good morning to the shop")
    await shot("sent")
    mark("Send", await sees(understood("Good morning"), 40, "the answer"))
    await rests()
    await shot("answered")
  })

  // Sent from elsewhere, as in the walk before, so that the numbers can be compared.
  await part("One message, one step, one answer", async () => {
    await sleep(5000)
    const from = Date.now()
    await act("say", session, "Take one step")
    await frames(["Take one step", "One step is done"], 40, hasWords(/One step is done/))
    line(from, Date.now())
    mark(
      "One message, one step, one answer",
      hasWords(/One step is done/)(nodes()),
      "what went over the line: see the log",
    )
  })

  await part("Send while it works, then Send now", async () => {
    await ask("Do the work")
    await until(hasWords(/all\.js|Run all tests/), 60, "the command that takes a while")
    await type("Also look at the payment")
    await enter()
    await until((all) => has(all, /^chat-now-\d+$/), 5, "Send now")
    await shot("waits")
    const now = keyed(/^chat-now-\d+$/)
    if (now) await tap(now.key)
    await shot("sent-now")
    const answered = await sees(understood("Also look"), 40, "the answer to it")
    mark("Send while it works, then Send now", now && answered, now ? "" : "no Send now")
    await rests()
    await sleep(2000)
    await shot("sent-now-answered")
    const times = nodes().filter((n) => /^Also look at the payment/.test(said(n))).length
    console.log("  the message stands in the window", times, "times")
  })

  await part("Send while it works, taken after the turn", async () => {
    await ask("Do the work")
    await until(hasWords(/all\.js|Run all tests/), 60, "the command that takes a while")
    await type("Then water the pots")
    await enter()
    await sleep(1000)
    await shot("queued")
    await frames(["Then water the pots", "The work is done", 'Understood: "Then water'], 60, understood("Then water"))
    mark("Send while it works, taken after the turn", understood("Then water")(nodes()))
    await rests()
    await shot("queued-answered")
  })

  await part("Take back", async () => {
    await ask("Write a long answer")
    await sleep(4000)
    await type("This one goes back")
    await enter()
    await until((all) => has(all, /^chat-back-\d+$/), 5, "Take back")
    const back = keyed(/^chat-back-\d+$/)
    if (back) await tap(back.key)
    await sleep(800)
    await shot("taken-back")
    mark("Take back", back && /This one goes back/.test(field()), "the field: " + field())
    // Sent again, it waits while the person stops the agent.
    await enter()
    await until((all) => has(all, /^chat-back-\d+$/), 5, "the message that waits")
    await shot("before-stop")
    await tap("chat-button-" + pane)
    const stopped = await sees(hasWords(/Stopped/), 20, "that it stopped")
    await sleep(1500)
    await shot("stopped")
    mark("Stop", stopped, "the waiting message is in the field: " + /This one goes back/.test(field()))
    await rests()
    if (field()) await enter()
    else await ask("Good after the stop")
    mark(
      "Send after Stop",
      await sees(hasWords(/Understood: .{0,3}(This one|Good after)/), 40, "an answer after the stop"),
    )
  })

  await part("Question", async () => {
    const terminal = (all) => has(all, /^chat-to-terminal-/)
    const card = (all) => has(all, /^chat-choice-1-/)
    await ask("Ask me a question")
    const all = await until((all) => terminal(all) || card(all), 40, "the question")
    await sleep(1000)
    await shot("asks")
    if (card(all)) {
      await tap("chat-choice-1-" + pane)
      await shot("asks-chosen")
      await tap("chat-next-" + pane)
      mark("Question", await sees(hasWords(/Thank you, I go on/), 40, "the answer after it"), "in the window")
      await rests()
      await shot("asks-answered")
      if (harness === "pi") return
      await ask("Ask me a question")
      await until(card, 40, "the second question")
      await sleep(1000)
      await type("On the invoice")
      await shot("asks-own-words")
      await enter()
      await until((all) => !card(all), 20, "that the question is closed")
      await rests()
      await sleep(1500)
      await shot("asks-own-words-answered")
      mark("Question, own words", hasWords(/· On the invoice/)(nodes()))
      return
    }
    if (!terminal(all)) return mark("Question", false, "neither a card nor a way to the terminal")
    await narrow()
    await shot("asks-narrow")
    await widen()
    const from = Date.now()
    await tap("chat-to-terminal-" + pane)
    await sleep(2500)
    await shot("asks-in-terminal")
    const goesOn = ({ at, step }) => Date.parse(at) > from && /Thank you, I go on/.test(step?.say ?? "")
    for (let n = 0; n < 3 && !model().some(goesOn); n++) {
      await enter()
      await sleep(3000)
    }
    await shot("asks-terminal-answered")
    await tap("pane-chat-" + pane)
    mark("Question", await sees(hasWords(/Thank you, I go on/), 40, "the answer after it"), "in its terminal")
    await shot("asks-answered")
  })

  await part("Permission", async () => {
    const card = (all) => has(all, /^chat-option-/)
    await ask("Ask for permission")
    const open = (all) => card(all) || has(all, /^chat-to-terminal-/) || hasWords(/The build folder is there/)(all)
    const all = await until(open, 40, "the permission")
    await sleep(800)
    await shot("permission")
    if (has(all, /^chat-to-terminal-/)) {
      await tap("chat-to-terminal-" + pane)
      await sleep(2500)
      await shot("permission-in-terminal")
      await enter()
      await sleep(2500)
      await shot("permission-terminal-answered")
      await tap("pane-chat-" + pane)
      return mark("Permission", await sees(hasWords(/The build folder is there/), 40, "the end"), "in its terminal")
    }
    if (!card(all)) return mark("Permission", undefined, "asks for none")
    say(nodes(), /^chat-option-/)
    await tap(keyed(/^chat-option-/).key)
    const done = await sees(hasWords(/The build folder is there/), 40, "the end of the command")
    mark("Permission", done && fs.existsSync(process.env.HOME + "/shop/build/stamp.txt"))
    await rests()
    await shot("permission-given")
    if (harness !== "claude") return
    await ask("Change a file")
    await until(card, 40, "the second permission")
    await sleep(800)
    await type("Write it into docs instead")
    await shot("permission-refused-with-words")
    await enter()
    await until((all) => !card(all), 20, "that the permission is closed")
    await rests()
    await sleep(1500)
    await shot("permission-refused")
    const find = 'grep -rhoF -- "$1" "$HOME/.claude/projects" | wc -l'
    const heard =
      Number(execFileSync("bash", ["-c", find, "_", "Write it into docs instead"], { encoding: "utf8" })) > 0
    mark("Permission, No with words", heard && !fs.existsSync(process.env.HOME + "/shop/notes.md"))
  })

  if (harness === "claude")
    await part("Plan", async () => {
      await act("planMode", session)
      await ask("Plan the change")
      await until((all) => has(all, /^chat-read-plan-/), 60, "the plan")
      await sleep(1000)
      await shot("plan")
      say(nodes(), /^chat-(option|read-plan)-/)
      await tap("chat-read-plan-" + pane)
      await sleep(1000)
      await shot("plan-read")
      if (has(nodes(), /^chat-plan-close$/)) await tap("chat-plan-close")
      await tap(keyed(/^chat-option-/).key)
      mark("Plan", await sees(hasWords(/The plan is agreed/), 60, "the end of the plan"))
      await shot("plan-agreed")
    })

  await part("Model", async () => {
    if (!keyed(/^chat-runs-/)) {
      await shot("no-model-menu")
      return mark("Model", undefined, "says the model, no menu")
    }
    const which = async (text) => {
      await ask(text)
      await until(understood(text), 40, "the answer")
      await rests()
      return model().findLast(({ step }) => step?.say?.includes(text))?.model
    }
    const before = await which("Which model is it")
    await tap("chat-runs-" + pane)
    await shot("models")
    say(nodes(), /^chat-(run-|models)/)
    if (has(nodes(), /^chat-models$/)) {
      await tap("chat-models")
      await sleep(800)
      await type("large")
      await shot("models-searched")
      await enter()
    } else {
      const other = nodes().find((n) => /^chat-run-/.test(n.key ?? "") && /haiku|sonnet|large/i.test(n.name ?? ""))
      if (other) await tap(other.key)
      else return mark("Model", false, "no other model in the menu")
    }
    await sleep(5000)
    await shot("model-changed")
    const after = await which("And which model now")
    mark("Model", before !== after, before + " → " + after)
    await tap("chat-runs-" + pane)
    const effort = nodes().find((n) => /^chat-run-/.test(n.key ?? "") && /^low$/i.test(n.name ?? ""))
    if (!effort) {
      await input({ type: "key", name: "Escape" })
      return mark("Effort", undefined, "none in the menu")
    }
    await tap(effort.key)
    await sleep(4000)
    await shot("effort-changed")
    mark("Effort", /low/i.test(keyed(/^chat-runs-/)?.name ?? ""), keyed(/^chat-runs-/)?.name)
  })

  await part("Slash command", async () => {
    await tap("chat-field-" + pane)
    await type("/")
    await sleep(1500)
    await shot("commands")
    const listed = nodes().filter((n) => /^chat-commands-option-/.test(n.key ?? ""))
    console.log(
      "  commands:",
      listed.length,
      listed
        .slice(0, 40)
        .map((n) => n.name)
        .join(" / "),
    )
    if (listed.length === 0) {
      await clear()
      return mark("Slash command", undefined, "no list")
    }
    await type("again")
    await shot("command-typed")
    const from = Date.now()
    await enter()
    const done = () => model().some(({ at, step }) => Date.parse(at) > from && /One step is done/.test(step?.say ?? ""))
    mark("Slash command", await sees(() => done(), 40, "the end of the command"))
    await rests()
    await sleep(1500)
    await shot("command-done")
  })

  await part("A skill as a command", async () => {
    const skill = { claude: "/vibest:core", pi: "/skill:core", opencode: "/core" }[harness]
    if (!skill) return
    const from = Date.now()
    await ask(skill + " and say good evening")
    const taken = () => model().some(({ at }) => Date.parse(at) > from)
    mark("A skill as a command", await sees(() => taken(), 40, "that the agent reads it"), "see the picture")
    await rests()
    await sleep(1500)
    await shot("skill")
  })

  // The service refuses the request for ten seconds.
  await part("A turn that fails", async () => {
    // Other words than in flow.mjs: the model refuses the same ones only once.
    await ask("Let the service fail again for " + harness)
    await sleep(12_000)
    await rests()
    await shot("turn-failed")
    const why = nodes()
      .map(said)
      .filter((words) => /no room for this conversation/.test(words))
    mark("A turn that fails", why.length === 1, "its reason stands " + why.length + " times")
    await ask("Good again after the failure")
    mark("Send after a failure", await sees(understood("Good again"), 40, "the answer after it"))
    await rests()
    await shot("turn-after-failure")
  })

  await part("Slash command that fails", async () => {
    await ask(COMPACT[harness])
    await sleep(1500)
    await shot("command-fails")
    await sleep(8000)
    await rests()
    await shot("command-failed")
    const why = nodes()
      .map(said)
      .filter((words) => /compact|room for this|not enough|too small|does not take|fail/i.test(words))
    mark(
      "Slash command that fails",
      undefined,
      "see the picture: " + [...new Set(why)].slice(-4).join(" / ").slice(0, 300),
    )
    await clear()
    await ask("/usr/bin/env is missing")
    mark("Words that begin with a slash", await sees(hasWords(/Understood: .{0,3}\/usr/), 40, "the answer"))
    // The command stands where it was sent, above what was sent after it.
    const top = (words) => nodes().findLast((n) => n.bounds && (n.name ?? "").trim() === words)?.bounds[1]
    const [command, after] = [top(COMPACT[harness]), top("/usr/bin/env is missing")]
    mark("The command stays where it was sent", !(command > after), `${command} above ${after}`)
    if (!["claude", "pi", "opencode"].includes(harness)) return
    await rests()
    await ask("/model")
    await sleep(3000)
    await shot("command-of-the-terminal")
    console.log("  the field:", field())
    await clear()
  })

  await part("Picture and file", async () => {
    fs.writeFileSync(OUT + "/delivery.md", "# Delivery\n\nOn Tuesdays.\n")
    await input({ drop_files: { paths: [OUT + "/plant.png", OUT + "/delivery.md"], key: "chat-field-" + pane } })
    await shot("files-added")
    await ask("What is in the picture")
    const answer = await until(hasWords(/picture came with your message/i), 60, "the answer about the picture")
    await rests()
    await sleep(2500)
    await shot("files-sent")
    const kinds = ["picture", "file"].map((kind) => has(nodes(), new RegExp("^chat-" + kind + "-")))
    mark("Picture and file", hasWords(/A picture came with/)(answer) && kinds.every(Boolean), "shown: " + kinds)
  })

  // Where the words below the picture stand, against the picture, each time something changes.
  const follow = async (seconds) => {
    const seen = []
    for (const from = Date.now(); Date.now() - from < seconds * 1000; await sleep(40)) {
      const all = nodes()
      const frame = all.find((n) => /^chat-named-.*plants\.png$/.test(n.key ?? ""))
      const below = all.findLast((n) => n.bounds && /^The words below the picture/.test(n.name ?? ""))
      if (!frame) continue
      const now = [
        frame.role,
        frame.bounds.map(Math.round).join(),
        below ? Math.round(below.bounds[1] - frame.bounds[1]) : "?",
      ]
      if (seen.at(-1)?.slice(1).join() !== now.join()) seen.push([Date.now() - from, ...now])
    }
    seen.forEach(([at, role, bounds, below]) =>
      console.log("  ", at, "ms:", role, bounds, "| words below it at", below),
    )
    return new Set(seen.map(([, , , below]) => below).filter((below) => below !== "?"))
  }

  await part("Pictures the agent names", async () => {
    await ask("Show me the pictures")
    const places = await follow(12)
    await shot("named")
    const frame = keyed(/^chat-named-.*plants\.png$/)
    mark(
      "Pictures the agent names",
      frame?.role === "button",
      "places of the words below: " + ([...places].join() || "not read"),
    )
    if (frame) {
      await tap(frame.key)
      await sleep(1200)
      await shot("named-opened")
      await input({ type: "key", name: "Escape" })
    }
  })

  await part("Leave and come back", async () => {
    await tap("chat-field-" + pane)
    await type("A thought that is not done")
    await startPage()
    await sleep(1500)
    const tab = nodes().find((n) => (n.key ?? "").startsWith("tab-") && n.key.includes(session))
    if (tab) await tap(tab.key)
    await shot("back-at-once")
    const places = await follow(4)
    await shot("back")
    console.log("  places of the words below the picture:", [...places].join() || "not read")
    pane = await openTab(session)
    const all = nodes()
    const isThere = hasWords(/That is all of them/)(all)
    mark("Leave and come back", isThere && /A thought that is not done/.test(field()), "the field: " + field())
    await clear()
  })

  await part("Narrow and wide", async () => {
    await narrow()
    await shot("narrow")
    await ask("Do the work")
    await until(hasWords(/all\.js|Run all tests/), 60, "the command that takes a while")
    await type("A message that waits in a narrow pane, with more words than one line has room for")
    await enter()
    await sleep(1000)
    await shot("narrow-waits")
    const fits = nodes()
      .filter((n) => /^chat-(field|frame|button|now|back|message|runs)-/.test(n.key ?? "") && n.bounds)
      .map((n) => n.key.slice(0, 14) + " " + n.bounds.map(Math.round).join())
    console.log("  " + fits.join("\n  "))
    mark("Narrow and wide", await sees(understood("A message that waits"), 60, "the answer"))
    await rests()
    await shot("narrow-answered")
    await widen()
    await shot("wide")
  })
}

const who = Object.keys(by)
const rows = Object.entries(table).map(
  ([what, each]) => "| " + [what, ...who.map((h) => each[h] ?? "–")].join(" | ") + " |",
)
const text = ["| | " + who.join(" | ") + " |", "|" + " --- |".repeat(who.length + 1), ...rows].join("\n") + "\n"
fs.writeFileSync(OUT + "/table.md", text)
console.log("\n" + text)
