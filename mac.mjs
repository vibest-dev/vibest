// What only a real window of a Mac shows, with the real keyboard and mouse: letters of an input method, and the window of
// the system that "+" opens. Rune answers that window itself while its inspector is on, so the client starts again without.
import { execFileSync } from "node:child_process"
import fs from "node:fs"

import { by, nodes, openTab, OUT, pic, sleep } from "./hand.mjs"

if (process.env.CI !== "true" || process.platform !== "darwin") throw new Error("Only on a Mac that is thrown away.")

const run = (file, ...args) => {
  try {
    return execFileSync(file, args.map(String), { encoding: "utf8", timeout: 30_000 }).trim()
  } catch (error) {
    return "refused: " + String(error.stdout || error.message).slice(0, 300)
  }
}
const mac = (...args) => run("/tmp/mac", ...args)
const pid = () => run("pgrep", "-x", "vibest-desktop").split("\n").at(-1)
const front = async () => {
  const its = `first process whose unix id is ${pid()}`
  console.log(
    "  in front:",
    run("osascript", "-e", `tell application "System Events" to set frontmost of (${its}) to true`),
  )
  await sleep(1200)
}
const keys = async (...codes) => {
  mac("keys", ...codes)
  await sleep(900)
}
const screen = (name) => run("screencapture", "-x", OUT + "/screen-" + name + ".png")
const field = () => nodes().find((n) => n.role === "multiline-text-input")?.value ?? ""
const middle = ([left, top, width, height]) => {
  const [x, y] = mac("window", pid()).split(" ").map(Number)
  return [Math.round(x + left + width / 2), Math.round(y + top + height / 2)]
}
const answered = () =>
  (fs.readFileSync(OUT + "/model.log", "utf8").match(/A picture came with your message/g) ?? []).length

console.log("the machine:", mac("access"))
const harness = Object.keys(by)[0]
const pane = await openTab(by[harness])
const bounds = (key) => nodes().find((n) => n.key === key + pane).bounds
const rows = []

console.log("\n===== Chinese with an input method")
await front()
const PINYIN = "com.apple.inputmethod.SCIM.ITABC"
let source = mac("source", PINYIN)
console.log("  ", source)
if (!/select: 0/.test(source)) {
  const own = "<key>Bundle ID</key><string>com.apple.inputmethod.SCIM</string><key>InputSourceKind</key>"
  for (const kind of [
    "<string>Keyboard Input Method</string>",
    "<string>Input Mode</string><key>Input Mode</key><string>" + PINYIN + "</string>",
  ])
    run(
      "defaults",
      "write",
      "com.apple.HIToolbox",
      "AppleEnabledInputSources",
      "-array-add",
      `<dict>${own}${kind}</dict>`,
    )
  run("killall", "cfprefsd")
  run("killall", "TextInputMenuAgent")
  await sleep(4000)
  source = mac("source", PINYIN)
  console.log("  ", source)
}
await front()
mac("click", ...middle(bounds("chat-field-")))
await sleep(1200)
await keys(45, 34, 4, 0, 31)
screen("pinyin")
await pic("pinyin")
const composing = field()
await keys(49)
const chosen = field()
// Enter takes the letters that are being composed and must not send.
await keys(6, 4, 31, 45, 5)
screen("pinyin-letters")
await keys(36)
const letters = field()
screen("pinyin-enter")
await keys(36)
await sleep(6000)
await pic("pinyin-sent")
console.log("  ", mac("source", "com.apple.keylayout.US"))
const isHan = /\p{Script=Han}/u
const isSent = nodes().some((n) => isHan.test(n.name ?? "") && /zhong/.test(n.name ?? ""))
const steps = [composing, chosen, letters].map((text) => JSON.stringify(text)).join(" → ")
rows.push([
  "Chinese with an input method",
  /select: 0/.test(source) ? isHan.test(chosen) && letters !== "" && isSent : undefined,
  steps,
])

console.log('\n===== Files with "+", in the window of the system')
const at = middle(bounds("chat-add-"))
process.kill(Number(pid()))
await sleep(3000)
const plain = process.env.CLIENT.split("\n")[0].replace("--inspect-socket $SOCKET", "")
execFileSync("bash", ["-c", plain], { stdio: "ignore" })
await sleep(12_000)
await front()
screen("plus-0-started")
const found = mac("find", pid(), "Add files")
console.log("  Add files:", found, "| in the same window before:", at.join(" "))
const place = /^\d+ \d+$/.test(found) ? found.split(" ") : at
mac("click", ...place)
await sleep(4000)
screen("plus-1-pressed")
console.log(mac("windows"))
// As a person who knows the path: Shift-Command-G, the path, Enter, and Enter again for "Open".
execFileSync("pbcopy", { input: OUT + "/plant.png" })
await keys("cmd+shift+5")
await sleep(1000)
await keys("cmd+9")
await sleep(1000)
screen("plus-2-path")
await keys(36)
await sleep(2000)
screen("plus-3-file")
await keys(36)
await sleep(2500)
screen("plus-4-added")
const before = answered()
execFileSync("pbcopy", { input: "What is in the picture" })
await keys("cmd+9")
await keys(36)
for (let i = 0; i < 40 && answered() === before; i++) await sleep(1000)
await sleep(3000)
screen("plus-5-sent")
rows.push(['Files with "+", in the window of the system', answered() > before, "see screen-plus-*"])

const says = (ok) => (ok === undefined ? "–" : ok ? "works" : "FAULT")
const table = [
  `|  | ${harness} |`,
  "| --- | --- |",
  ...rows.map(([what, ok, note]) => `| ${what} | ${says(ok)} (${note}) |`),
]
fs.writeFileSync(OUT + "/table-mac.md", table.join("\n") + "\n")
console.log("\n" + table.join("\n"))
