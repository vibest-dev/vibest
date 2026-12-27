import childProcess from "node:child_process"
import fs from "node:fs"
import timers from "node:timers/promises"

const { OUT, MAC, CODES } = process.env
const sleep = timers.setTimeout

const sh = (command, args) =>
  new Promise((resolve) => {
    childProcess.execFile(command, args, { encoding: "utf8", timeout: 60_000 }, (error, out, err) =>
      resolve({ ok: error === null, out: `${out}${err}`.trim() }),
    )
  })

const osa = async (script) => {
  const { ok, out } = await sh("osascript", ["-e", `tell application "Terminal" to ${script}`])

  if (!ok) console.log(`Terminal did not answer: ${out}`)

  return out
}

const allow = async () => {
  const file = `${OUT}/dialog.png`
  await sh("screencapture", ["-x", file])
  const seen = (await sh(MAC, ["see", file])).out.split("\n").map((line) => line.split("\t"))
  const button = seen.find(([, , text]) => text === "Allow")

  if (button) await sh(MAC, ["click", button[0], button[1]])
  await sleep(2000)
}

const opened = async () => {
  for (let time = 0; time < 6; time++) {
    await sh("open", ["-a", "Terminal"])
    await sleep(15_000)
    const asked = osa("get id of windows")
    await sleep(8000)
    await allow()
    const id = /\d+/.exec(await asked)?.[0]

    if (id) return id
  }

  throw new Error("Terminal did not open")
}

const links = { 1: (await sh(CODES, ["link", "1"])).out, 2: (await sh(CODES, ["link", "2"])).out }
const count = {}

const tryOut = async (id, name, drawing, link) => {
  await osa(`do script "clear; ${CODES} ${drawing} ${link}" in selected tab of window id ${id}`)
  await sleep(1200)
  const file = `${OUT}/${name}-${drawing}-${link}.png`.replaceAll(" ", "-")
  await sh("screencapture", ["-x", "-o", `-l${id}`, file])

  const read = await Promise.all([
    ...["1", "2", "3"].map((times) => sh(MAC, ["qr", file, times])),
    sh("python3", [
      "-c",
      "import sys, zxingcpp, PIL.Image as i; print(*[b.text for b in zxingcpp.read_barcodes(i.open(sys.argv[1]).convert('L'))])",
      file,
    ]),
  ])
  const held = read.map(({ out }) => out === links[link])
  count[drawing] ??= { pictures: 0, never: 0, readings: 0 }
  count[drawing].pictures += 1
  count[drawing].never += held.includes(true) ? 0 : 1
  count[drawing].readings += held.filter(Boolean).length
  const row = held.map((each) => (each ? "yes" : "no ")).join(" ")
  console.log(`${name.padEnd(20)} ${drawing.padEnd(7)} ${link}  ${row}  ${(await sh(MAC, ["size", file])).out}`)
}

console.log("Vision x1 x2 x3, ZXing")

const all = async (id, name) => {
  for (const drawing of ["blocks", "lower"]) for (const link of ["1", "2"]) await tryOut(id, name, drawing, link)
}

const room = async (tab, profile, columns, rows) => {
  await osa(`set current settings of ${tab} to settings set "${profile}"`)
  await osa(`set number of columns of ${tab} to ${columns}`)
  await osa(`set number of rows of ${tab} to ${rows}`)
}

for (const mode of ["Light", "Dark"]) {
  if (mode === "Dark") {
    const dark = 'tell application "System Events" to tell appearance preferences to set dark mode to true'
    const asked = sh("osascript", ["-e", dark])
    await sleep(8000)
    await allow()
    console.log("dark:", (await asked).ok || (await sh("osascript", ["-e", dark])).out)
    await sh("killall", ["Terminal"])
    await sleep(3000)
  }

  const id = await opened()
  const tab = `selected tab of window id ${id}`
  const first = await osa(`get name of current settings of ${tab}`)
  const profiles = (await osa("get name of settings sets")).split(", ")
  console.log(`== ${mode}: a new window is "${first}"; there are ${profiles.join(", ")}`)

  for (const profile of profiles) {
    await room(tab, profile, 100, 40)
    await sleep(500)
    await all(id, `${mode} ${profile}`)
  }

  await sh("screencapture", ["-x", `${OUT}/${mode}-screen.png`])

  for (const profile of new Set([first, "Pro"])) {
    await room(tab, profile, 60, 30)
    await osa(`set font size of current settings of ${tab} to 18`)
    await sleep(500)
    await all(id, `${mode} ${profile} at 18`)
    await osa(`set font size of current settings of ${tab} to 11`)
  }
}

console.log(JSON.stringify(count, undefined, 1))
fs.writeFileSync(`${OUT}/count.json`, JSON.stringify(count))
process.exit(count.lower.never === 0 ? 0 : 1)
