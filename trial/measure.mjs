// measure.mjs android|iphone loopback|direct|relay: signs the phone app in and does with it what a person does all day, with a
// clock. The app tells every change of its connection to the port 8933 of this program (src/trial-marks.ts), so all times are
// of one clock. The way "relay" takes UDP away from the app. Rows go to $OUT/times.jsonl, pictures to $OUT/pictures. Only
// for the throw-away machine that world.sh made.
import childProcess from "node:child_process"
import dns from "node:dns/promises"
import fs from "node:fs"
import http from "node:http"
import timers from "node:timers/promises"

const [system, way] = process.argv.slice(2)
const OUT = process.env.OUT
const HERE = import.meta.dirname
const APP = "dev.vibest.mobile"
const RELAYS = ["use1-1", "usw1-1", "euc1-1", "aps1-1"].map((name) => `${name}.relay.n0.iroh.link`)
const LONG = (process.env.AWAY ?? "60,300,900").split(",").map(Number)
const sleep = timers.setTimeout

const hidden = (text) => String(text).replace(/(link|token|code)=[^\s"']+/g, "$1=…")
const say = (...words) => console.log(new Date().toISOString().slice(11, 19), hidden(words.join(" ")))

const sh = (command, args, options = {}) =>
  new Promise((resolve) => {
    childProcess.execFile(
      command,
      args,
      { encoding: "utf8", timeout: 240_000, maxBuffer: 64 << 20, ...options },
      (error, out, err) => resolve({ ok: error === null, out: `${out}${err}`.trim() }),
    )
  })

const note = (what, row) => {
  fs.appendFileSync(`${OUT}/times.jsonl`, `${JSON.stringify({ system, way, what, ...row })}\n`)
  say(what, JSON.stringify(row))
}

const marks = []
const waiting = new Set()

http
  .createServer(async (request, response) => {
    let raw = ""

    for await (const part of request) raw += part
    response.end("{}")
    if (request.method !== "POST") return
    const mark = { host: Date.now(), ...JSON.parse(raw) }
    marks.push(mark)
    fs.appendFileSync(`${OUT}/marks.jsonl`, `${hidden(JSON.stringify(mark))}\n`)
    for (const each of waiting) each()
  })
  .listen(8933, "127.0.0.1")

const next = (after, wanted, ms) =>
  new Promise((resolve) => {
    const end = (mark) => {
      clearTimeout(timer)
      waiting.delete(look)
      resolve(mark)
    }
    const look = () => {
      const found = marks.find((mark) => mark.host >= after && wanted(mark))
      if (found !== undefined) end(found)
    }
    const timer = setTimeout(end, ms)
    waiting.add(look)
    look()
  })

const live = (mark) => mark.what === "lists"
const down = (mark) => mark.what === "state" && mark.detail !== "live"

const adb = (...args) => sh("adb", ["shell", ...args])
const udid = process.env.DEVICE
const simctl = (...args) => sh("xcrun", ["simctl", ...args])

const device =
  system === "android"
    ? {
        id: (await sh("adb", ["get-serialno"])).out,
        start: () => adb("am", "start", "-W", "-n", `${APP}/.MainActivity`),
        stop: () => adb("am", "force-stop", APP),
        away: () => adb("input", "keyevent", "HOME"),
        open: (link) => adb("am", "start", "-a", "android.intent.action.VIEW", "-d", `'${link}'`, APP),
        picture: (file) => sh("sh", ["-c", `adb exec-out screencap -p > '${file}'`]),
      }
    : {
        id: udid,
        start: () => simctl("launch", udid, APP),
        stop: () => simctl("terminate", udid, APP),
        away: () => simctl("launch", udid, "com.apple.Preferences"),
        open: (link) => simctl("openurl", udid, link),
        picture: (file) => simctl("io", udid, "screenshot", file),
      }

const picture = (name) => device.picture(`${OUT}/pictures/${way}-${name}.png`)

const maestro = async (flow, env = {}) => {
  const done = await sh(
    "maestro",
    [
      ...["--device", device.id, "test", "--test-output-dir", `${OUT}/maestro`],
      ...Object.entries(env).flatMap(([name, value]) => ["-e", `${name}=${value}`]),
      `${HERE}/walk/${flow}.yaml`,
    ],
    { timeout: 900_000, env: { ...process.env, MAESTRO_DRIVER_STARTUP_TIMEOUT: "600000" } },
  )
  if (!done.ok) say(`${flow} failed\n${done.out.slice(-1500)}`)

  return done.ok
}

const uid = async () => {
  const { out } = await adb("dumpsys", "package", APP)

  return /(?:userId=|appId=|uid[=:])(\d+)/.exec(out)?.[1]
}

const tables = async (how, rule) => {
  const owner = await uid()

  for (const table of ["iptables", "ip6tables"]) {
    const done = await adb(table, how, "OUTPUT", "-m", "owner", "--uid-owner", owner, ...rule)
    if (!done.ok) say(`${table} ${how} failed: ${done.out}`)
  }
}

const NO_UDP = ["-p", "udp", "!", "--dport", "53", "-j", "REJECT"]
const NO_TCP = ["-p", "tcp", "!", "-o", "lo", "-j", "REJECT"]

const pf = (rules) => {
  fs.writeFileSync("/tmp/trial.pf", `${rules.join("\n")}\n`)

  return sh("sudo", rules.length === 0 ? ["pfctl", "-d"] : ["pfctl", "-E", "-f", "/tmp/trial.pf"])
}

const PF_NO_UDP = "block return out quick proto udp from any to any port != 53"

const relayAddresses = async () =>
  (await Promise.all(RELAYS.map((name) => dns.lookup(name, { all: true }).catch(() => [])))).flat()

const pfNoRelay = async () =>
  (await relayAddresses()).map(({ address }) => `block return quick proto tcp from any to ${address}`)
const standing = () => (way === "relay" ? [PF_NO_UDP] : [])

const vibestd = async () => {
  const { pid } = JSON.parse(fs.readFileSync(`${process.env.HOME}/.vibest/vibestd.json`, "utf8"))
  const [rss, time] = (await sh("ps", ["-o", "rss=,time=", "-p", String(pid)])).out.trim().split(/\s+/)
  const stat = system === "android" ? fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" ") : null
  const cpuMs = stat === null ? secondsOf(time) * 1000 : (Number(stat[11]) + Number(stat[12])) * 10

  return { pid, rssMb: Math.round(Number(rss) / 1024), cpuMs }
}

const secondsOf = (time) => time.split(/[:-]/).reduce((sum, part) => sum * 60 + Number(part), 0)

const idle = async (what, seconds) => {
  const before = await vibestd()
  await sleep(seconds * 1000)
  const after = await vibestd()
  note(what, {
    seconds,
    rssMb: after.rssMb,
    cpuMs: Math.round(after.cpuMs - before.cpuMs),
    samePid: before.pid === after.pid,
  })
}

const back = async (what, begin, ms, row = {}) => {
  const at = Date.now()
  await begin()
  const mark = await next(at, live, ms)
  const paths = marks.filter((each) => each.host >= at && each.what === "dialled").map(({ detail }) => detail)
  note(what, { ms: mark === undefined ? null : mark.host - at, paths, ...row })

  return mark !== undefined
}

const away = async (seconds) => {
  await device.away()
  await sleep(seconds * 1000)
  const alive = system !== "android" || (await adb("pidof", APP)).out !== ""
  await back(`back after ${seconds} s`, device.start, 120_000, { alive })
}

const only = process.env.STEPS?.split(",")

const step = async (name, run) => {
  if (only !== undefined && !only.includes(name)) return

  try {
    await run()
  } catch (error) {
    note(`${name} broke`, { error: hidden(error.message) })
  }
}

fs.mkdirSync(`${OUT}/pictures`, { recursive: true })
await step("idle", () => idle("vibestd before a phone", 60))

if (system === "android") {
  await sh("adb", ["root"])
  await sleep(5000)
  await sh("adb", ["wait-for-device"])
  await sh("adb", ["install", "-r", process.env.APK])
  await sh("adb", ["reverse", "tcp:8933", "tcp:8933"])
  await sh("adb", ["reverse", "tcp:8931", "tcp:8931"])
  await device.start()
  await sleep(30_000)
  await device.stop()
  if (way === "relay") await tables("-A", NO_UDP)
} else if (way === "relay") say((await pf(standing())).out)

const { port } = JSON.parse(fs.readFileSync(`${OUT}/server.json`, "utf8"))
if (system === "android" && way === "loopback") await sh("adb", ["reverse", `tcp:${port}`, `tcp:${port}`])

const linkOf = async () => {
  const answer = await fetch(`http://127.0.0.1:8931/link${way === "loopback" ? "?way=loopback" : ""}`)
  const { link } = await answer.json()

  return link.startsWith("vibest:") ? link : `vibest://connect?link=${encodeURIComponent(link)}`
}

const signIn = async () => {
  let shown = false

  for (let time = 1; time <= 3 && !shown; time++) shown = await maestro("connect")

  if (!shown && system === "android") {
    const { out } = await sh("adb", ["logcat", "-d", "-b", "crash,main", "-s", "AndroidRuntime", "DEBUG", "libc"])
    fs.writeFileSync(`${OUT}/crash.txt`, hidden(out))
    say(hidden(out).slice(-9000))
    process.exit(1)
  }

  const asked = Date.now()
  const link = await linkOf()
  note("the computer makes a code", { ms: Date.now() - asked })
  await device.open(link)
  const done = await maestro("connected")
  await picture("signed-in")

  return { link, done }
}

const { link: used, done: signedIn } = await signIn()
const row = marks.findLast((mark) => mark.what === "state")
note("signed in", { ok: signedIn && marks.some(live), state: row?.detail ?? null })
note("path after 5 s", { paths: marks.filter((mark) => mark.what === "path").map(({ detail }) => detail) })

const session = JSON.parse(fs.readFileSync(`${OUT}/sessions.json`, "utf8")).data
const chatOf = (harness) => {
  const { environmentId, projectId, sessionId } = session.find((each) => each.harness === harness)

  return `vibest://agent/${environmentId}/${projectId}/${sessionId}`
}

await step("sending", async () => {
  const at = Date.now()
  await maestro("speed", { CHAT: chatOf("pi") })
  const since = marks.filter((mark) => mark.host >= at)

  for (const send of since.filter((mark) => mark.what === "send")) {
    const sent = since.find((mark) => mark.what === "sent" && mark.host >= send.host)
    const writing = since.find((mark) => mark.what === "writing" && mark.host >= send.host)
    note("message", { sentMs: sent && sent.at - send.at, liveMs: writing && writing.at - send.at })
  }
})

await step("question", async () => {
  note("question answered", { ok: await maestro("question", { CHAT: chatOf("claude"), WHO: "claude" }) })
})

await step("cold", async () => {
  for (let time = 0; time < 5; time++) {
    await device.stop()
    await sleep(4000)
    await back("cold start", device.start, 60_000)
    await sleep(6000)
  }
})

await step("warm", async () => {
  for (let time = 0; time < 3; time++) await away(3)
  for (let time = 0; time < 5; time++) await away(10)
})

await step("idle", () => idle("vibestd with a phone that looks on", 180))

await step("network", async () => {
  for (const seconds of [15, 60]) {
    const at = Date.now()

    if (system === "android") {
      await adb("svc", "wifi", "disable")
      await adb("svc", "data", "disable")
    } else await pf(["block drop out quick proto udp from any to any port != 53", ...(await pfNoRelay())])
    await sleep(seconds * 1000)
    if (seconds === 60) await picture("no-network")
    const seen = marks.find((mark) => mark.host >= at && down(mark))
    const begin = async () => {
      if (system === "android") {
        await adb("svc", "wifi", "enable")
        await adb("svc", "data", "enable")
      } else await pf(standing())
    }
    const began = Date.now()
    await begin()
    const { sessionId } = session.find((each) => each.harness === "pi")
    await sh("vibest", ["send", sessionId, "--", "Count the plants"])
    const mark = await next(began, (each) => each.what === "event" || live(each), 120_000)
    note(`network away for ${seconds} s`, {
      noticedMs: seen === undefined ? null : seen.host - at,
      as: seen?.detail ?? null,
      ms: mark === undefined ? null : mark.host - began,
      by: mark?.what ?? null,
    })
    await sleep(15_000)
  }
})

await step("restart", async () => {
  for (let time = 0; time < 3; time++) {
    const at = Date.now()
    const done = await sh("vibest", ["server", "restart", "--yes"])
    const ready = Date.now()
    const lost = await next(at, down, 60_000)
    const mark = lost === undefined ? undefined : await next(lost.host, live, 120_000)
    note("vibestd restarted", {
      ok: done.ok,
      says: done.ok ? undefined : hidden(done.out).slice(-300),
      readyMs: ready - at,
      ms: mark === undefined ? null : mark.host - at,
      afterReadyMs: mark === undefined ? null : mark.host - ready,
    })
    await sleep(8000)
  }
})

for (const seconds of LONG) await step(`away ${seconds}`, () => away(seconds))

if (way !== "loopback") {
  await step("no relay", async () => {
    const block = async (on) => {
      if (system === "android") return tables(on ? "-I" : "-D", NO_TCP)
      await pf(on ? [...standing(), ...(await pfNoRelay())] : standing())
    }
    const at = Date.now()
    await block(true)
    await sleep(90_000)
    const lost = marks.find((mark) => mark.host >= at && down(mark))
    note("relay taken away from an open line", {
      stays: lost === undefined,
      lostMs: lost === undefined ? null : lost.host - at,
    })
    await device.stop()
    await back("cold start without a relay", device.start, 60_000)
    await picture("no-relay")
    const freed = Date.now()
    await block(false)
    const mark = await next(freed, live, 120_000)
    note("relay back", { ms: mark === undefined ? null : mark.host - freed })
  })

  await step("computer without relay", async () => {
    const addresses = (await relayAddresses()).filter(({ family }) => family === 4)
    const rule = (how, address) => sh("sudo", ["iptables", how, "OUTPUT", "-d", address, "-j", "REJECT"])
    await sh("vibest", ["server", "restart", "--yes"])
    if (system === "android") for (const { address } of addresses) await rule("-I", address)
    else await pf([PF_NO_UDP, ...(await pfNoRelay())])
    await sh("vibest", ["server", "restart", "--yes"])
    const asked = Date.now()
    const answer = await sh("vibest", ["device", "add"])
    note("vibest device add without a relay", { ms: Date.now() - asked, ok: answer.ok, says: hidden(answer.out) })
    if (system === "android") for (const { address } of addresses) await rule("-D", address)
    else await pf(standing())
    await sh("vibest", ["server", "restart", "--yes"])
    await next(Date.now(), live, 120_000)
  })

  await step("used code", async () => {
    await device.start()
    await device.open(used)
    await maestro("used-code")
  })

  await step("remove", async () => {
    await device.stop()
    await back("open before the removal", device.start, 60_000)
    const { data } = JSON.parse((await sh("vibest", ["device", "ls"])).out)
    note("vibest device ls", { rows: data.length, keys: Object.keys(data[0] ?? {}) })
    const at = Date.now()
    const answer = await sh("vibest", ["device", "remove", data[0].deviceId])
    const mark = await next(at, (each) => each.what === "state" && each.detail === "signed_out", 60_000)
    note("removed", { ok: answer.ok, ms: mark === undefined ? null : mark.host - at })
    await sleep(3000)
    await picture("removed")
    await device.stop()
    await sleep(3000)
    const again = Date.now()
    await device.start()
    const state = await next(again, (each) => each.what === "state" && each.detail !== "Connecting…", 60_000)
    note("removed phone starts again", { state: state?.detail ?? null })
  })
  await step("idle", () => idle("vibestd after the last phone", 60))
}

process.exit(signedIn ? 0 : 1)
