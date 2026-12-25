// What a person does on the start page, with "@", with words that were not sent, with a question and with the model list.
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


const keyed = (pattern) => nodes().find((n) => pattern.test(n.key ?? ""))
const vibest = (...args) => { try { return execFileSync("vibest", args, { encoding: "utf8", cwd: process.env.HOME + "/shop" }) } catch (error) { return "refused: " + String(error.stdout || error.stderr || error.message).slice(0, 400) } }
const START = /^(start-|tab-|role-|harness-|chat-(run|model|chip|commands))/
const openTab = async (sessionId, terminal) => {
  const tab = (await until((all) => all.some((n) => (n.key ?? "").startsWith("tab-") && n.key.includes(sessionId)), 15, "the tab")).find((n) => (n.key ?? "").startsWith("tab-") && n.key.includes(sessionId))
  const pane = tab.key.slice(4)
  const [x, , width] = tab.bounds ?? [400, 0, 0]
  // A tab that is not in the strip is brought there with the wheel, as a person does.
  if (x < 308 || x + width > 772) await input({ type: "wheel", x: 520, y: 26, dx: x < 308 ? 900 : -900 })
  await tap(tab.key)
  if (terminal) { await sleep(2500); await pic(terminal) }
  if (!has(nodes(), /^chat-field-/)) await tap("pane-chat-" + pane)
  await until((all) => has(all, /^chat-field-/), 10, "the field")
  await sleep(1500)
  return pane
}
const startPage = async () => {
  await tap("new-session")
  await tap("start-with-task")
  await until((all) => has(all, /^start-field/), 10, "the start page")
}
const by = Object.fromEntries(data.map((s) => [s.harness, s.sessionId]))

console.log("\n===== start page")
await startPage()
await sleep(2500)
await pic("start-page")
say(nodes(), START)
await tap("start-harness")
await pic("start-harnesses")
say(nodes(), START)
await tap("harness-pi")
await sleep(1500)
await pic("start-pi")
await tap("start-role")
await pic("start-roles")
say(nodes(), START)
await tap("role-gardener")
await sleep(800)
await pic("start-gardener")
say(nodes(), START)
await tap("start-runs")
await pic("start-models")
say(nodes(), /^chat-run/)
await input({ type: "key", name: "Escape" })
await tap("start-field")
await input({ drop_files: { paths: [OUT + "/plant.png"], key: "start-frame" } })
await type("What is in the picture? See @car")
await sleep(1500)
await pic("start-names-a-file")
say(nodes(), START)
await enter()
await pic("start-named")
say(nodes(), /^start-field/)
await enter()
await sleep(1500)
await pic("start-pressed")
await until((all) => !has(all, /^start-field/), 40, "the new session")
await sleep(6000)
await pic("started")
say(nodes(), /^tab-/)
const listed = JSON.parse(vibest("ls")).data
const mine = listed.find((s) => !data.some((d) => d.sessionId === s.sessionId))
console.log("  the new session:", JSON.stringify(mine))
if (mine) {
  await openTab(mine.sessionId)
  await until(hasWords(/picture came with your message|No picture came/), 40, "the answer about the picture")
  await pic("started-chat")
  say(nodes(), /^(chat-(runs|context|message|waiting)|tab-)/)
  console.log("  the model:", JSON.parse(fs.readFileSync(OUT + "/model.log", "utf8").trim().split("\n").at(-1)).model)
}

console.log("\n===== @ in a conversation")
const claude = await openTab(by.claude)
await tap("chat-field-" + claude)
await type("Look at @test")
await sleep(1500)
await pic("names-a-file")
say(nodes(), /^chat-(field|commands)/)
await enter()
await pic("named-a-file")
say(nodes(), /^chat-field/)
await type("and wait")
await enter()
await until(hasWords(/Understood: .Look at/), 40, "the answer")
await pic("named-a-file-sent")

console.log("\n===== a question")
await type("Ask me a question")
await enter()
await until(hasWords(/Where should the delivery day show/), 40, "the question")
await sleep(1500)
await pic("asks")
say(nodes(), /^chat-(field|choice|next|offer|back)/)
await type("On the invoice")
await pic("asks-own-words")
await enter()
await until(hasWords(/Thank you, I go on/), 40, "the answer to the question")
await sleep(1000)
await pic("asks-answered")
await type("Change a file")
await enter()
await until(hasWords(/Or tell the agent what to do instead/), 40, "the permission")
await sleep(1000)
await pic("asks-permission")
say(nodes(), /^chat-(field|choice|next|offer|back)/)
await type("Write it into docs instead")
await enter()
await sleep(6000)
await pic("asks-refused")
const written = (words) => execFileSync("bash", ["-c", 'grep -rhoF -- "$1" "$HOME/.claude/projects" | wc -l', "_", words], { encoding: "utf8" }).trim()
console.log("  notes.md is there:", fs.existsSync(process.env.HOME + "/shop/notes.md"), "| the words in Claude's own file:", written("Write it into docs instead"))
say(nodes(), /^chat-(field|choice|next|offer|back|message|waiting)/)

console.log("\n===== the ring and the list of models")
const ring = keyed(/^chat-context-/)
if (ring) {
  await input({ type: "move", key: ring.key })
  await sleep(1500)
  await pic("ring")
} else console.log("  no ring")
const piPane = await openTab(by.pi)
await tap("chat-runs-" + piPane)
await pic("pi-runs")
if (has(nodes(), /^chat-models$/)) {
  await tap("chat-models")
  await sleep(800)
  await pic("pi-models")
  say(nodes().slice(0, 400), /^choices/)
  await input({ type: "key", name: "Escape" })
} else await input({ type: "key", name: "Escape" })
const opencode = await openTab(by.opencode, "opencode-terminal")
await tap("chat-runs-" + opencode)
await pic("runs")
if (has(nodes(), /^chat-models$/)) {
  await tap("chat-models")
  await sleep(800)
  await pic("models")
  await type("large")
  await pic("models-search")
  await input({ type: "key", name: "Escape" })
}

console.log("\n===== an agent without a task, and its first message in the chat")
await tap("new-session")
await tap("harness-claude")
await sleep(12000)
const later = JSON.parse(vibest("ls")).data.find((s) => s.sessionId !== mine?.sessionId && !data.some((d) => d.sessionId === s.sessionId))
if (later) {
  const pane = await openTab(later.sessionId)
  await pic("without-a-task")
  await tap("chat-field-" + pane)
  await type("Read the project")
  await enter()
  await until(hasWords(/It is a small shop/), 40, "the answer to the first message")
  await sleep(2000)
  await pic("without-a-task-first-message")
  say(nodes(), /^tab-session/)
} else console.log("  no session from the menu", vibest("ls").slice(0, 600))

console.log("\n===== a permission while a message is being written")
const busy = await openTab(by.claude)
await tap("chat-field-" + busy)
await type("Then open a pull request")
console.log(vibest("send", by.claude, "--", "Change a file").slice(0, 300))
await until((all) => all.some((n) => n.role === "button" && n.name === "Yes"), 40, "the permission")
await sleep(500)
await pic("asked-while-writing")
await enter()
await sleep(1500)
await pic("asked-while-writing-sent")
say(nodes(), /^chat-(option|waiting|message|field)/)
const yes2 = nodes().find((n) => n.role === "button" && n.name === "Yes")
if (yes2) await tap(yes2.key); else console.log("  THE PERMISSION IS GONE")
await until(hasWords(/Understood: .Then open/), 30, "the answer to the message")
await sleep(1000)
await pic("asked-while-writing-done")
console.log("  notes.md is there:", fs.existsSync(process.env.HOME + "/shop/notes.md"))

console.log("\n===== words that were not sent")
await openTab(by.opencode)
await tap("chat-field-" + opencode)
await type("A thought that is not done")
await openTab(by.claude)
await startPage()
await type("A task that is not done")
await pic("not-sent")
await input({ type: "key", name: "q", logo: true })
await sleep(3000)
console.log("  state.json:", (() => { try { return JSON.stringify(JSON.parse(fs.readFileSync(process.env.HOME + "/.vibest/desktop/state.json", "utf8")).unsent) } catch (error) { return String(error.message) } })())
// Its output must not be a pipe: the client holds it open and this call would never end.
execFileSync("bash", ["-c", process.env.CLIENT], { stdio: "ignore" })
await sleep(4000)
await until((all) => has(all, /^project-/), 30, "the window again")
await pic("again")
say(nodes(), /^(start|chat)-field/)
if (!has(nodes(), /^start-field/)) await startPage()
await sleep(1000)
await pic("again-start")
say(nodes(), /^(start|chat)-field/)
await openTab(by.opencode)
await pic("again-chat")
say(nodes(), /^(start|chat)-field/)

await tap("settings")
await tap("settings-phones")
await sleep(1500)
await pic("phones")
say(nodes(), /phone|code|link|dev_/)
