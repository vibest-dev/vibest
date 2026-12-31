import fs from "node:fs/promises"
import path from "node:path"

const root = path.resolve(import.meta.dirname, "../..")
const out = path.join(root, "walk-out")
const work = "/private/tmp/dg/walk/work"
const sock = "/tmp/walk.sock"
const appBundle = path.join(root, "packages/desktop/target/bundle/Vibest.app")

type Node = {
  role?: string
  key?: string
  name?: string
  value?: string
  states?: Array<string>
  bounds?: Array<number>
  children?: Array<Node>
}

type WalkUrls = {
  ifaceName: string
  ip: string
  pricingUrl: string
  aboutUrl: string
  httpsUrl: string
  hangUrl: string
  setupUrl: string
  usageUrl: string
  appUrl: string
}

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

const send = async (...events: Array<object>) => {
  await inspect("input", "--compact", JSON.stringify(events))
  await Bun.sleep(400)
}

const tap = (key: string) => send({ type: "tap", key })
const KEY = { enter: 36, escape: 53 }

const execName = (
  await run(["/usr/libexec/PlistBuddy", "-c", "Print :CFBundleExecutable", path.join(appBundle, "Contents/Info.plist")])
).trim()

const appBin = path.join(appBundle, "Contents/MacOS", execName)

const go = async (theme: string): Promise<number> => {
  let bad = 0
  const dir = path.join(out, theme)
  await fs.mkdir(dir, { recursive: true })
  await fs.rm(sock, { force: true })

  const log = (...words: Array<string>) => {
    console.log(theme, ...words)

    return fs.appendFile(path.join(dir, "log.txt"), words.join(" ") + "\n")
  }

  let count = 0
  let frame = [0, 0, 1440, 900]

  const picture = async (name: string) => {
    const file = `${String(++count).padStart(2, "0")}-${name}.png`
    await run(["screencapture", "-x", "-R", frame.join(","), path.join(dir, file)]).catch((error) => log(String(error)))
  }

  const dump = async (name: string) =>
    fs.writeFile(
      path.join(dir, `${name}.tsv`),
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

      if (Date.now() > end) throw new Error("not there: " + what)
    }
  }

  const untilGone = async (is: (n: Node) => boolean, what: string, seconds = 15) => {
    for (const end = Date.now() + seconds * 1000; ; await Bun.sleep(250)) {
      if ((await nodes()).find(is) === undefined) return

      if (Date.now() > end) throw new Error("still there: " + what)
    }
  }

  const byKey = (key: string, seconds?: number) => find((n) => n.key === key, key, seconds)

  const byText = (wanted: string, seconds?: number) =>
    find((n) => n.name === wanted || n.value === wanted, `text "${wanted}"`, seconds)

  const middle = (n: Node) => {
    const [x = 0, y = 0, w = 0, h = 0] = n.bounds ?? []

    return [frame[0]! + x + w / 2, frame[1]! + y + h / 2] as const
  }

  const press = async (n: Node) => {
    await act("click", ...middle(n))
    await Bun.sleep(500)
  }

  const lines = async (rect: Array<number>): Promise<Array<readonly [number, number, string]>> => {
    const shot = path.join(dir, "ocr-tmp.png")
    await run(["screencapture", "-x", "-R", rect.join(","), shot])
    const raw = (await act("words", shot)).trim()
    await fs.rm(shot, { force: true })

    if (!raw) return []

    return raw.split("\n").map((line) => {
      const [x, y, ...words] = line.split(" ")

      return [rect[0]! + Number(x) * rect[2]!, rect[1]! + Number(y) * rect[3]!, words.join(" ")] as const
    })
  }

  const step = async (name: string, what: () => Promise<string>) => {
    try {
      const said = await what()
      await log("ok  ", name, said)
    } catch (error) {
      bad++
      await log("FAIL", name, String(error))
      await dump("tree-" + name.replaceAll(" ", "-")).catch(() => {})
    }

    await picture(name.replaceAll(" ", "-"))
  }

  const slot = Bun.spawn(["bun", "acceptance/walk/walk.ts", "walk"], {
    cwd: root,
    stdout: Bun.file(path.join(dir, "slot.log")),
    stderr: Bun.file(path.join(dir, "slot-errors.log")),
  })

  let client: Bun.Subprocess | undefined

  try {
    for (let i = 0; !(await fs.readFile(path.join(dir, "slot.log"), "utf8").catch(() => "")).includes("ready"); i++) {
      if (i > 240 || slot.exitCode !== null)
        throw new Error(await fs.readFile(path.join(dir, "slot-errors.log"), "utf8"))
      await Bun.sleep(500)
    }

    const urls: WalkUrls = JSON.parse(await fs.readFile(path.join(work, "urls.json"), "utf8"))
    await log("urls", JSON.stringify(urls))
    await log("appBin", appBin)

    client = Bun.spawn(
      [
        "env",
        "-i",
        "bash",
        "-c",
        `. ${work}/env.sh; cd ${work}; exec "${appBin}" --inspect-socket ${sock} --size 1440x900 --theme ${theme}`,
      ],
      { stdout: Bun.file(path.join(dir, "client.log")), stderr: Bun.file(path.join(dir, "client-errors.log")) },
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
          "no start page: " + (await fs.readFile(path.join(dir, "client-errors.log"), "utf8")).slice(-800),
        )
      }

      await Bun.sleep(500)
    }

    frame = (await act("window", client.pid)).trim().split(" ").map(Number)
    await log("window", JSON.stringify(frame))

    await tap("input")
    await send({ type: "type", text: "Ready?" })
    await send({ type: "key", name: "Enter" })
    const projectsDir = path.join(work, "vibest/projects")
    let session = ""

    for (let i = 0; i < 60; i++) {
      const prj = (await fs.readdir(projectsDir).catch(() => [])).find((n) => n.startsWith("prj_"))

      if (prj) {
        const ses = (await fs.readdir(path.join(projectsDir, prj, "sessions")).catch(() => [])).find((n) =>
          n.startsWith("ses_"),
        )

        const asked = await fs.readFile(path.join(work, "asked.txt"), "utf8").catch(() => "")

        if (ses && asked.includes("Ready?")) {
          session = ses
          break
        }
      }

      await Bun.sleep(500)
    }

    if (!session) throw new Error("session did not start")
    await Bun.sleep(1500)

    const uiFile = path.join(work, "attention.a2ui")
    await fs.writeFile(
      uiFile,
      `<a2ui>
surface("main")
root = Column([
  Text("Review [Acme Pricing](${urls.pricingUrl}), [Example Domain](${urls.httpsUrl}), and [Unreachable Page](${urls.hangUrl}) before release. Also [Setup guide](${urls.setupUrl}), [Usage guide](${urls.usageUrl}) and [Board](${urls.appUrl})."),
  Row([
    Button(Text("Approve"), "primary", action=Event("reply", userMessage="Approved.")),
    Button(Text("Hold"), action=Event("reply", userMessage="Hold."))
  ])
])
</a2ui>
`,
    )

    await step("question", async () => {
      await run([
        "bash",
        "-c",
        `. ${work}/env.sh; cd ${work}/repos/shop; VIBEST_SESSION_ID=${session} vibest attention open 'Review the web pages before release' --ui '${uiFile}'`,
      ])
      await tap("attention")
      await byKey(urls.pricingUrl, 20)
      await byKey(urls.httpsUrl, 10)
      await byKey(urls.hangUrl, 10)

      return "question ready"
    })

    let pageRect = [0, 0, 0, 0]

    const readPage = async () => {
      pageRect = (await find((n) => n.name === "Page" && n.role === "group", "Page group")).bounds!

      return await lines([frame[0]! + pageRect[0]!, frame[1]! + pageRect[1]!, pageRect[2]!, pageRect[3]!])
    }

    await step("http page", async () => {
      await press(await byKey(urls.pricingUrl))
      await byKey("hub-page-comment-0", 25)
      await byKey("attention-open-external", 10)
      await byKey("attention-close-thing", 10)
      await byText("Acme Pricing", 15)
      await Bun.sleep(1200)
      const ocr = await readPage()
      const joined = ocr.map(([, , w]) => w).join(" | ")

      if (!/Team plan/i.test(joined)) throw new Error(`HTTP page OCR missing Team plan: ${joined}`)

      return joined
    })

    await step("http comment", async () => {
      const ocr = await readPage()
      const target = ocr.find(([, , w]) => /Team plan/i.test(w))

      if (!target) throw new Error(`could not locate Team plan via OCR: ${JSON.stringify(ocr)}`)
      await press(await byKey("hub-page-comment-0"))
      await Bun.sleep(300)
      await act("drag", target[0] - 50, target[1] - 12, target[0] + 80, target[1] + 14)
      await byKey("hub-page-field-0-1", 15)
      await act("type", "Clarify seats for teams.")
      await byKey("page-field-add", 15)
      await act("key", KEY.enter)
      await byKey("hub-page-marks-0-mark-1", 15)
      await press(await byKey("hub-page-bar-0-stop"))
      await find((n) => n.key === "attention-card-comments" && /1 comment/.test(n.name ?? ""), "1 comment pill", 10)

      return "box comment kept with Enter"
    })

    await step("walked on", async () => {
      const ocr = await readPage()
      const link = ocr.find(([, , w]) => /About Acme/i.test(w))

      if (!link) throw new Error(`could not locate About Acme link: ${JSON.stringify(ocr)}`)
      await act("click", link[0], link[1])
      await byText("About Acme", 15)
      await untilGone((n) => n.key === "hub-page-marks-0-mark-1", "mark 1 hidden on /about", 10)
      await Bun.sleep(800)
      const nextOcr = await readPage()
      const joined = nextOcr.map(([, , w]) => w).join(" | ")

      if (!/About our team/i.test(joined)) throw new Error(`About page OCR missing text: ${joined}`)

      return joined
    })

    await step("walked back", async () => {
      const ocr = await readPage()
      const link = ocr.find(([, , w]) => /Back to pricing/i.test(w))

      if (!link) throw new Error(`could not locate Back to pricing link: ${JSON.stringify(ocr)}`)
      await act("click", link[0], link[1])
      await byText("Acme Pricing", 15)
      await byKey("hub-page-marks-0-mark-1", 15)

      return "mark 1 restored on walk back"
    })

    const words = async () => (await readPage()).map(([, , w]) => w).join(" | ")

    const clickWords = async (wanted: RegExp) => {
      const ocr = await readPage()
      const found = ocr.find(([, , w]) => wanted.test(w))

      if (!found) throw new Error(`no ${wanted} in: ${JSON.stringify(ocr)}`)
      await act("click", found[0], found[1])
      await Bun.sleep(1200)
    }

    const shows = async (wanted: RegExp, not: RegExp) => {
      await Bun.sleep(1500)
      const joined = await words()

      if (!wanted.test(joined) || not.test(joined)) throw new Error(`wanted ${wanted} without ${not}: ${joined}`)

      return joined
    }

    await step("download link", async () => {
      await clickWords(/Download report/i)
      await Bun.sleep(12000)
      await untilGone((n) => n.key === "web-error-message", "error after a download", 1)
      await byKey("hub-page-marks-0-mark-1", 5)

      return await shows(/per person/i, /did not open/i)
    })

    await step("anchor setup", async () => {
      await press(await byKey("attention-thumb-3"))

      return await shows(/Setup steps/i, /Usage notes/i)
    })

    await step("anchor usage", async () => {
      await press(await byKey("attention-thumb-4"))

      return await shows(/Usage notes/i, /Setup steps/i)
    })

    await step("anchor setup again", async () => {
      await press(await byKey("attention-thumb-3"))

      return await shows(/Setup steps/i, /Usage notes/i)
    })

    const boardMark = (n: Node) => Boolean(n.key?.startsWith("hub-page-marks-0-mark-"))

    await step("route mark", async () => {
      await press(await byKey("attention-thumb-5"))
      await byKey("hub-page-comment-0", 25)
      await shows(/Board columns/i, /List rows/i)
      const target = (await readPage()).find(([, , w]) => /Board columns/i.test(w))!
      await press(await byKey("hub-page-comment-0"))
      await Bun.sleep(300)
      await act("drag", target[0] - 90, target[1] - 16, target[0] + 110, target[1] + 16)
      await find((n) => Boolean(n.key?.startsWith("hub-page-field-0-")), "comment field", 15)
      await act("type", "Name the columns.")
      await byKey("page-field-add", 15)
      await act("key", KEY.enter)
      await find(boardMark, "board mark", 15)
      await press(await byKey("hub-page-bar-0-stop"))

      return "comment kept on the board"
    })

    await step("route away", async () => {
      await clickWords(/Open list/i)
      await untilGone(boardMark, "board mark on the list route", 10)

      return await shows(/List rows/i, /Board columns/i)
    })

    await step("route back", async () => {
      await clickWords(/Show board/i)
      await find(boardMark, "board mark back", 10)

      return await shows(/Board columns/i, /List rows/i)
    })

    await step("route away again", async () => {
      await clickWords(/Open list/i)
      await untilGone(boardMark, "board mark on the list route", 10)

      return await shows(/List rows/i, /Board columns/i)
    })

    await step("https page", async () => {
      await press(await byKey("attention-thumb-1"))
      await byKey("hub-page-comment-0", 25)
      await byText("Example Domain", 20)
      await Bun.sleep(1200)
      const ocr = await readPage()
      const joined = ocr.map(([, , w]) => w).join(" | ")

      if (!/documentation examples/i.test(joined)) throw new Error(`HTTPS page OCR missing Example Domain: ${joined}`)

      return joined
    })

    await step("hang loading", async () => {
      await press(await byKey("attention-thumb-2"))
      await Bun.sleep(1200)
      const loading = await find((n) => /Loading page/.test(n.name ?? n.value ?? ""), "Loading page text", 5)

      return loading.name ?? loading.value ?? "loading"
    })

    await step("load failed", async () => {
      const msg = await find(
        (n) => n.key === "web-error-message" && /This page did not open\./.test(n.name ?? n.value ?? ""),
        "web-error-message",
        18,
      )

      await byKey("web-try-again", 5)
      await byKey("web-open-browser", 5)

      return msg.name ?? msg.value ?? "failed"
    })

    await step("answered", async () => {
      await act("key", KEY.escape)
      await untilGone((n) => n.key === "attention-stage", "stage closed", 10)
      const approve = await find((n) => n.role === "button" && n.name === "Approve", "Approve button", 10)
      await press(approve)
      await untilGone((n) => n.name === "Approve", "answered question", 15)
      let received = ""

      for (let i = 0; i < 60; i++) {
        const text = await fs.readFile(path.join(work, "asked.txt"), "utf8").catch(() => "")

        if (text.includes("Approved.") && text.includes(urls.pricingUrl)) {
          received = text
          break
        }

        await Bun.sleep(500)
      }

      await fs.writeFile(path.join(dir, "answer-received.txt"), received)

      if (!received.includes(urls.pricingUrl))
        throw new Error(`agent answer missing URL ${urls.pricingUrl}: ${received}`)

      if (!received.includes("Clarify seats for teams."))
        throw new Error(`agent answer missing comment text: ${received}`)

      if (!received.includes("Name the columns.") || !/app, box around #board\b/.test(received))
        throw new Error(`agent answer lost the mark of the route left behind: ${received}`)

      if (received.includes(".png")) throw new Error(`agent answer must not include pictures: ${received}`)

      if (/pricing,\s*line\s+\d+/.test(received))
        throw new Error(`agent answer must not include line number: ${received}`)

      return received
    })
  } catch (error) {
    bad++
    await log("FAIL", String(error))
    await picture("end")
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

  for (const theme of ["light", "dark"]) failures += await go(theme)

  process.exit(failures === 0 ? 0 : 1)
}

await main()
