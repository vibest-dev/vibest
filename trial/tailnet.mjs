import childProcess from "node:child_process"
import fs from "node:fs"
import timers from "node:timers/promises"
import util from "node:util"

const [system, way] = ["android", "tailscale"]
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

const inside = (...command) => sh("sudo", ["ip", "netns", "exec", "pc", ...command])
const forward = (what) =>
  sh("sudo", ["iptables", what, "FORWARD", ...(what === "-I" ? ["1"] : []), "-i", "pc0", "-j", "DROP"])
const internet = async () =>
  (await inside("curl", "-s", "-m", "8", "-o", "/dev/null", "https://use1-1.relay.n0.iroh.link/")).ok
const restart = async () => (await sh("vibest", ["server", "stop"])).ok && (await sh("vibest", ["server", "start"])).ok

fs.mkdirSync(`${OUT}/pictures`, { recursive: true })
await sh("adb", ["root"])
await sleep(5000)
await sh("adb", ["wait-for-device"])
await sh("adb", ["install", "-r", process.env.APK])
await device.start()
await sleep(30_000)
await device.stop()

for (let time = 1; time <= 3 && !kept.shown; time++) kept.shown = await maestro("connect")

note("the first page opens", kept.shown)

const { link, words } = await invite()

fs.writeFileSync(`${OUT}/invite.txt`, `${hidden(words.join("\n"))}\n`)

const plainLink = decodeURIComponent(link ?? "")
const address = /,(100\.[\d.]+:\d+)$/.exec(plainLink)?.[1]
const port = Number(address?.split(":")[1])

note(
  "the link carries the Tailscale address of the computer",
  address !== undefined && port >= 20_000 && port < 30_000,
  {
    address,
  },
)

note("the computer reaches a relay before", await internet())
await forward("-I")
note("then it has no internet: no relay and no lookup can be asked", !(await internet()))

const without = `vibest://connect?link=${encodeURIComponent(plainLink.split("link=")[1].replace(`,${address}`, ""))}`

secrets.add(without)
await device.open(without)
note("control: the same link without the address does not connect", await maestro("no-answer"))
await device.stop()

const begun = Date.now()

await device.open(link)
note("with the address the phone comes in, over Tailscale alone", await maestro("connected"))
note("vibest environment ls lists the phone", (await until(isConnected, 30_000)) !== null, {
  seconds: Math.round((Date.now() - begun) / 1000),
})

const session = JSON.parse(fs.readFileSync(`${OUT}/sessions.json`, "utf8")).data
const { environmentId, projectId, sessionId } = session[0]
const CHAT = `vibest://agent/${environmentId}/${projectId}/${sessionId}`

note("a question is asked and answered on the phone", await maestro("question", { CHAT, WHO: "pi" }))

for (let time = 0; time < 3; time++) {
  const done = await restart()
  const ms = await until(isConnected, 90_000)
  note("vibestd restarted, the phone is back by itself", done && ms !== null, { ms })
  await sleep(5000)
}

const words1 = `After the restart ${Date.now() % 1000}`

await sh("vibest", ["send", sessionId, "--", words1])
await device.open(CHAT)
note("the conversation goes on after it", await sees(`.*${words1}.*`))
await device.stop()
await sleep(3000)
await device.start()
note("the app started anew and is back", (await until(isConnected, 60_000)) !== null)

await forward("-D")
note("the computer has its internet back", await internet())
await device.stop()
await restart()
await sleep(20_000)

const counted = async () => {
  const read = await inside(
    "sh",
    "-c",
    "cd /sys/class/net && cat tailscale0/statistics/rx_bytes tailscale0/statistics/tx_bytes eth0/statistics/rx_bytes eth0/statistics/tx_bytes",
  )
  const [rx, tx, ethRx, ethTx] = read.stdout.trim().split("\n").map(Number)

  return { rx, tx, ethRx, ethTx, ok: read.ok }
}

const less = (after, before) =>
  Object.fromEntries(["rx", "tx", "ethRx", "ethTx"].map((name) => [name, after[name] - before[name]]))

for (let time = 1; time <= 6; time++) {
  await device.stop()

  if (time % 2 === 0) await restart()
  await sleep(15_000)
  const ports = (await inside("ss", "-Hlun", "sport >= :20000 and sport < :30000")).stdout.trim().split(/\s+/)[3]
  const ping = (await sh("tailscale", ["ping", "--c", "1", address.split(":")[0]])).out.split("\n").at(-1)
  const start = await counted()
  await device.start()
  const ms = await until(isConnected, 60_000)
  await sleep(8000)
  const settled = await counted()
  await device.open(CHAT)
  await sees(`.*${words1}.*`)
  await sleep(4000)
  const opened = await counted()
  note(`start ${time} with relays at hand goes over Tailscale`, start.ok && opened.tx - settled.tx > 5000, {
    ms,
    ports,
    ping,
    onStart: less(settled, start),
    conversation: less(opened, settled),
  })
}

const log = fs.readFileSync(`${process.env.HOME}/.vibest/vibestd.log`, "utf8")

note("no code stands in the log of vibestd", ![...secrets].some((secret) => log.includes(secret)), {
  lines: log.split("\n").length,
})

say(kept.failed === 0 ? "everything held" : `${kept.failed} did not hold`)

process.exit(kept.failed === 0 ? 0 : 1)
