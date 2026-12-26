// What moves in the chat, and what only a Mac has: an answer while it is written and the person scrolls, the switch between
// Terminal and Chat, "Send now" at the end of a turn, "+", an input method. The last two use the real keyboard (trial/mac.swift).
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
  openTab,
  OUT,
  pic,
  rune,
  sleep,
  tap,
  type,
  until,
} from "./hand.mjs"

const isMac = process.platform === "darwin"
const said = (n) => (n.name ?? "") + " " + (n.value ?? "")
const field = () => nodes().find((n) => n.role === "multiline-text-input")?.value ?? ""
const table = {}

const mac = (...args) => {
  try {
    return execFileSync("/tmp/mac", args.map(String), { encoding: "utf8" }).trim()
  } catch (error) {
    return "refused: " + String(error.stdout || error.message).slice(0, 200)
  }
}
const pid = () => execFileSync("pgrep", ["-x", "vibest-desktop"], { encoding: "utf8" }).trim().split("\n").at(-1)
const front = async () => {
  const words = `tell application "System Events" to set frontmost of (first process whose unix id is ${pid()}) to true`
  try {
    execFileSync("osascript", ["-e", words], { timeout: 20_000 })
  } catch (error) {
    console.log("  not in front:", String(error.message).slice(0, 200))
  }
  await sleep(1000)
}
const keys = async (...codes) => {
  mac("keys", ...codes)
  await sleep(900)
}
// A click of the real mouse on what has that key.
const click = async (key) => {
  const node = nodes().find((n) => n.key === key)
  const [x, y] = mac("window", pid()).split(" ").map(Number)
  const [left, top, width, height] = node.bounds
  console.log(
    "  a click at",
    mac("click", Math.round(x + left + width / 2), Math.round(y + top + height / 2)) || key.slice(0, 20),
  )
  await sleep(1200)
}
const screen = (name) => execFileSync("screencapture", ["-x", OUT + "/screen-" + name + ".png"])

if (isMac) {
  console.log("the machine:", mac("access"))
  await front()
}

for (const [harness, session] of Object.entries(by)) {
  console.log("\n################ " + harness)
  const pane = await openTab(session)
  const mark = (what, ok, note = "") => {
    ;(table[what] ??= {})[harness] = (ok === undefined ? "–" : ok ? "works" : "FAULT") + (note ? " (" + note + ")" : "")
    console.log("  >>", what + ":", table[what][harness])
  }
  const shot = (name) => pic(harness + "-" + name)
  const rests = (seconds = 60) => until((all) => !has(all, new RegExp("^chat-now-" + pane)), seconds, "that it rests")
  const ask = async (text) => {
    await tap("chat-field-" + pane)
    await type(text)
    await enter()
  }
  const part = async (name, run) => {
    console.log("\n===== " + name)
    try {
      await run()
    } catch (error) {
      mark(name, false, "the walk itself broke: " + String(error.message).slice(0, 160))
    }
    await rests()
  }
  // The lines of the long answer that are drawn: the number of each, its upper and its lower edge.
  const lines = (all) =>
    all.flatMap((n) => {
      const [, number] = /The cart asks for plant (\d+)\b/.exec(n.name ?? "") ?? []
      return number && n.bounds ? [[Number(number), n.bounds[1], n.bounds[1] + n.bounds[3]]] : []
    })

  await part("An answer while it is written", async () => {
    await ask("Write a long answer")
    if (lines(await until((all) => lines(all).length > 0, 15, "the first line")).length === 0) {
      await shot("nothing-is-written-yet")
      await tap("chat-button-" + pane)
      return mark("An answer while it is written", undefined, "comes whole")
    }
    let highest = 0
    let [lost, below, seen] = [0, 0, 0]
    for (const from = Date.now(); Date.now() - from < 14_000; await sleep(20)) {
      const all = nodes()
      const now = lines(all)
      const dock = all.find((n) => n.key === "chat-dock-" + pane).bounds[1]
      const last = now.reduce((a, b) => (b[0] > a[0] ? b : a), [0, 0, 0])
      seen++
      if (last[0] < highest) lost++
      if (last[2] > dock + 1) below++
      highest = Math.max(highest, last[0])
    }
    await shot("writes")
    await shot("writes-further")
    const note = `${seen} looks, line ${highest}; the end was gone in ${lost}, behind the field in ${below}`
    mark("An answer while it is written", highest > 5 && lost === 0 && below <= seen / 20, note)

    // The person reads further up while it goes on, once it is longer than the window.
    await until((all) => lines(all).find(([, top]) => top > 60)?.[0] > 12, 90, "that it is longer than the window")
    const [left, , wide] = nodes().find((n) => n.key === "chat-" + pane).bounds
    await input({ type: "wheel", x: left + wide / 2, y: 300, dy: 400 })
    const places = new Set()
    const first = lines(nodes()).find(([, top]) => top > 120)
    for (const from = Date.now(); Date.now() - from < 4000; await sleep(30))
      places.add(lines(nodes()).find(([number]) => number === first?.[0])?.[1])
    await shot("reads-further-up")
    const toEnd = keyed(/^chat-to-end-/)
    if (toEnd) await tap(toEnd.key)
    await sleep(700)
    const [end, dock] = [lines(nodes()), nodes().find((n) => n.key === "chat-dock-" + pane).bounds[1]]
    await shot("back-at-the-end")
    const atEnd = Math.max(...end.map(([, , bottom]) => bottom)) > dock - 160 && !keyed(/^chat-to-end-/)
    mark(
      "Reads further up while it is written",
      first !== undefined && places.size === 1 && toEnd !== undefined && atEnd,
      `line ${first?.[0]} stood at ${[...places].join()}; a way to the end: ${toEnd !== undefined}`,
    )
    // To the terminal and back while it writes.
    await tap("pane-terminal-" + pane)
    await sleep(1500)
    await shot("writes-in-its-terminal")
    await tap("pane-chat-" + pane)
    await sleep(1200)
    await shot("writes-after-the-terminal")
    mark("To the terminal and back while it is written", lines(nodes()).length > 0 && !keyed(/^chat-to-end-/))
    await tap("chat-button-" + pane)
    await rests()
    await sleep(1500)
    await shot("written")
  })

  await part("Terminal and Chat, there at once", async () => {
    const took = []
    for (let turn = 0; turn < 4; turn++) {
      const before = nodes().findLast((n) => n.bounds && /^chat-(text|message)-/.test(n.key ?? ""))
      for (const [key, isThere] of [
        ["pane-terminal-", (all) => !has(all, /^chat-field-/)],
        ["pane-chat-", (all) => all.some((n) => n.key === before.key && n.bounds?.join() === before.bounds.join())],
      ]) {
        const from = Date.now()
        rune("input", "--compact", JSON.stringify([{ type: "tap", key: key + pane }]))
        while (!isThere(nodes()) && Date.now() - from < 8000) await sleep(10)
        took.push(Date.now() - from)
        await sleep(700)
      }
    }
    await shot("switched")
    mark(
      "Terminal and Chat, there at once",
      took.every((ms) => ms < 1000),
      "to the terminal, to the chat, ms: " + took.join(),
    )
  })

  await part("Send now at the end of a turn", async () => {
    const stays = []
    for (const [turn, wait] of [4500, 5600, 6200, 6800].entries()) {
      const text = `Look at the seed ${turn + 1}`
      await ask("Do the work")
      await until(hasWords(/all\.js|Run all tests/), 60, "the command that takes a while")
      const from = Date.now()
      await type(text)
      await sleep(Math.max(0, wait - (Date.now() - from)))
      rune("input", "--compact", JSON.stringify([{ type: "key", name: "Enter" }]))
      let now
      for (const at = Date.now(); !now && Date.now() - at < 1500; await sleep(20)) now = keyed(/^chat-now-\d+$/)
      if (now) await tap(now.key)
      await until(hasWords(new RegExp("Understood: .{0,3}" + text)), 40, "the answer to " + text)
      await rests()
      await sleep(5000)
      const all = nodes()
      const waiting = all.filter((n) => /^chat-back-\d+$/.test(n.key ?? "")).length
      const times = all.filter((n) => said(n).trim() === text).length
      stays.push(`${wait} ms: ${now ? "pressed" : "no button"}, waiting ${waiting}, stands ${times}`)
      if (waiting > 0 || turn === 3) await shot("send-now-at-the-end-" + (turn + 1))
    }
    mark(
      "Send now at the end of a turn",
      stays.every((row) => /waiting 0/.test(row)),
      stays.join("; "),
    )
  })

  await part("A turn that fails", async () => {
    await ask("Let the service fail for " + harness)
    await sleep(12_000)
    await rests()
    await shot("turn-failed")
    // In the chat: the panel and the message at the edge say it too.
    const [left, , wide] = nodes().find((n) => n.key === "chat-" + pane).bounds
    const inChat = (n) => n.bounds && n.bounds[0] >= left && n.bounds[0] < left + wide
    const why = nodes().filter((n) => inChat(n) && /no room for this conversation/.test(said(n)))
    mark("A turn that fails", why.length === 1, "its reason stands " + why.length + " times")
  })

  await part("Files with +", async () => {
    if (isMac) {
      await front()
      await click("chat-add-" + pane)
      await sleep(2500)
      screen(harness + "-files")
      // As a person who knows the path: Shift-Command-G, the path, Enter, and Enter again for "Open".
      execFileSync("pbcopy", { input: OUT + "/plant.png" })
      await keys("cmd+shift+5")
      await keys("cmd+9")
      screen(harness + "-files-path")
      await keys(36)
      await sleep(1500)
      screen(harness + "-files-chosen")
      await keys(36)
      await sleep(1500)
    } else {
      await tap("chat-add-" + pane)
      await input({ type: "file-dialog", path: OUT + "/plant.png" })
    }
    await sleep(1500)
    await shot("file-with-plus")
    const isAdded = has(nodes(), /^chat-remove-/)
    if (!isAdded) return mark("Files with +", false, "nothing added")
    await ask("What is in the picture")
    await until(hasWords(/picture came with your message/i), 60, "the answer about the picture")
    mark("Files with +", hasWords(/picture came with your message/i)(nodes()))
    await rests()
    await shot("file-with-plus-sent")
  })

  if (isMac)
    await part("Chinese with an input method", async () => {
      await front()
      console.log("  ", mac("source", "com.apple.inputmethod.SCIM.ITABC"))
      await front()
      await click("chat-field-" + pane)
      await keys(45, 34, 4, 0, 31)
      screen(harness + "-pinyin")
      await shot("pinyin")
      const composing = field()
      await keys(49)
      const chosen = field()
      // Enter while letters are being composed takes the letters and must not send.
      await keys(6, 4, 31, 45, 5)
      await keys(36)
      const letters = field()
      screen(harness + "-pinyin-enter")
      await keys(36)
      await rests()
      await sleep(1500)
      await shot("pinyin-sent")
      console.log("  ", mac("source", "com.apple.keylayout.US"))
      await front()
      const isSent =
        hasWords(/^\p{Script=Han}.*zhong/u)(nodes()) || nodes().some((n) => /\p{Script=Han}/u.test(n.name ?? ""))
      const note = [composing, chosen, letters].map((text) => JSON.stringify(text)).join(" → ")
      mark("Chinese with an input method", /\p{Script=Han}/u.test(chosen) && letters.length > 0 && isSent, note)
    })
}

const who = Object.keys(by)
const rows = Object.entries(table).map(([what, each]) => [what, ...who.map((harness) => each[harness] ?? "–")])
fs.writeFileSync(
  OUT + "/table-flow.md",
  [["", ...who], ["---", ...who.map(() => "---")], ...rows].map((row) => "| " + row.join(" | ") + " |").join("\n") +
    "\n",
)
console.log("\n" + fs.readFileSync(OUT + "/table-flow.md", "utf8"))
