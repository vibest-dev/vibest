import childProcess from "node:child_process"
import fs from "node:fs"
import timers from "node:timers/promises"
import util from "node:util"

const { OUT, APK, WHICH } = process.env
const APP = "dev.vibest.mobile"
const isNew = WHICH === "after"
const sleep = timers.setTimeout
const secrets = new Set()
const kept = { failed: 0, shown: false }

const hidden = (text) =>
  [...secrets]
    .reduce((said, secret) => said.replaceAll(secret, "…"), String(text))
    .replace(/(link|token|code)=[^\s"']+/g, "$1=…")

const sh = (command, args) =>
  new Promise((resolve) => {
    childProcess.execFile(
      command,
      args,
      {
        encoding: "utf8",
        timeout: 900_000,
        maxBuffer: 64 << 20,
        env: { ...process.env, MAESTRO_DRIVER_STARTUP_TIMEOUT: "600000" },
      },
      (error, out, err) => resolve({ ok: error === null, out: `${out}${err}`.trim(), stdout: out }),
    )
  })

const note = (what, ok, row = {}) => {
  if (!ok) kept.failed += 1
  const line = hidden(JSON.stringify({ WHICH, what, ok, ...row }))
  fs.appendFileSync(`${OUT}/proof.jsonl`, `${line}\n`)
  console.log(new Date().toISOString().slice(11, 19), line)
}

const adb = (...args) => sh("adb", ["shell", ...args])
const open = (link) => adb("am", "start", "-a", "android.intent.action.VIEW", "-d", `'${link}'`, APP)
const picture = (name) => sh("sh", ["-c", `adb exec-out screencap -p > '${OUT}/pictures/${name}-${WHICH}.png'`])

const maestro = async (flow) => {
  const done = await sh("maestro", [
    "test",
    "--test-output-dir",
    `${OUT}/maestro`,
    `${import.meta.dirname}/walk/${flow}.yaml`,
  ])

  if (!done.ok) console.log(hidden(`${flow} failed\n${done.out.slice(-1500)}`))

  return done.ok
}

const page = async () => {
  for (let time = 0; time < 5; time++) {
    const { stdout } = await sh("adb", ["exec-out", "uiautomator", "dump", "/dev/tty"])

    if (stdout.includes("<hierarchy")) return stdout
    await sleep(1000)
  }

  return ""
}

const until = async (test, ms) => {
  const begun = Date.now()

  while (Date.now() - begun < ms) {
    if (await test()) return true
    await sleep(500)
  }

  return false
}

const invite = async () => {
  const { stdout } = await sh("script", ["-qec", "vibest environment invite", "/dev/null"])
  const lines = util.stripVTControlCharacters(stdout.replaceAll("\r", "")).split("\n")
  const link = lines.find((line) => line.startsWith("vibest://connect?link="))?.trim() ?? ""

  for (const secret of [link, link.split("link=")[1], decodeURIComponent(link).split(".")[1]])
    if (secret) secrets.add(secret)

  return link
}

const network = async (on) => {
  for (const each of ["wifi", "data"]) await adb("svc", each, on ? "enable" : "disable")
}

fs.mkdirSync(`${OUT}/pictures`, { recursive: true })

await sh("adb", ["root"])

await sleep(5000)

await sh("adb", ["wait-for-device"])

await sh("adb", ["install", "-r", APK])

await adb("am", "start", "-W", "-n", `${APP}/.MainActivity`)

await sleep(30_000)

await adb("am", "force-stop", APP)

for (let time = 1; time <= 3 && !kept.shown; time++) kept.shown = await maestro("connect")

note("the first page opens", kept.shown)

const [session] = JSON.parse(fs.readFileSync(`${OUT}/sessions.json`, "utf8")).data
const { environmentId, projectId, sessionId } = session

note("the agent gets a message", (await sh("vibest", ["send", sessionId, "--", "Check the sign"])).ok)

await open(await invite())

note("the phone comes in", await maestro("connected"))

const asks = async () => (await page()).includes("Please send me a photo")

note("Agents shows the words of the agent, which ask for something", await until(asks, 60_000))

await sleep(3000)

const calm = (await page()).includes("Nothing needs you")

note(isNew ? "no all-clear stands over them" : "an all-clear stands over them", calm !== isNew)

await picture("agents")

await open(`vibest://agent/${environmentId}/${projectId}/${sessionId}`)

note("the conversation opens", await until(asks, 60_000))

await network(false)

const begun = Date.now()
const strip = []

for (const at of [30, 60, 95, 130]) {
  await sleep(Math.max(0, begun + at * 1000 - Date.now()))
  strip.push({
    seconds: Math.round((Date.now() - begun) / 1000),
    says: /Showing what was last seen ([^."&]*)/.exec(await page())?.[1],
  })
}

await picture("strip")

note(
  isNew ? "the strip counts on" : "the strip still says just now",
  isNew ? /^\dm ago$/.test(strip.at(-1).says ?? "") : strip.at(-1).says === "just now",
  { strip },
)

await network(true)

note(
  "the strip goes when the phone is back",
  await until(async () => !/Showing what was last/.test(await page()), 90_000),
)

process.exit(kept.failed === 0 ? 0 : 1)
