// The steps as one line, the thoughts, the pictures, what opens, and a chat that keeps itself up to date while nobody touches
// the window; how much goes over the line meanwhile (trial/count.mjs).
import fs from "node:fs"

import { by, enter, has, hasWords, input, nodes, openTab, OUT, pic, sleep, tap, type, until, words } from "./hand.mjs"

const act = (name, session, text = "") =>
  fetch(`http://127.0.0.1:8931/do?${new URLSearchParams({ act: name, session, text })}`).then((r) => r.json())
const said = (n) => (n.name ?? "") + " " + (n.value ?? "")
const last = (pattern) =>
  nodes()
    .filter((n) => n.key && pattern.test(n.name ?? ""))
    .at(-1)
const press = async (pattern, what) => {
  const node = last(pattern)
  if (node) await tap(node.key)
  else console.log("  NOTHING TO PRESS:", what)
  await sleep(800)
  return node !== undefined
}
// When each of these stood in the window for the first time.
const watch = async (seconds, end, marks) => {
  const seen = {}
  for (const from = Date.now(); Date.now() - from < seconds * 1000 && !(end in seen); await sleep(60)) {
    const all = nodes()
    for (const [name, pattern] of Object.entries(marks))
      if (!(name in seen) && all.some((n) => pattern.test(said(n)))) seen[name] = Date.now()
  }
  if (!(end in seen)) console.log("  NOT SEEN in " + seconds + " s: " + end)
  return seen
}
const model = () =>
  fs
    .readFileSync(OUT + "/model.log", "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
const line = (from, to) => {
  if (!fs.existsSync(OUT + "/line.jsonl")) return
  const rows = fs
    .readFileSync(OUT + "/line.jsonl", "utf8")
    .trim()
    .split("\n")
    .map((row) => JSON.parse(row))
    .filter(([at]) => at >= from && at <= to)
  const by = {}
  for (const [, way, method, url, bytes, status] of rows) {
    const name =
      method +
      " " +
      url
        .split("?")[0]
        .replace(/ses_\w+/g, "ses")
        .replace(/message\/.+/, "one message")
    by[name] ??= { requests: 0, up: 0, down: 0 }
    by[name][way] += bytes
    if (status) by[name].requests++
  }
  const sum = (key) => Object.values(by).reduce((n, each) => n + each[key], 0)
  console.log(
    `  the line, ${((to - from) / 1000).toFixed(0)} s: ${sum("requests")} requests, up ${sum("up")}, down ${sum("down")} bytes`,
  )
  for (const [name, { requests, up, down }] of Object.entries(by))
    console.log(`    ${name}: ${requests} requests, up ${up}, down ${down}`)
}
const lines = (pattern) =>
  console.log(
    "  lines:",
    words(nodes())
      .filter((w) => pattern.test(w))
      .slice(-14)
      .join(" / "),
  )
const quiet = new Set(["grok", "agy"])
// What opened at the lower end must stand above the field.
const above = (pattern, pane) => {
  const all = nodes()
  const it = all.findLast((n) => n.bounds && pattern.test(said(n)))
  const field = all.find((n) => n.key === "chat-field-" + pane)
  console.log(
    "  above the field:",
    it && field ? it.bounds[1] + it.bounds[3] <= field.bounds[1] : "NOT FOUND",
    it?.bounds,
    field?.bounds,
  )
}

for (const [harness, session] of Object.entries(by)) {
  console.log("\n################ " + harness)
  const pane = await openTab(session)
  const ask = async (text) => {
    await tap("chat-field-" + pane)
    await type(text)
    await enter()
  }

  console.log("\n===== every kind of step")
  await ask("Do the work")
  await until(hasWords(/all\.js|Run all tests/), 60, "the command that takes a while")
  await sleep(1200)
  await pic(harness + "-work-runs")
  await until(hasWords(/The work is done/), 60, "the end of the work")
  await sleep(1500)
  await pic(harness + "-work-done")
  await press(/[0-9]+ steps?$/, "the line of the steps")
  await pic(harness + "-work-open")
  if (last(/^Read 2 files/)) await press(/^Read 2 files/, "the group")
  await pic(harness + "-work-group")
  lines(/^(Read|Searched|To-dos|.*all\.js|Run|Look|grep|ls)|exit|failed/)
  for (const pattern of [/cart\.js/, /all\.js|Run all tests/]) {
    const step = nodes()
      .filter((n) => n.bounds && pattern.test(n.name ?? ""))
      .at(-1)
    if (!step) {
      console.log("  NO LINE", pattern)
      continue
    }
    const [x, y, wide, high] = step.bounds
    await input({ type: "tap", x: x + Math.min(wide / 2, 60), y: y + high / 2 })
  }
  await sleep(1500)
  console.log("  a pressed step stays one line:", !hasWords(/cart\.reduce|an empty cart/)(nodes()))
  if (last(/^To-dos/)) {
    await press(/^To-dos/, "the to-dos")
    await until(hasWords(/Ask the warehouse/), 10, "what the to-dos say")
  }
  await pic(harness + "-work-pressed")

  console.log("\n===== a thought")
  await ask("Think it over")
  const thought = await watch(60, "answer", {
    thinking: /^Thinking…/,
    words: /greenhouse/,
    thought: /^Thought/,
    answer: /I thought it over/,
  })
  console.log("  Thinking… seen:", "thinking" in thought, "| its words seen:", "words" in thought)
  await sleep(1500)
  await press(/1 step$/, "the line of the steps")
  await pic(harness + "-thought")
  lines(/Thinking|Thought|step/)
  console.log(
    "  Thinking… still there:",
    hasWords(/^Thinking…/)(nodes()),
    "| its words:",
    hasWords(/greenhouse/)(nodes()),
  )
  await ask("Think it over")
  await watch(20, "thinking", { thinking: /^Thinking…/ })
  await pic(harness + "-thinking")
  await until(
    (all) => all.filter((n) => /I thought it over/.test(n.name ?? "")).length > 1 || !hasWords(/^Thinking…/)(all),
    30,
    "the end of the second thought",
  )
  await sleep(6000)

  console.log("\n===== a picture the agent looked at, and a picture and a text the person sent")
  await ask("Look at the plants")
  await until(hasWords(/I looked at the plants/), 60, "the end of the look")
  await sleep(1500)
  await press(/1 step$/, "the line of the steps")
  await sleep(2500)
  await pic(harness + "-look")
  const looked = nodes()
    .filter((n) => /^chat-picture-/.test(n.key ?? ""))
    .at(-1)
  if (looked) {
    await tap(looked.key)
    await sleep(1200)
    await pic(harness + "-look-opened")
    await input({ type: "key", name: "Escape" })
  } else console.log("  NO PICTURE under the step")

  console.log("\n===== three pictures of 1 MB in one turn: each is read alone")
  await ask("Look at all three")
  await until(hasWords(/I looked at all three/), 60, "the end of the look")
  await sleep(1500)
  const reading = Date.now()
  await press(/3 steps$/, "the line of the steps")
  if (last(/^Read 3 files/)) await press(/^Read 3 files/, "the group")
  await sleep(4000)
  line(reading, Date.now())
  console.log("  pictures:", nodes().filter((n) => /^chat-picture-/.test(n.key ?? "")).length)
  await pic(harness + "-look-three")
  fs.writeFileSync(OUT + "/delivery.md", "# Delivery\n\nOn Tuesdays.\n")
  await input({ drop_files: { paths: [OUT + "/plant.png", OUT + "/delivery.md"], key: "chat-field-" + pane } })
  await ask("What is in the picture")
  await until(
    (all) => all.filter((n) => /picture came with your message/.test(n.name ?? "")).length > 0,
    60,
    "the answer about the picture",
  )
  await sleep(2500)
  await pic(harness + "-sent")
  const sent = nodes().filter((n) => /^chat-(picture|file)-/.test(n.key ?? ""))
  console.log("  sent:", sent.map((n) => [n.key.slice(0, 13), n.role, n.name].join(" ")).join(" / "))
  for (const kind of ["picture", "file"]) {
    const it = sent.filter((n) => n.key.startsWith("chat-" + kind)).at(-1)
    if (!it) {
      console.log("  NOTHING SENT of the kind", kind)
      continue
    }
    await tap(it.key)
    await sleep(1500)
    await pic(harness + "-sent-" + kind + "-opened")
    await input({ type: "key", name: "Escape" })
  }

  console.log("\n===== nobody touches the window: two minutes without news")
  await sleep(5000)
  const idle = Date.now()
  await sleep(120_000)
  line(idle, Date.now())
  console.log("\n===== … then one step")
  const step = Date.now()
  await act("say", session, "Take one step")
  const news = await watch(40, "answer", { message: /Take one step/, answer: /One step is done/ })
  const wrote = model().findLast(({ step: s }) => s?.say === "One step is done.")
  console.log(
    "  the answer stands in the window",
    news.answer ? news.answer - Date.parse(wrote?.at) : "?",
    "ms after the model was asked for it",
  )
  await sleep(4000)
  line(step, Date.now())
  await pic(harness + "-news-step")

  console.log("\n===== … a question that opens and closes")
  await act("say", session, "Ask me and wait")
  await until(
    hasWords(/Where should the delivery day show|waits for you in its terminal|no way to do that/),
    40,
    "the question",
  )
  await sleep(1000)
  await pic(harness + "-news-asks")
  if (has(nodes(), /^chat-choice-/)) {
    const answered = Date.now()
    console.log("  answered elsewhere:", JSON.stringify(await act("answer", session)).slice(0, 200))
    for (let i = 0; i < 80 && has(nodes(), /^chat-choice-/); i++) await sleep(100)
    console.log("  the question is gone after", Date.now() - answered, "ms:", !has(nodes(), /^chat-choice-/))
    await pic(harness + "-news-answered")
    await until(hasWords(/Thank you, I go on/), 40, "the answer after it")
    await sleep(1500)
    await press(/ · (At the checkout|1 step)$/, "the line of the steps")
    await pic(harness + "-question-group")
    // The question of Pi is a tool of an extension: its line does not open.
    if (harness !== "pi") {
      await press(/^Question/, "the question")
      await until(hasWords(/Where should the delivery day show/), 10, "what was asked")
      await sleep(1000)
      above(/^At the checkout/, pane)
      console.log("  words for the model:", hasWords(/questions have been answered|answered your questions/)(nodes()))
    }
    await pic(harness + "-question-opened")
    lines(/Question|delivery day|At the checkout/)
  } else {
    // A person who presses the button while the program asks in its terminal.
    const stopped = Date.now()
    await tap("chat-button-" + pane)
    await sleep(1500)
    await pic(harness + "-asks-stopped")
    await sleep(12_000)
    await pic(harness + "-asks-stopped-later")
    console.log(
      "  the model after that:",
      model()
        .filter(({ at }) => Date.parse(at) > stopped)
        .map(({ step: s, call }) => call?.name ?? s?.say?.slice(0, 60)),
    )
    await until((all) => !hasWords(/Working/)(all), 60, "that it rests")
  }
  await sleep(3000)

  console.log("\n===== … one turn right after another")
  await act("pair", session, "Count the plants|Write a long answer")
  const turns = await watch(60, "live", { first: /that is all of them/, live: /asks for plant [0-9]+ / })
  const second = model().findLast(({ step: s }) => String(s?.say).startsWith("1. The cart asks"))
  console.log(
    "  the next text:",
    turns.live ? turns.live - Date.parse(second?.at) : "?",
    "ms after the model was asked;",
    turns.live - turns.first,
    "ms after the last words of the turn before",
    quiet.has(harness) ? "(shows its text only when it is whole)" : "",
  )
  await pic(harness + "-news-next-turn")

  console.log("\n===== … a message taken back")
  await act("say", session, "This one goes back")
  await until((all) => has(all, /^chat-waiting/) && hasWords(/This one goes back/)(all), 15, "the message that waits")
  await pic(harness + "-news-waits")
  const back = Date.now()
  console.log("  taken back elsewhere:", JSON.stringify(await act("takeBack", session)).slice(0, 200))
  for (let i = 0; i < 80 && hasWords(/This one goes back/)(nodes()); i++) await sleep(100)
  console.log("  it is gone after", Date.now() - back, "ms:", !hasWords(/This one goes back/)(nodes()))
  await pic(harness + "-news-taken-back")
  await act("stop", session)
  await until(hasWords(/Stopped/), 20, "that it stopped")
  await sleep(2000)
  await pic(harness + "-news-stopped")

  if (harness !== "claude") continue
  console.log("\n===== a plan")
  console.log((await act("planMode", session)).said.slice(-300))
  await ask("Plan the change")
  await until(hasWords(/Ask for all stock at once/), 60, "the plan")
  await sleep(1500)
  await pic(harness + "-plan-asks")
  console.log("  agreed:", JSON.stringify(await act("answer", session)).slice(0, 200))
  await until(hasWords(/The plan is agreed/), 60, "the end of the plan")
  await sleep(1500)
  await pic(harness + "-plan-agreed")
  if (!last(/^Plan( ·|$)/)) await press(/[0-9]+ steps?$/, "the line of the steps")
  await press(/^Plan( ·|$)/, "the plan")
  await until(hasWords(/Keep the session of the payment/), 10, "what the plan says")
  await sleep(1000)
  above(/Keep the session of the payment/, pane)
  await pic(harness + "-plan-opened")
}
