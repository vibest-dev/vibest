import fs from "node:fs/promises"
import path from "node:path"

const root = path.resolve(import.meta.dirname, "../..")
const out = path.join(root, "walk-out")
const work = "/private/tmp/dg/walk/work"
const sock = "/tmp/walk.sock"

type Node = {
  role?: string
  key?: string
  name?: string
  value?: string
  states?: Array<string>
  bounds?: Array<number>
  children?: Array<Node>
}

type RunKind = "after-light" | "after-dark" | "before-light"

const run = async (argv: Array<string>, cwd = root) => {
  const p = Bun.spawn(argv, { cwd, stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr] = [await new Response(p.stdout).text(), await new Response(p.stderr).text()]

  if ((await p.exited) !== 0) {
    throw new Error(`${argv.join(" ").slice(0, 200)}: ${stderr.slice(0, 800)}${stdout.slice(0, 300)}`)
  }

  return stdout
}

const act = (...args: Array<string | number>) => run(["act", ...args.map(String)])

const inspect = (action: string, ...args: Array<string>) =>
  run(["rune", "inspect", action, "--socket", sock, ...args], work)

const nodes = async () => {
  const all: Array<Node> = []

  const walk = (n: Node) => {
    all.push(n)
    n.children?.forEach(walk)
  }

  walk(JSON.parse(await inspect("tree", "--compact")).tree.accessibility)

  return all
}

const appBinary = async (bundleDir: string) => {
  const bundle = path.join(bundleDir, "Vibest.app")

  const execName = (
    await run(["/usr/libexec/PlistBuddy", "-c", "Print :CFBundleExecutable", path.join(bundle, "Contents/Info.plist")])
  ).trim()

  return path.join(bundle, "Contents/MacOS", execName)
}

const screen = (await act("screen")).trim().split(" ").map(Number)

const runWalk = async (kind: RunKind, bundleDir: string, theme: "light" | "dark"): Promise<number> => {
  let bad = 0
  const bucket = kind.startsWith("before") ? "before" : "after"
  const picDir = path.join(out, bucket)
  const logDir = path.join(out, "logs", kind)
  await fs.mkdir(picDir, { recursive: true })
  await fs.mkdir(logDir, { recursive: true })
  await fs.rm(sock, { force: true })

  await run([
    "osascript",
    "-e",
    `tell application "System Events" to tell appearance preferences to set dark mode to ${theme === "dark" ? "true" : "false"}`,
  ]).catch(() => {})
  await Bun.sleep(600)

  const log = (...words: Array<string>) => {
    console.log(kind, ...words)

    return fs.appendFile(path.join(logDir, "log.txt"), words.join(" ") + "\n")
  }

  let frame = [0, 0, 1280, 820]

  const parkCursor = async () => {
    await act("move", frame[0]! + 12, frame[1]! + 12)
    await Bun.sleep(350)
  }

  const snap = async (filename: string) => {
    await parkCursor()
    await run(["screencapture", "-x", "-R", frame.join(","), path.join(picDir, filename)])
  }

  const dump = async (name: string) =>
    fs.writeFile(
      path.join(logDir, `${name}.tsv`),
      (await nodes())
        .map((n) =>
          [n.role, n.key, n.name, n.value, n.states?.join(" "), n.bounds?.map(Math.round).join(",")]
            .map((x) => x ?? "")
            .join("\t"),
        )
        .join("\n"),
    )

  const find = async (is: (n: Node) => boolean, what: string, seconds = 20) => {
    for (const end = Date.now() + seconds * 1000; ; await Bun.sleep(250)) {
      const found = (await nodes()).find(is)

      if (found !== undefined) return found

      if (Date.now() > end) throw new Error(`not found: ${what}`)
    }
  }

  const untilGone = async (is: (n: Node) => boolean, what: string, seconds = 15) => {
    for (const end = Date.now() + seconds * 1000; ; await Bun.sleep(250)) {
      if ((await nodes()).find(is) === undefined) return

      if (Date.now() > end) throw new Error(`still present: ${what}`)
    }
  }

  const byKey = (key: string, seconds?: number) => find((n) => n.key === key, key, seconds)

  const middle = (n: Node) => {
    const [x = 0, y = 0, w = 0, h = 0] = n.bounds ?? []

    return [frame[0]! + x + w / 2, frame[1]! + y + h / 2] as const
  }

  const press = async (n: Node) => {
    await act("click", ...middle(n))
    await Bun.sleep(450)
  }

  const ocrRect = async (rect: Array<number>): Promise<Array<readonly [number, number, string]>> => {
    const shot = path.join(logDir, "ocr-tmp.png")
    await run(["screencapture", "-x", "-R", rect.join(","), shot])
    const raw = (await act("words", shot)).trim()
    await fs.rm(shot, { force: true })

    if (!raw) return []

    return raw.split("\n").map((line) => {
      const [x, y, ...words] = line.split(" ")

      return [rect[0]! + Number(x) * rect[2]!, rect[1]! + Number(y) * rect[3]!, words.join(" ")] as const
    })
  }

  const pageBounds = async () => (await find((n) => n.name === "Page" && n.role === "group", "Page group")).bounds!

  const readPage = async () => {
    const pr = await pageBounds()

    return await ocrRect([frame[0]! + pr[0]!, frame[1]! + pr[1]!, pr[2]!, pr[3]!])
  }

  const pageScrollPoint = async () => {
    const pr = await pageBounds()

    return [frame[0]! + pr[0]! + pr[2]! * 0.5, frame[1]! + pr[1]! + pr[3]! * 0.35] as const
  }

  const step = async (name: string, what: () => Promise<string>) => {
    try {
      const said = await what()
      await log("ok  ", name, said)
    } catch (error) {
      bad++
      await log("FAIL", name, String(error))
      await dump(`fail-${name.replaceAll(/[^a-z0-9]+/gi, "-")}`).catch(() => {})
      await run([
        "screencapture",
        "-x",
        "-R",
        [0, 0, screen[2] ?? 1440, screen[3] ?? 900].join(","),
        path.join(logDir, `fail-${name.replaceAll(/[^a-z0-9]+/gi, "-")}.png`),
      ]).catch(() => {})
    }
  }

  const appBin = await appBinary(bundleDir)

  const slot = Bun.spawn(["bun", "acceptance/walk/walk.ts", "walk"], {
    cwd: root,
    stdout: Bun.file(path.join(logDir, "slot.log")),
    stderr: Bun.file(path.join(logDir, "slot-errors.log")),
  })

  let client: Bun.Subprocess | undefined

  try {
    for (
      let i = 0;
      !(await fs.readFile(path.join(logDir, "slot.log"), "utf8").catch(() => "")).includes("ready");
      i++
    ) {
      if (i > 240 || slot.exitCode !== null)
        throw new Error(await fs.readFile(path.join(logDir, "slot-errors.log"), "utf8"))
      await Bun.sleep(500)
    }

    await log("screen", JSON.stringify(screen), "appBin", appBin)

    client = Bun.spawn(
      [
        "env",
        "-i",
        "bash",
        "-c",
        `. ${work}/env.sh; cd ${work}; exec "${appBin}" --inspect-socket ${sock} --size 1280x820 --theme ${theme}`,
      ],
      { stdout: Bun.file(path.join(logDir, "client.log")), stderr: Bun.file(path.join(logDir, "client-errors.log")) },
    )

    for (let i = 0; ; i++) {
      if (
        await nodes().then(
          (all) => all.some((n) => n.key === "input"),
          () => false,
        )
      )
        break

      if (i > 120) {
        throw new Error(
          "no start page: " + (await fs.readFile(path.join(logDir, "client-errors.log"), "utf8")).slice(-800),
        )
      }

      await Bun.sleep(500)
    }

    frame = (await act("window", client.pid)).trim().split(" ").map(Number)
    await log("window", JSON.stringify(frame))

    await step("01-long-top-folded", async () => {
      await press(await byKey("attention"))
      const longLink = await byKey("pages/long.html", 20)
      await byKey("pages/short.html", 10)
      await press(longLink)
      await byKey("hub-page-comment-0", 25)
      await byKey("attention-switch", 10)
      await byKey("attention-card-handle", 10)
      await Bun.sleep(1200)
      const pr = await pageBounds()
      const ocr = await readPage()
      const joined = ocr.map(([, , w]) => w).join(" | ")

      if (!/Release 2\.4 Design Review/i.test(joined)) {
        throw new Error(`long page top missing title: ${joined}`)
      }

      await dump("01-long-top-folded")
      await snap(theme === "dark" ? "dark-01-long-top-folded.png" : "light-01-long-top-folded.png")

      return `pageBounds=${JSON.stringify(pr)} ocr=${joined.slice(0, 220)}`
    })

    if (kind === "before-light") {
      return bad
    }

    if (kind === "after-dark") {
      await step("04-dark-card-unfolded", async () => {
        await press(await byKey("attention-card-handle"))
        await find((n) => n.role === "button" && n.name === "Approve", "Approve button in unfolded card", 10)
        await untilGone((n) => n.key === "attention-switch", "thumbnail strip hidden while card unfolded", 10)
        await Bun.sleep(600)
        await dump("04-dark-card-unfolded")
        await snap("dark-04-card-unfolded.png")

        return "dark card unfolded"
      })

      return bad
    }

    await step("02-long-middle", async () => {
      const [sx, sy] = await pageScrollPoint()
      const pr = await pageBounds()
      const targetMaxY = frame[1]! + pr[1]! + pr[3]! * 0.45
      let foundMid: readonly [number, number, string] | undefined

      for (let i = 0; i < 25; i++) {
        await act("wheel", sx, sy, -30, 8)
        await Bun.sleep(250)
        const ocr = await readPage()
        foundMid = ocr.find(([, y, w]) => /Midpoint Architecture/i.test(w) && y <= targetMaxY)

        if (foundMid) break
      }

      if (!foundMid) {
        const ocr = await readPage()
        throw new Error(`did not reach Midpoint Architecture: ${ocr.map(([, , w]) => w).join(" | ")}`)
      }

      await Bun.sleep(500)
      await snap("light-02-long-middle.png")

      return `midAt=${Math.round(foundMid[1])} text=${foundMid[2]}`
    })

    let bottomLineY = 0

    await step("03-long-bottom", async () => {
      const [sx, sy] = await pageScrollPoint()
      let foundFinal: readonly [number, number, string] | undefined

      for (let i = 0; i < 35; i++) {
        await act("wheel", sx, sy, -45, 14)
        await Bun.sleep(250)
        const ocr = await readPage()
        foundFinal = ocr.find(([, , w]) => /FINAL LINE/i.test(w))

        if (foundFinal) break
      }

      for (let i = 0; i < 3; i++) {
        await act("wheel", sx, sy, -80, 15)
        await Bun.sleep(250)
      }

      await Bun.sleep(500)
      const ocr = await readPage()
      foundFinal = ocr.find(([, , w]) => /FINAL LINE/i.test(w))

      if (!foundFinal) {
        throw new Error(`FINAL LINE not visible at scroll end: ${ocr.map(([, , w]) => w).join(" | ")}`)
      }

      const sw = await byKey("attention-switch")
      const card = await byKey("attention-card")
      const switchTop = frame[1]! + (sw.bounds?.[1] ?? 0)
      const cardTop = frame[1]! + (card.bounds?.[1] ?? 0)
      bottomLineY = foundFinal[1]

      await dump("03-long-bottom")
      await snap("light-03-long-bottom.png")

      return `finalLineY=${Math.round(bottomLineY)} switchTop=${Math.round(switchTop)} cardTop=${Math.round(cardTop)}`
    })

    await step("04-long-card-unfolded", async () => {
      await press(await byKey("attention-card-handle"))
      await find((n) => n.role === "button" && n.name === "Approve", "Approve button in unfolded card", 10)
      await untilGone((n) => n.key === "attention-switch", "thumbnail strip hidden while card unfolded", 10)
      await Bun.sleep(600)
      await dump("04-long-card-unfolded")
      await snap("light-04-card-unfolded.png")

      return "card unfolded over bottom of long page"
    })

    await step("05-long-card-refolded", async () => {
      await press(await byKey("attention-card-handle"))
      await byKey("attention-switch", 10)
      await untilGone((n) => n.role === "button" && n.name === "Approve", "Approve hidden after refolding", 10)
      await Bun.sleep(600)
      const ocr = await readPage()
      const foundFinal = ocr.find(([, , w]) => /FINAL LINE/i.test(w))

      if (!foundFinal) {
        throw new Error(`FINAL LINE missing after refold: ${ocr.map(([, , w]) => w).join(" | ")}`)
      }

      const delta = Math.abs(foundFinal[1] - bottomLineY)
      await dump("05-long-card-refolded")
      await snap("light-05-card-refolded.png")

      return `finalLineY=${Math.round(foundFinal[1])} prevY=${Math.round(bottomLineY)} delta=${delta.toFixed(1)}`
    })

    await step("06-short-page", async () => {
      await press(await byKey("attention-thumb-1"))
      await byKey("hub-page-comment-0", 25)
      await Bun.sleep(1000)
      const ocr = await readPage()
      const joined = ocr.map(([, , w]) => w).join(" | ")

      if (!/Short Release Summary/i.test(joined)) {
        throw new Error(`short page missing title: ${joined}`)
      }

      await dump("06-short-page")
      await snap("light-06-short-page.png")

      return `ocr=${joined.slice(0, 220)}`
    })

    await step("07-comment-field-open", async () => {
      const ocr = await readPage()
      const target = ocr.find(([, , w]) => /Ship Checklist/i.test(w))

      if (!target) {
        throw new Error(`could not locate Ship Checklist via OCR: ${JSON.stringify(ocr)}`)
      }

      await press(await byKey("hub-page-comment-0"))
      await byKey("hub-page-bar-0", 10)
      await Bun.sleep(300)
      await act("move", target[0], target[1])
      await Bun.sleep(250)
      await act("click", target[0], target[1])
      const field = await find((n) => Boolean(n.key?.startsWith("hub-page-field-0-")), "open comment field", 15)
      const bar = await byKey("hub-page-bar-0", 10)
      const sw = await byKey("attention-switch", 10)
      await Bun.sleep(500)
      await dump("07-comment-field-open")
      await snap("light-07-comment-field-open.png")

      return `field=${field.key} bounds=${JSON.stringify(field.bounds?.map(Math.round))} bar=${JSON.stringify(bar.bounds?.map(Math.round))} switch=${JSON.stringify(sw.bounds?.map(Math.round))}`
    })
  } catch (error) {
    bad++
    await log("FAIL", String(error))
    await run([
      "screencapture",
      "-x",
      "-R",
      [0, 0, screen[2] ?? 1440, screen[3] ?? 900].join(","),
      path.join(logDir, "fail-top.png"),
    ]).catch(() => {})
  } finally {
    client?.kill()
    await client?.exited
    slot.kill("SIGTERM")
    await slot.exited
  }

  return bad
}

const main = async () => {
  let failures = 0
  failures += await runWalk("after-light", "/tmp/walk-bundles/after", "light")
  failures += await runWalk("after-dark", "/tmp/walk-bundles/after", "dark")
  failures += await runWalk("before-light", "/tmp/walk-bundles/before", "light")
  process.exit(failures === 0 ? 0 : 1)
}

await main()
