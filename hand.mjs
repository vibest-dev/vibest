// The hands and eyes of the walks through the desktop client: what is in the window, a press, a picture.
import { execFileSync } from "node:child_process"
import fs from "node:fs"

export const { OUT, SOCKET } = process.env
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
export const rune = (...args) =>
  execFileSync("rune", ["inspect", args[0], "--socket", SOCKET, ...args.slice(1)], { encoding: "utf8", maxBuffer: 1e9 })
export const nodes = () => {
  const all = []
  const walk = (node) => {
    all.push(node)
    ;(node.children ?? []).forEach(walk)
  }
  const tree = JSON.parse(rune("tree", "--compact"))
  ;[(tree.tree ?? tree).accessibility].flat().forEach(walk)
  return all
}
export const input = async (...events) => {
  try {
    rune("input", "--compact", JSON.stringify(events))
  } catch (error) {
    console.log("  refused:", String(error.stdout || error.message).slice(0, 300))
  }
  await sleep(700)
}
export const tap = (key) => input({ type: "tap", key })
export const type = async (text) => {
  await input({ type: "type", text })
}
export const enter = () => input({ type: "key", name: "Enter" })
export let count = Number(process.env.FROM ?? 0)
export const pic = async (name) => {
  const file = String(++count).padStart(2, "0") + "-" + name + ".png"
  try {
    rune("snap", OUT + "/" + file)
  } catch (error) {
    console.log("  no picture:", String(error.stdout || error.message).slice(0, 200))
  }
  console.log("## " + file)
}
export const say = (all, wanted) =>
  all
    .filter((n) => wanted.test(n.key ?? ""))
    .forEach((n) =>
      console.log(
        "  ",
        [n.role, n.key, n.name, n.value, (n.states ?? []).join(" ")].filter(Boolean).join(" | ").slice(0, 260),
      ),
    )
export const words = (all) => all.map((n) => n.name ?? "").filter(Boolean)
export const until = async (test, seconds, what) => {
  for (let i = 0; i < seconds; i++) {
    const all = nodes()
    if (test(all)) return all
    await sleep(1000)
  }
  console.log("  NOT SEEN in " + seconds + " s: " + what)
  return nodes()
}
export const has = (all, pattern) => all.some((n) => pattern.test(n.key ?? ""))
export const hasWords = (pattern) => (all) => all.some((n) => pattern.test((n.name ?? "") + " " + (n.value ?? "")))

export const { data } = JSON.parse(fs.readFileSync(OUT + "/sessions.json", "utf8"))
fs.writeFileSync(OUT + "/tree.json", rune("tree", "--compact"))
await until((all) => has(all, /^project-/), 30, "the project")
say(nodes(), /^(project|tab|pane)-/)
export const project = nodes().find((n) => /^project-/.test(n.key ?? "") && /shop/.test(n.key + n.name))
if (project) await tap(project.key)
await pic("start")

export const keyed = (pattern) => nodes().find((n) => pattern.test(n.key ?? ""))
export const vibest = (...args) => {
  try {
    return execFileSync("vibest", args, { encoding: "utf8", cwd: process.env.HOME + "/shop" })
  } catch (error) {
    return "refused: " + String(error.stdout || error.stderr || error.message).slice(0, 400)
  }
}
export const START = /^(start-|tab-|role-|harness-|chat-(run|model|chip|commands))/
export const openTab = async (sessionId, terminal) => {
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
  if (terminal) {
    await sleep(2500)
    await pic(terminal)
  }
  if (!has(nodes(), /^chat-field-/)) await tap("pane-chat-" + pane)
  await until((all) => has(all, /^chat-field-/), 10, "the field")
  await sleep(1500)
  return pane
}
export const startPage = async () => {
  await tap("new-session")
  await tap("start-with-task")
  await until((all) => has(all, /^start-field/), 10, "the start page")
}
// What went over the line to vibestd between two moments (trial/count.mjs).
export const line = (from, to) => {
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
export const by = Object.fromEntries(data.map((s) => [s.harness, s.sessionId]))
