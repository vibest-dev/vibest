// What the client costs while Pi writes a long answer in the chat.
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

const { data } = JSON.parse(fs.readFileSync(process.env.SESSIONS, "utf8"))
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

const pi = data.filter((s) => s.harness === "pi")[Number(process.env.NTH)]
const pid = execFileSync("pgrep", ["-x", "vibest-desktop"], { encoding: "utf8" }).trim().split("\n")[0]
// Seconds of its threads by name. Without a graphics card "llvmpipe" draws the pixels; on a Mac the card does that.
const spent = () => {
  const by = {}
  for (const task of fs.readdirSync("/proc/" + pid + "/task")) {
    try {
      const [head, tail] = fs.readFileSync("/proc/" + pid + "/task/" + task + "/stat", "utf8").split(/\) (?=[A-Z] )/)
      const name = task === pid ? "window" : head.split("(")[1].replace(/[-:]?\d+$/, "")
      const fields = tail.split(" ")
      by[name] = (by[name] ?? 0) + (Number(fields[11]) + Number(fields[12])) / 100
    } catch {}
  }
  return by
}
const window = () => {
  const all = JSON.parse(rune("windows", "--compact"))
  const main = JSON.stringify(all)
  return { frame: Number(/"frame":(\d+)/.exec(main)?.[1]), revision: Number(/"revision":(\d+)/.exec(main)?.[1]) }
}
const measure = async (what, times, seconds) => {
  for (let i = 0; i < times; i++) {
    const [before, shown, began] = [spent(), window(), Date.now()]
    await sleep(seconds * 1000)
    const [took, after, now] = [(Date.now() - began) / 1000, spent(), window()]
    const parts = Object.entries(after).map(([name, s]) => [name, (100 * (s - (before[name] ?? 0))) / took]).sort((a, b) => b[1] - a[1])
    const without = parts.filter(([name]) => !name.startsWith("llvmpipe")).reduce((sum, [, share]) => sum + share, 0)
    console.log("MEASURE " + process.env.RUN + ", " + what + ": " + ((now.frame - shown.frame) / took).toFixed(1) + " frames and " + ((now.revision - shown.revision) / took).toFixed(1) + " builds a second, " + without.toFixed(1) + " % of one core without the pixels; " + parts.slice(0, 5).map(([name, share]) => name + " " + share.toFixed(1)).join(", "))
  }
}

console.log("  windows:", rune("windows", "--compact").slice(0, 400))
const pane = await openTab(pi.sessionId)
await pic("chat")
await measure("at rest", 1, 10)
await tap("chat-field-" + pane)
if (process.env.RUN === "marks") {
  await type("Wait a while")
  await enter()
  await until(hasWords(/Ask the warehouse|wait\.mjs/), 30, "the command")
  await sleep(3000)
  await measure("a command runs, nothing is written", 4, 10)
  await pic("works")
} else {
  await type("Write a long answer")
  await enter()
  await until(hasWords(/plant 3 /), 30, "the first lines")
  await measure("while it writes", 5, 12)
  await pic("writes")
  console.log("  it still wrote:", !hasWords(/plant 120 /)(nodes()))
  await tap("chat-field-" + pane)
  await input({ type: "key", name: "Escape" })
  await sleep(3000)
  await pic("stopped")
  await measure("after it", 1, 10)
}
