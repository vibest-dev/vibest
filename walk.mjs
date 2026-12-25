// What a person does with the message field, for each of the four agents; a picture after every step.
import { execFileSync } from "node:child_process"
import fs from "node:fs"

const { OUT, SOCKET } = process.env
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const rune = (...args) => execFileSync("rune", ["inspect", args[0], "--socket", SOCKET, ...args.slice(1)], { encoding: "utf8", maxBuffer: 1e9 })
const nodes = () => {
  const all = []
  const walk = (node) => { all.push(node); (node.children ?? []).forEach(walk) }
  const tree = JSON.parse(rune("tree", "--compact"))
  ;[(tree.tree ?? tree).accessibility].flat().forEach(walk)
  return all
}
const input = async (...events) => {
  try { rune("input", "--compact", JSON.stringify(events)) } catch (error) { console.log("  refused:", String(error.stdout || error.message).slice(0, 300)) }
  await sleep(700)
}
const tap = (key) => input({ type: "tap", key })
const type = async (text) => { await input({ type: "type", text }) }
const enter = () => input({ type: "key", name: "Enter" })
let count = 0
const pic = async (name) => {
  const file = String(++count).padStart(2, "0") + "-" + name + ".png"
  try { rune("snap", OUT + "/" + file) } catch (error) { console.log("  no picture:", String(error.stdout || error.message).slice(0, 200)) }
  console.log("## " + file)
}
const say = (all, wanted) => all.filter((n) => wanted.test(n.key ?? "")).forEach((n) => console.log("  ", [n.role, n.key, n.name, n.value, (n.states ?? []).join(" ")].filter(Boolean).join(" | ").slice(0, 260)))
const words = (all) => all.map((n) => n.name ?? "").filter(Boolean)
const until = async (test, seconds, what) => {
  for (let i = 0; i < seconds; i++) { const all = nodes(); if (test(all)) return all; await sleep(1000) }
  console.log("  NOT SEEN in " + seconds + " s: " + what)
  return nodes()
}
const has = (all, pattern) => all.some((n) => pattern.test(n.key ?? ""))
const hasWords = (pattern) => (all) => all.some((n) => pattern.test((n.name ?? "") + " " + (n.value ?? "")))

const { data } = JSON.parse(fs.readFileSync(OUT + "/sessions.json", "utf8"))
fs.writeFileSync(OUT + "/tree.json", rune("tree", "--compact"))
say(nodes(), /^(project|tab|pane)-/)
const project = nodes().find((n) => /^project-/.test(n.key ?? "") && /shop/.test(n.key + n.name))
if (project) await tap(project.key)
await pic("start")

for (const { sessionId, harness } of data) {
  console.log("\n===== " + harness + " " + sessionId)
  const tab = (await until((all) => all.some((n) => (n.key ?? "").startsWith("tab-") && n.key.includes(sessionId)), 10, "the tab")).find((n) => (n.key ?? "").startsWith("tab-") && n.key.includes(sessionId))
  if (!tab) continue
  const pane = tab.key.slice(4)
  await tap(tab.key)
  await tap("pane-chat-" + pane)
  await until((all) => has(all, /^chat-field-/), 10, "the field")
  await sleep(2500)
  await pic(harness + "-chat")
  say(nodes(), /^(chat-(runs|context|button|add|waiting|files|message|now|back)|tab-)/)

  await input({ drop_files: { paths: [OUT + "/plant.png"], key: "chat-" + pane } })
  await type("What is in the picture?")
  await pic(harness + "-file")
  await enter()
  const seen = await until(hasWords(/picture came with your message/), 40, "the answer about the picture")
  console.log("  the model had:", fs.readFileSync(OUT + "/model.log", "utf8").split("\n").filter((l) => l.includes("What is in the picture") || l.includes("plant.png")).slice(-6).map((l) => JSON.parse(l)).filter((l) => l.last === "user").map((l) => JSON.stringify(l.text.slice(-200)) + " -> " + l.step.say).at(0))
  console.log("  answer:", words(seen).filter((w) => /picture came/.test(w)).slice(0, 2).join(" / "))
  await pic(harness + "-file-answer")

  await type("Write a long answer")
  await enter()
  await until(hasWords(/asks for plant 3 /), 30, "the long answer")
  await type("And the stock too")
  await enter()
  await sleep(1500)
  await pic(harness + "-waiting")
  let all = nodes()
  say(all, /^chat-(waiting|message|now|back|edit)-/)
  const back = all.find((n) => /^chat-back-\d/.test(n.key ?? ""))
  if (back) {
    await tap(back.key)
    await sleep(1500)
    await pic(harness + "-taken-back")
    say(nodes(), /^chat-(waiting|message|now|back|edit|field)-/)
    await enter()
    await sleep(1500)
    const now = nodes().find((n) => /^chat-now-\d/.test(n.key ?? ""))
    if (now) {
      await tap(now.key)
      await sleep(3000)
      await pic(harness + "-now")
      say(nodes(), /^chat-(waiting|message|now|back|edit)-/)
    } else console.log("  no Send now")
  } else console.log("  no Take back")
  await until(hasWords(/Understood: .And the stock too/), 150, "the answer to the second message")
  await pic(harness + "-both-answered")
  say(nodes(), /^chat-(waiting|message)-/)
  await type("Change a file")
  await enter()
  const yes = (all) => all.find((n) => n.role === "button" && n.name === "Yes")
  all = await until((all) => yes(all) || hasWords(/I wrote notes.md/)(all), 150, "the changed file")
  if (yes(all)) {
    await pic(harness + "-asks")
    await tap(yes(all).key)
    await until(hasWords(/I wrote notes.md/), 30, "the changed file")
  }
  await sleep(1500)
  await pic(harness + "-after")

  for (const [what, args] of [["chat", ["experimental.session.chat", "--session-id", sessionId]], ["models", ["harness.models", "--harness", harness]]]) {
    try { console.log("  " + what + ": " + execFileSync("vibest", ["api", ...args, "--full"], { encoding: "utf8" }).slice(0, 900)) } catch (error) { console.log("  " + what + " refused: " + String(error.stdout || error.stderr || error.message).slice(0, 300)) }
  }
  if (has(nodes(), /^chat-runs-/)) {
    await tap("chat-runs-" + pane)
    await sleep(600)
    await pic(harness + "-models")
    say(nodes(), /^chat-(run|model)/)
    const large = nodes().find((n) => /^chat-run-/.test(n.key ?? "") && /large|haiku/i.test(n.key))
    if (large) {
      await tap(large.key)
      await sleep(6000)
      await pic(harness + "-model-changed")
      say(nodes(), /^chat-(runs|context)-/)
    } else if (has(nodes(), /^chat-models$/)) {
      await tap("chat-models")
      await type("large")
      await pic(harness + "-models-search")
      await enter()
      await sleep(6000)
      await pic(harness + "-model-changed")
      say(nodes(), /^chat-(runs|context)-/)
    } else await input({ type: "key", name: "Escape" })
    await tap("chat-field-" + pane)
    await type("Read the project")
    await enter()
    await sleep(15000)
    await pic(harness + "-with-the-new-model")
    say(nodes(), /^chat-(runs|context)-/)
    console.log("  model now:", JSON.parse(fs.readFileSync(OUT + "/model.log", "utf8").trim().split("\n").at(-1)).model)
  } else console.log("  no model button")

  try { console.log("  commands:", JSON.parse(execFileSync("vibest", ["api", "experimental.session.chat", "--session-id", sessionId, "--full"], { encoding: "utf8" })).commands.map((c) => c.name).join(" ").slice(0, 1500)) } catch (error) { console.log("  commands refused:", String(error.message).slice(0, 200)) }
  const options = () => nodes().filter((n) => (n.key ?? "").startsWith("chat-commands-option-"))
  await tap("chat-field-" + pane)
  await type("/")
  await pic(harness + "-commands")
  console.log("  offered for /:", options().length)
  await type("comp")
  const offered = options()
  console.log("  offered for /comp:", offered.map((n) => n.name).join(" / ").slice(0, 300))
  if (offered.length > 0) {
    await pic(harness + "-commands-comp")
    await enter()
    say(nodes(), /^chat-(field|commands)/)
    await enter()
    await sleep(1500)
    await pic(harness + "-command-given")
    say(nodes(), /^chat-(said|waiting|message)/)
    await sleep(15000)
    await pic(harness + "-command-done")
    say(nodes(), /^chat-(said|waiting|message|field)/)
    try { console.log("  controls:", JSON.stringify(JSON.parse(execFileSync("vibest", ["api", "experimental.session.chat", "--session-id", sessionId, "--full"], { encoding: "utf8" })).controls).slice(0, 700)) } catch (error) { console.log("  refused:", String(error.message).slice(0, 200)) }
  } else for (let i = 0; i < 5; i++) await input({ type: "key", name: "Backspace" })
}

await tap("settings")
await tap("settings-phones")
await sleep(1500)
await pic("phones")
await tap("show-code")
await sleep(2500)
await pic("phones-show-code")
say(nodes(), /phone|code|dev_/)
