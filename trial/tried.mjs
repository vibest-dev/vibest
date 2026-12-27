import childProcess from "node:child_process"
import fs from "node:fs"
import timers from "node:timers/promises"

const { OUT, FILES, MAC, DEVICE, HOME } = process.env
const TRIAL = `${HOME}/Vibest-phone`
const TASK = "What does this project do?"
const sleep = timers.setTimeout
const secrets = new Set()
const kept = { failed: 0 }

const hidden = (text) =>
  [...secrets]
    .reduce((said, secret) => said.replaceAll(secret, "…"), String(text))
    .replace(/(link|token|code)=[^\s"']+/g, "$1=…")
    .replace(/vbi1_\S+/g, "…")

const say = (...words) => console.log(new Date().toISOString().slice(11, 19), hidden(words.join(" ")))

const sh = (command, args, options = {}) =>
  new Promise((resolve) => {
    childProcess.execFile(
      command,
      args,
      { encoding: "utf8", timeout: 240_000, maxBuffer: 64 << 20, ...options },
      (error, out, err) => resolve({ ok: error === null, out: `${out}${err}`.trim(), stdout: out }),
    )
  })

const note = (what, ok, row = {}) => {
  if (!ok) kept.failed += 1
  fs.appendFileSync(`${OUT}/proof.jsonl`, `${hidden(JSON.stringify({ what, ok, ...row }))}\n`)
  say(ok ? "ok  " : "FAIL", what, JSON.stringify(row))
}

const step = async (name, run) => {
  say(`== ${name}`)

  try {
    await run()
  } catch (error) {
    note(`${name} broke`, false, { error: hidden(error.message) })
  }
}

const wait = async (look, ms = 60_000) => {
  const begun = Date.now()

  while (Date.now() - begun < ms) {
    const found = await look()

    if (found) return found
    await sleep(300)
  }

  return undefined
}

const folder = (...command) => sh("sh", ["-c", '. "$(dirname "$0")/env.sh"; "$@"', `${TRIAL}/parts/tried`, ...command])
const phones = async () => JSON.parse((await folder("vibest", "environment", "ls")).stdout).phones ?? []
const isConnected = async () => (await phones().catch(() => []))[0]?.connected === true

const osa = async (script) => {
  const { ok, out } = await sh("osascript", ["-e", script], { timeout: 60_000 })

  if (!ok) say(`Terminal did not answer: ${out}`)

  return ok ? out : ""
}

const windows = async () => (await osa('tell application "Terminal" to get id of windows')).match(/\d+/g) ?? []
const words = (id) => osa(`tell application "Terminal" to get contents of selected tab of window id ${id}`)
const type = (id, line) => osa(`tell application "Terminal" to do script "${line}" in selected tab of window id ${id}`)

const PICTURES = `${OUT}/pictures`

const snap = async (id, name) => {
  const file = `${PICTURES}/${name}.png`
  await sh("screencapture", ["-x", "-o", `-l${id}`, file])
  await sh("screencapture", ["-x", `${PICTURES}/${name}-screen.png`])

  return file
}

const doubleClick = async (name) => {
  const before = (await sh("pgrep", ["-x", "Terminal"])).ok ? await windows() : []
  await sh("open", [`${TRIAL}/${name}.command`])

  return wait(async () => (await windows()).find((id) => !before.includes(id)))
}

const until = async (id, pattern, ms) => {
  const seen = await wait(async () => {
    const text = await words(id)

    return pattern.test(text) && text
  }, ms)

  return seen ?? (await words(id))
}

const linkIn = (text) => {
  const lines = text.split("\n").map((line) => line.trim())
  const from = lines.findIndex((line) => line.startsWith("vibest://connect?link="))

  if (from < 0) return undefined
  const more = lines.slice(from + 1)
  const end = more.findIndex((line) => !/^[A-Za-z0-9%._~+/=-]{20,}$/.test(line))

  return [lines[from], ...more.slice(0, end < 0 ? 0 : end)].join("")
}

const readable = (text) =>
  hidden(
    text
      .split("\n")
      .filter((line) => line.trim() !== "" && !/^[ █▀▄]+$/.test(line))
      .join("\n"),
  )

const maestro = async (flow, env = {}) => {
  const done = await sh(
    "maestro",
    [
      "--device",
      DEVICE,
      "test",
      "--test-output-dir",
      `${OUT}/maestro`,
      ...Object.entries(env).flatMap(([name, value]) => ["-e", `${name}=${value}`]),
      `${import.meta.dirname}/walk/${flow}.yaml`,
    ],
    { timeout: 900_000, env: { ...process.env, MAESTRO_DRIVER_STARTUP_TIMEOUT: "600000" } },
  )

  if (!done.ok) say(`${flow} failed\n${done.out.slice(-1500)}`)

  return done.ok
}

const tappedAgain = () =>
  fs
    .readdirSync(`${OUT}/maestro`, { recursive: true })
    .map(String)
    .filter((name) => /-did-not-\w+\.png$/.test(name))

const client = async () => {
  const pid = (await sh("pgrep", ["-f", "Vibest Phone.app/Contents/MacOS/vibest-desktop"])).stdout.trim().split("\n")[0]
  const all = (await sh(MAC, ["windows"])).stdout.trim().split("\n").map(JSON.parse)

  return all.find((each) => String(each.pid) === pid && each.width > 300)
}

const see = async (file) =>
  (await sh(MAC, ["see", file])).stdout
    .trim()
    .split("\n")
    .map((line) => line.split("\t"))
    .map(([x, y, text]) => ({ x: Number(x), y: Number(y), text }))

const own = async () =>
  (await sh("vibest", ["api", "server.ping"])).ok && fs.readFileSync(`${HOME}/.vibest/vibestd.json`, "utf8")

const running = async () => {
  const mine = String(process.pid)
  const { stdout } = await sh("ps", ["-axww", "-o", "pid=,ppid=,command="])

  const named = stdout
    .split("\n")
    .filter((line) => line.includes(TRIAL) && !line.includes("tried") && !line.trim().startsWith(mine))

  const cwd = (await sh("lsof", ["-a", "-d", "cwd", "-u", process.env.USER, "-Fpcn"])).stdout
  const inside = [...cwd.matchAll(/p(\d+)\nc(.*)\nfcwd\nn(.*)/g)].filter(([, , , at]) => at.startsWith(TRIAL))

  return [...named.map((line) => line.trim()), ...inside.map(([, pid, name, at]) => `${pid} ${name} in ${at}`)]
}

const readings = async (file) => {
  const ask = async (...args) => (await sh(MAC, ["qr", file, ...args])).stdout.trim()

  return {
    asItIs: await ask("1"),
    twice: await ask("2"),
    threeTimes: await ask("3"),
    zbar: (await sh("zbarimg", ["-q", "--raw", file])).stdout.trim(),
    moreWhite: await ask("1", "margin"),
    moreWhiteTwice: await ask("2", "margin"),
  }
}

const invited = async (picture, colours = "Basic") => {
  const begun = Date.now()
  const id = await doubleClick("Connect my phone")
  const text = await until(id, /This window can be closed/, 120_000)
  const ms = Date.now() - begun
  fs.writeFileSync(`${OUT}/private/${picture}.txt`, text)
  const link = linkIn(text)

  for (const secret of [link, link?.split("link=")[1], /--invite (\S+)/.exec(text)?.[1]])
    if (secret) secrets.add(secret)

  await sleep(1000)
  const file = await snap(id, picture)
  note("Connect my phone.command shows a code and its link", link !== undefined, { colours, ms })
  const read = Object.entries(await readings(file)).map(([way, found]) => [way, link !== undefined && found === link])
  note(
    "the QR code of the picture is the printed link",
    read.some(([way, same]) => same && !way.startsWith("more")),
    { colours, ...Object.fromEntries(read), pixels: (await sh(MAC, ["size", file])).stdout.trim() },
  )

  return link
}

const enter = (link) => sh("xcrun", ["simctl", "openurl", DEVICE, link])

const allow = async () => {
  for (let time = 0; time < 3; time++) {
    const file = `${OUT}/private/dialog-${Date.now()}.png`
    await sh("screencapture", ["-x", file])
    const button = (await see(file)).find(({ text }) => text === "Allow")

    if (button === undefined) return
    say("this Mac asks for a permission: Allow")
    await sh(MAC, ["click", String(button.x), String(button.y)])
    await sleep(2000)
  }
}

const ownBefore = await own()

await step("this script reads Terminal", async () => {
  await sh("open", ["-a", "Terminal"])
  await sleep(5000)
  const asked = windows()
  await sleep(5000)
  await allow()
  await asked

  if ((await windows()).length > 0) return
  note("this script reads Terminal", false)
  process.exit(1)
})

await step("place.sh", async () => {
  const placed = await sh("sh", [`${FILES}/place.sh`, TRIAL, FILES])
  fs.writeFileSync(`${OUT}/place.txt`, placed.out)
  note("place.sh makes the folder", placed.ok && /^signed$/m.test(placed.out), {
    says: placed.out.split("\n").slice(0, 12).join("\n"),
    holds: fs.readdirSync(TRIAL),
  })
})

await step("Connect my phone", async () => {
  note("the app opens on its first page", (await maestro("connect")) || (await maestro("connect")))
  const link = await invited("01-connect-my-phone")
  await enter(link)
  note("the phone comes in and shop stands under Projects", await maestro("tried-in", { PICTURE: "02-phone-in" }), {
    tappedAgain: tappedAgain(),
  })
  await wait(isConnected, 20_000)
  const list = await phones()
  note("the phone stands in vibest environment ls", list.length === 1 && list[0].connected, { name: list[0]?.name })
})

await step("Start", async () => {
  const id = await doubleClick("Start")
  const text = await until(id, /Vibest Phone is open|did not open|rror/, 120_000)
  note("Start.command opens the client", text.includes("Vibest Phone is open"), { says: readable(text) })
  const window = await wait(client, 30_000)
  await sleep(5000)
  await allow()
  const seen = await see(await snap(window?.id, "03-client"))
  note(
    "the client shows shop",
    seen.some(({ text }) => /shop/i.test(text)),
    { sees: seen.map(({ text }) => text) },
  )
})

const terminals = async () => {
  const list = (await folder("hc", "ls", "--json")).stdout
  const addresses = [...list.matchAll(/"address": *"([^"]+)"/g)].map(([, address]) => address)
  const screens = await Promise.all(addresses.map(async (address) => (await folder("hc", "read", address)).out))

  return addresses.map((address, n) => ({ address, screen: screens[n] }))
}

const asksTrust = async () => (await terminals()).find(({ screen }) => /trust/i.test(screen))

await step("an agent from the phone", async () => {
  const started = await maestro("tried-new")
  note("the phone starts an agent with a task", started, { tappedAgain: tappedAgain() })
  const asks = await wait(asksTrust, 40_000)

  if (asks === undefined) {
    note("Claude Code did not ask for trust", true, {
      screens: (await terminals()).map(({ screen }) => screen.slice(-600)),
    })
  } else {
    say(`Claude Code asks:\n${asks.screen}`)
    await sh("xcrun", ["simctl", "io", DEVICE, "screenshot", `${PICTURES}/04-phone-while-it-asks.png`])
    const yes = /❯[^\n]*yes/i.test(asks.screen)
    await sh("open", [`${TRIAL}/parts/Vibest Phone.app`])
    await sleep(2000)
    await allow()
    const window = await client()
    const file = await snap(window.id, "05-client-with-the-agent")
    const row = (await see(file)).find(({ text }) => /what does this/i.test(text))
    const scale = Number((await sh(MAC, ["size", file])).stdout.split(" ")[0]) / window.width

    if (row !== undefined) await sh(MAC, ["click", String(window.x + row.x / scale), String(window.y + row.y / scale)])
    await sleep(3000)
    const opened = await see(await snap(window.id, "06-client-asks-for-trust"))
    note(
      "the client shows the question for trust",
      opened.some(({ text }) => /trust/i.test(text)),
      {
        sees: opened.map(({ text }) => text),
        row: row?.text,
        yesIsMarked: yes,
      },
    )

    if (!yes) await sh(MAC, ["key", "125"])
    await sleep(500)
    await sh(MAC, ["key", "36"])
    const gone = await wait(async () => (await asksTrust()) === undefined, 15_000)
    note("the answer given in the client counts", gone === true, { keys: yes ? "Enter" : "arrow down, Enter" })

    if (!gone) for (const key of yes ? ["enter"] : ["down", "enter"]) await folder("hc", "keys", asks.address, key)
  }

  note("the agent answers on the phone", await maestro("sees", { SEEN: "Understood: .*" }))
  await sh("xcrun", ["simctl", "io", DEVICE, "screenshot", `${PICTURES}/07-phone-answered.png`])
  const window = await client()

  if (window) await snap(window.id, "08-client-answered")
})

await step("Commands", async () => {
  const id = await doubleClick("Commands")
  await until(id, /Try: vibest environment ls/, 60_000)
  await sleep(1500)
  await type(id, "vibest environment ls")
  const listed = await until(id, /connected/, 20_000)
  const [phone] = await phones()
  note("vibest environment ls lists the phone in that terminal", phone !== undefined && listed.includes(phone.name), {
    says: readable(listed),
  })
  await snap(id, "09-commands")
  await type(id, `vibest environment revoke ${phone.name}`)
  const none = await wait(async () => (await phones()).length === 0, 20_000)
  note("vibest environment revoke takes it off the list", none === true, {
    says: readable(await words(id)).slice(-600),
  })
  await snap(id, "10-revoked")
  note("the phone says it was signed out", await maestro("signed-out", { PICTURE: "11-phone-signed-out" }))
})

const stopped = async (picture) => {
  say(`runs before Stop: ${(await running()).join("\n")}`)
  const id = await doubleClick("Stop")
  const text = await until(id, /into the Bin/, 120_000)
  await sleep(3000)
  await snap(id, picture)
  const left = await running()
  note("Stop.command says what it ended", /into the Bin/.test(text), { says: readable(text) })
  note(
    "nothing of the folder runs, but for the shell of Commands",
    left.every((line) => /zsh/.test(line)),
    { left },
  )
}

await step("Stop", async () => {
  await stopped("12-stop")
  const now = await own()
  note("the Mac's own Vibest was not touched", ownBefore !== false && now === ownBefore, {
    phones: JSON.parse((await sh("vibest", ["environment", "ls"])).stdout).phones?.length,
    projects: (await sh("vibest", ["project", "ls"])).out.slice(0, 300),
  })
})

await step("Connect my phone once more", async () => {
  await osa('tell application "Terminal" to set default settings to settings set "Pro"')
  const link = await invited("13-connect-again-dark", "Pro")
  await enter(link)
  note("a new code lets the phone in again", await maestro("tried-in", { PICTURE: "14-phone-in-again" }))
})

await step("Stop and Start", async () => {
  await stopped("16-stop-again")
  const begun = Date.now()
  const id = await doubleClick("Start")
  const text = await until(id, /Vibest Phone is open|did not open|rror/, 120_000)
  const back = await wait(isConnected, 90_000)
  note("after Stop and Start the phone is back by itself", back === true, {
    ms: Date.now() - begun,
    says: readable(text),
  })
  const window = await wait(client, 30_000)
  await sleep(4000)

  const { width } = window
  await sh(MAC, ["click", String(window.x + width - 402), String(window.y + 26)])
  await sleep(3000)
  const shown = await see(await snap(window.id, "17-client-again"))
  note(
    "the conversation of before can still be read in the client",
    shown.some(({ text }) => /Understood/.test(text)),
    { sees: shown.map(({ text }) => text) },
  )
  note("shop is still there", (await folder("vibest", "project", "ls", "--all")).out.includes("shop"))

  for (const colours of ["Basic", "Homebrew", "Ocean", "Novel", "Grass"]) {
    await osa(`tell application "Terminal" to set default settings to settings set "${colours}"`)
    await invited(`19-${colours}`, colours)
  }

  await stopped("18-stop-at-the-end")
})

const log = fs.readFileSync(`${TRIAL}/data/vibest/vibestd.log`, "utf8")

note("no code stands in the log of vibestd", ![...secrets].some((secret) => log.includes(secret)), {
  lines: log.split("\n").length,
})

say(kept.failed === 0 ? "everything held" : `${kept.failed} did not hold`)

process.exit(kept.failed === 0 ? 0 : 1)
