import childProcess from "node:child_process"
import fs from "node:fs"
import timers from "node:timers/promises"
import util from "node:util"

const [system, way] = process.argv.slice(2)
const OUT = process.env.OUT
const HERE = import.meta.dirname
const APP = "dev.vibest.mobile"
const VIDEO = process.env.VIDEO
const android = system === "android"
const sleep = timers.setTimeout
const secrets = new Set()

const hidden = (text) =>
  [...secrets]
    .reduce((said, secret) => said.replaceAll(secret, "…"), String(text))
    .replace(/(link|token|code)=[^\s"']+/g, "$1=…")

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

const kept = { failed: 0, shown: false, scanned: false }

const note = (what, ok, row = {}) => {
  if (!ok) kept.failed += 1
  fs.appendFileSync(`${OUT}/proof.jsonl`, `${hidden(JSON.stringify({ system, way, what, ok, ...row }))}\n`)
  say(ok ? "ok  " : "FAIL", what, JSON.stringify(row))
}

const adb = (...args) => sh("adb", ["shell", ...args])
const udid = process.env.DEVICE
const simctl = (...args) => sh("xcrun", ["simctl", ...args])

const device = android
  ? {
      id: (await sh("adb", ["get-serialno"])).out,
      start: () => adb("am", "start", "-W", "-n", `${APP}/.MainActivity`),
      stop: () => adb("am", "force-stop", APP),
      open: (link) => adb("am", "start", "-a", "android.intent.action.VIEW", "-d", `'${link}'`, APP),
      picture: (file) => sh("sh", ["-c", `adb exec-out screencap -p > '${file}'`]),
    }
  : {
      id: udid,
      start: () => simctl("launch", udid, APP),
      stop: () => simctl("terminate", udid, APP),
      open: (link) => simctl("openurl", udid, link),
      picture: (file) => simctl("io", udid, "screenshot", file),
    }

const picture = (name) => device.picture(`${OUT}/pictures/${way}-${name}.png`)

const maestro = async (flow, env = {}) => {
  const done = await sh(
    "maestro",
    [
      "--device",
      device.id,
      "test",
      "--test-output-dir",
      `${OUT}/maestro`,
      ...Object.entries(env).flatMap(([name, value]) => ["-e", `${name}=${value}`]),
      `${HERE}/walk/${flow}.yaml`,
    ],
    { timeout: 900_000, env: { ...process.env, MAESTRO_DRIVER_STARTUP_TIMEOUT: "600000" } },
  )

  if (!done.ok) say(`${flow} failed\n${done.out.slice(-1500)}`)

  return done.ok
}

const sees = (text) => maestro("sees", { SEEN: text })

const listed = async () => JSON.parse((await sh("vibest", ["environment", "ls"])).stdout)
const phones = async () => (await listed()).phones ?? []

const until = async (test, ms) => {
  const begun = Date.now()

  while (Date.now() - begun < ms) {
    if (await test()) return Date.now() - begun
    await sleep(150)
  }

  return null
}

const isConnected = async () => (await phones().catch(() => []))[0]?.connected === true

const inTerminal = async (...command) => {
  const { stdout } = await (process.platform === "darwin"
    ? sh("sh", ["-c", 'script -q /dev/null "$@" < /dev/null', "sh", ...command])
    : sh("script", ["-qec", command.join(" "), "/dev/null"]))

  return stdout.replaceAll("\r", "")
}

const plain = (text) => util.stripVTControlCharacters(text)

const invite = async () => {
  const text = plain(await inTerminal("vibest", "environment", "invite"))
  const lines = text.split("\n").filter((line) => line.trim() !== "")
  const qr = lines.filter((line) => /^[ █▀▄]+$/.test(line))
  const link = lines.find((line) => line.startsWith("vibest://connect?link="))?.trim()
  const code = /--invite (\S+)/.exec(text)?.[1]

  for (const secret of [link, link?.split("link=")[1], decodeURIComponent(link ?? "").split(".")[1], code])
    if (secret) secrets.add(secret)

  return { link, code, qr, words: lines.filter((line) => !qr.includes(line)) }
}

const showCode = (qr) => {
  const rows = qr.flatMap((line) => {
    const cells = [...line]

    return [cells.map((cell) => cell === "█" || cell === "▀"), cells.map((cell) => cell === "█" || cell === "▄")]
  })

  const [width, height] = [640, 480]
  const size = Math.floor(440 / rows.length)
  const [left, top] = [(width - size * rows[0].length) >> 1, (height - size * rows.length) >> 1]
  const frame = Buffer.alloc(width * height, 200)

  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const cell = rows[Math.floor((y - top) / size)]?.[Math.floor((x - left) / size)]

      if (cell !== undefined) frame[y * width + x] = cell ? 16 : 235
    }

  fs.writeFileSync(`${VIDEO}.new`, frame)
  fs.renameSync(`${VIDEO}.new`, VIDEO)
}

const hideCode = () => fs.writeFileSync(VIDEO, Buffer.alloc(640 * 480, 128))

const uid = async () => /(?:userId=|appId=|uid[=:])(\d+)/.exec((await adb("dumpsys", "package", APP)).out)?.[1]

const withoutUdp = async () => {
  if (!android) {
    fs.writeFileSync("/tmp/trial.pf", "block return out quick proto udp from any to any port != 53\n")

    return sh("sudo", ["pfctl", "-E", "-f", "/tmp/trial.pf"])
  }

  const owner = await uid()

  for (const table of ["iptables", "ip6tables"]) {
    const done = await adb(
      table,
      "-A",
      "OUTPUT",
      "-m",
      "owner",
      "--uid-owner",
      owner,
      "-p",
      "udp",
      "!",
      "--dport",
      "53",
      "-j",
      "REJECT",
    )

    if (!done.ok) note(`${table} takes UDP away`, false, { says: done.out })
  }
}

const only = process.env.STEPS?.split(",")

const step = async (name, run) => {
  if (only !== undefined && !only.includes(name)) return

  try {
    await run()
  } catch (error) {
    note(`${name} broke`, false, { error: hidden(error.message) })
  }
}

fs.mkdirSync(`${OUT}/pictures`, { recursive: true })

if (android) {
  await sh("adb", ["root"])
  await sleep(5000)
  await sh("adb", ["wait-for-device"])
  await sh("adb", ["install", "-r", process.env.APK])
  await device.start()
  await sleep(30_000)
  await device.stop()
}

if (way === "relay") await withoutUdp()

for (let time = 1; time <= 3 && !kept.shown; time++) kept.shown = await maestro("connect")

note("the first page opens", kept.shown)

if (!kept.shown && android) {
  const { out } = await sh("adb", ["logcat", "-d", "-b", "crash,main", "-s", "AndroidRuntime", "DEBUG", "libc"])
  fs.writeFileSync(`${OUT}/crash.txt`, hidden(out))
  process.exit(1)
}

const forScript = (await sh("vibest", ["environment", "invite"])).stdout.trim().split("\n")

secrets.add(forScript[0].split("--invite ")[1])

note(
  "a script reads one line",
  forScript.length === 1 && /^vibest environment add \S+ --invite vbi1_\S+$/.test(forScript[0]),
)

const first = await invite()

fs.writeFileSync(`${OUT}/invite.txt`, `[QR code, ${first.qr.length} lines]\n${hidden(first.words.join("\n"))}\n`)

note(
  "a terminal shows the QR code, its link and the command",
  first.qr.length > 10 && first.link !== undefined && first.code !== undefined,
  {
    words: first.words.map(hidden),
  },
)

if (android && way === "direct" && VIDEO !== undefined) {
  showCode(first.qr)
  kept.scanned = await maestro("scan")
  hideCode()
  note("the camera reads the code from the terminal", kept.scanned)
}

if (!kept.scanned) {
  await device.open(first.link)
  note("the link opens the app, which asks first", await maestro("connected"))
}

note("the agents appear", await maestro("home"))

await until(isConnected, 20_000)

const [phone] = await phones()

note("vibest environment ls lists the phone", phone?.connected === true, {
  name: phone?.name,
  fields: Object.keys(phone ?? {}),
  phones: (await phones()).length,
  guests: (await listed()).guests.length,
  ownName: (await listed()).name,
})

const session = JSON.parse(fs.readFileSync(`${OUT}/sessions.json`, "utf8")).data
const { environmentId, projectId, sessionId } = session.find((each) => each.harness === "claude")
const CHAT = `vibest://agent/${environmentId}/${projectId}/${sessionId}`

await step("conversation", async () => {
  note("a question is asked and answered on the phone", await maestro("question", { CHAT, WHO: "claude" }))
  fs.copyFileSync(`${HERE}/../apps/vibest-mobile/assets/icon.png`, `${HERE}/walk/plant.png`)
  note("a photo of the phone reaches the agent", await maestro("photo", { CHAT, WHO: "claude" }))
})

await step("used code", async () => {
  if (!android) {
    await device.stop()
    await device.start()
  }

  await device.open(first.link)
  note("a used code says so", await maestro("used-code", { PICTURE: "used-code" }))
  await device.stop()
  await device.start()
  await until(isConnected, 60_000)
})

const network = async (on) => {
  if (android) for (const each of ["wifi", "data"]) await adb("svc", each, on ? "enable" : "disable")
}

await step("network", async () => {
  if (!android) return

  for (const seconds of [20, 150]) {
    await network(false)
    const begun = Date.now()

    if (seconds > 60) {
      await sleep(60_000)
      note("without a network the app says so", await sees(".*no internet connection.*"))
      await picture("no-network")
    }

    await sleep(Math.max(0, seconds * 1000 - (Date.now() - begun)))
    const left = await isConnected()
    const from = Date.now()
    await network(true)

    const up = await until(
      async () => !/Active default network: none/.test((await adb("dumpsys", "connectivity")).out),
      60_000,
    )

    const had = Date.now() - from
    const ms = await until(isConnected, 90_000)
    note(`back after ${seconds} s without a network`, ms !== null, {
      networkUpMs: up === null ? null : had,
      afterItMs: ms,
      stillListed: left,
    })
    note(
      "the app is connected again",
      await maestro("unseen", { SEEN: ".*no internet connection.*|.*does not answer.*" }),
    )
  }
})

const restart = async () => (await sh("vibest", ["server", "stop"])).ok && (await sh("vibest", ["server", "start"])).ok

await step("restart", async () => {
  for (let time = 0; time < 3; time++) {
    const done = await restart()
    const ms = await until(isConnected, 90_000)
    note("vibestd restarted, the phone is back by itself", done && ms !== null, { ms })
    await sleep(5000)
  }

  const at = `After the restart ${Date.now() % 1000}`
  await sh("vibest", ["send", sessionId, "--", at])
  await device.open(CHAT)
  note("the conversation goes on after it", await sees(`.*${at}.*`))
})

await step("revoke", async () => {
  const { name } = (await phones())[0]
  const done = await sh("vibest", ["environment", "revoke", name.toLowerCase()])
  note("vibest environment revoke takes the name in small letters", done.ok, { says: hidden(done.out).slice(0, 200) })
  note("nobody is left on the list", (await phones()).length === 0)
  note("the app says it was signed out", await maestro("signed-out", { PICTURE: "signed-out" }))
  await device.open(first.link)
  note("a used code says so with nobody on the list", await maestro("used-code", { PICTURE: "used-code-nobody" }))
  await restart()
  await device.stop()
  await device.start()
  note("it still says so after both started anew", await maestro("signed-out", { PICTURE: "signed-out-again" }))
})

await step("again", async () => {
  const { link } = await invite()
  await device.open(link)
  note(
    "a new code lets the same phone in again",
    (await maestro("connected")) && (await until(isConnected, 30_000)) !== null,
    {
      phones: (await phones()).length,
    },
  )
  await device.open(`vibest://computer/${environmentId}`)
  const gone = until(async () => (await phones()).length === 0, 120_000)
  note("the person removes the environment on the phone", await maestro("remove"))
  const ms = await gone
  note("the phone took itself off the list", ms !== null, { ms })
})

fs.writeFileSync(`${OUT}/sessions-after.json`, (await sh("vibest", ["ls", "--all"])).out)

const log = fs.readFileSync(`${process.env.HOME}/.vibest/vibestd.log`, "utf8")

note("no code stands in the log of vibestd", ![...secrets].some((secret) => log.includes(secret)), {
  lines: log.split("\n").length,
})

say(kept.failed === 0 ? "everything held" : `${kept.failed} did not hold`)

process.exit(kept.failed === 0 ? 0 : 1)
