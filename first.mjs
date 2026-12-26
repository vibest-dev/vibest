// Opens the chat of the first agent of a new folder.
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
  const its = (n) => (n.key ?? "").startsWith("tab-") && n.key.includes(sessionId)
  const tab = (await until((all) => all.some(its), 15, "the tab")).find(its)
  const pane = tab.key.slice(4)
  // A tab that is not in the strip is brought there with the wheel, as a person does; a small window shows only two.
  for (let turn = 0; turn < 12; turn++) {
    const all = nodes()
    const [x, , width] = all.find(its).bounds
    const end = all.find((n) => n.key === "new-session").bounds[0] - 24
    const middle = x + width / 2
    if (middle > 320 && middle < end) break
    await input({ type: "wheel", x: 400, y: 26, dx: middle <= 320 ? 120 : -120 })
  }
  await tap(tab.key)
  if (terminal) { await sleep(2500); await pic(terminal) }
  if (!has(nodes(), /^chat-field-/)) await tap("pane-chat-" + pane)
  await until((all) => has(all, /^chat-field-/), 10, "the field")
  await sleep(1500)
  return pane
}

const pane = await openTab(data.find((s) => s.harness === "grok").sessionId)
const answered = await until(hasWords(/It is a small shop/), 30, "the answer in the chat")
await pic("new-chat")
if (!hasWords(/It is a small shop/)(answered)) process.exit(1)
console.log("  the chat has the answer:", pane)
await type("Please look at the cart, the payment and the checkout, and say which of them asks for the stock of one plant at a time.")
await pic("long-message-in-a-small-window")
await enter()
await until(hasWords(/Understood/), 60, "the answer")
await sleep(2000)
await pic("sent-in-a-small-window")
