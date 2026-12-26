// What a person sees of the small repairs: the file of the agent before, PRs after a remote was added, a file that opens,
// and the open tab of a row that gets narrower.
import { execFileSync } from "node:child_process"
import fs from "node:fs"

import {
  by,
  enter,
  has,
  hasWords,
  input,
  keyed,
  nodes,
  pic,
  project,
  rune,
  say,
  sleep,
  tap,
  type,
  until,
  vibest,
  OUT,
} from "./hand.mjs"

const shop = process.env.HOME + "/shop"
const git = (...args) =>
  execFileSync("git", ["-C", shop, "-c", "user.name=Shop", "-c", "user.email=shop@example.com", ...args], {
    encoding: "utf8",
  })
const rowOf = (id) => keyed(new RegExp("^session-row-.*" + id))?.key
const strip = (what) => {
  console.log("  " + what)
  for (const n of nodes())
    if (/^(panel$|panel-edge|panel-tab-strip|panel-tabs-|tab-)/.test(n.key ?? ""))
      console.log(
        "    ",
        n.key.slice(0, 60),
        "|",
        n.name,
        "|",
        (n.states ?? []).join(" "),
        "|",
        (n.bounds ?? []).map(Math.round).join(","),
      )
}
const add = async (name) => {
  await tap(keyed(/^panel-add-button/)?.key)
  const item = nodes().find((n) => /^panel-add-item/.test(n.key ?? "") && n.name?.startsWith(name))
  if (!item)
    return console.log(
      "  NO " + name + " to add:",
      nodes()
        .filter((n) => /^panel-add-item/.test(n.key ?? ""))
        .map((n) => n.name)
        .join(", "),
    )
  await tap(item.key)
  await sleep(1500)
}
const hours = (time) =>
  fs.writeFileSync(shop + "/README.md", "# Shop\n\nPlants, a cart and a checkout.\n\nOpen until " + time + ".\n")

hours("17:00")
git("commit", "-qam", "Say when the shop closes")
hours("18:00")

console.log("\n===== a file opens")
if (!rowOf(by.claude)) await tap(project.key)
await until((all) => has(all, /^session-row-/), 10, "the sessions of the project")
await tap(rowOf(by.claude))
await sleep(2500)
if (!has(nodes(), /^tab-agents/)) await input({ menu: "panel.toggle" })
await add("Files")
await sleep(1500)
await pic("files")
say(nodes(), /^(tab-|README|src|files)/)
rune("input", "--compact", JSON.stringify([{ type: "tap", key: "README.md" }]))
for (const n of [1, 2, 3, 4, 5]) rune("snap", OUT + "/opening-" + n + ".png")
await sleep(1500)
await pic("file-of-the-first-agent")
strip("the tabs")

console.log("\n===== the helper in its own folder")
const pane = rowOf(by.claude).replace("session-row-", "")
if (has(nodes(), new RegExp("^pane-chat-" + pane + "$"))) await tap("pane-chat-" + pane)
await until((all) => has(all, new RegExp("^chat-field-" + pane)), 15, "the field")
await sleep(1200)
await tap("chat-field-" + pane)
await type("Start a helper")
await enter()
const child = () => (JSON.parse(vibest("ls")).data ?? []).find((s) => s.parentSessionId === by.claude)
for (let i = 0; i < 60 && !child(); i++) {
  const yes = nodes().find((n) => n.role === "button" && n.name === "Yes")
  if (yes) await tap(yes.key)
  await sleep(1000)
}
const folder = child()?.directory ?? child()?.location?.directory
console.log("  the helper:", JSON.stringify(child())?.slice(0, 500))
if (folder) console.log("  its README:", JSON.stringify(fs.readFileSync(folder + "/README.md", "utf8")))
await sleep(8000)
await tap("tab-agents")
await sleep(1000)
const card = keyed(new RegExp("^agent-.*" + (child()?.sessionId ?? "none")))
if (card) {
  await tap(card.key)
  await sleep(3000)
  const file = nodes().find((n) => /^tab-file-.*README/.test(n.key ?? ""))
  console.log("  the file of the first agent is still a tab:", Boolean(file))
  await tap(file?.key ?? "tab-files")
  await sleep(2000)
  await pic("beside-the-helper")
  strip("the tabs beside the helper")
  if (file) await tap("tab-files")
  else await tap("README.md")
  await sleep(1500)
  await pic("file-of-the-helper")
} else console.log("  NO CARD OF THE HELPER")

console.log("\n===== PRs after a remote was added")
await add("PRs")
await sleep(1500)
await pic("prs-without-a-remote")
say(nodes(), /^prs/)
git("remote", "add", "origin", "https://github.com/acme/shop.git")
await sleep(1000)
console.log("  vibest knows:", vibest("project", "ls").slice(0, 600))
await tap("tab-issues")
await sleep(1000)
await tap("tab-prs")
await sleep(5000)
await pic("prs-with-a-remote")
say(nodes(), /^(prs|project-)/)

console.log("\n===== the row of tabs gets narrower")
for (const name of ["Notes", "Library", "Changes"]) await add(name)
await sleep(500)
await input({ type: "drag", key: "panel-edge", dx: -200 })
await sleep(1200)
const last = nodes()
  .filter((n) => /^tab-(?!session)/.test(n.key ?? ""))
  .at(-1)
await tap(last.key)
await sleep(1200)
await pic("tabs-wide")
strip("wide, " + last.key + " is open")
for (const step of [1, 2, 3, 4, 5]) {
  await input({ type: "drag", key: "panel-edge", dx: 140 })
  await sleep(1200)
  const all = nodes()
  const row = all.find((n) => n.key === "panel-tab-strip")?.bounds
  const tab = all.find((n) => n.key === last.key)?.bounds
  console.log(
    "  step",
    step,
    "row",
    row?.map(Math.round).join(","),
    "tab",
    tab?.map(Math.round).join(","),
    "in sight:",
    Boolean(row && tab && tab[0] >= row[0] - 1 && tab[0] + tab[2] <= row[0] + row[2] + 1),
  )
}
await pic("tabs-narrow")
strip("narrow")
