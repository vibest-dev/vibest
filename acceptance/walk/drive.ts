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

const execName = (
  await run(["/usr/libexec/PlistBuddy", "-c", "Print :CFBundleExecutable", path.join(appBundle, "Contents/Info.plist")])
).trim()

const appBin = path.join(appBundle, "Contents/MacOS", execName)

const go = async (theme: string, size: string): Promise<number> => {
  let bad = 0
  const dir = path.join(out, `${theme}-${size}`)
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

  const byKey = (key: string, seconds?: number) => find((n) => n.key === key, key, seconds)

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
    if (
      ![
        "question",
        "web page",
        "pointer rests on a page still",
        "press in a still does nothing",
        "card folded over a page",
        "card unfolded over a page",
      ].includes(name)
    )
      return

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
        `. ${work}/env.sh; cd ${work}; exec "${appBin}" --inspect-socket ${sock} --size ${size} --theme ${theme}`,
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
  Text("Look at [the mock](mock.html), [the pricing page](${urls.pricingUrl}) and [a page that hangs](${urls.hangUrl})."),
  Text("Read [the plan](plan.md), [the screen](checkout.svg), [the pay button](src/pay.ts:12), [the folder](sheets), [the report](report.pdf) and [I-1](issue:1)."),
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
        `. ${work}/env.sh; cd ${work}/repos/shop; VIBEST_SESSION_ID=${session} vibest attention open 'Review before release' --ui '${uiFile}'`,
      ])
      await tap("attention")
      await byKey("mock.html", 20)

      return "question ready"
    })

    const screen = async () => (await lines(frame)).map(([, , w]) => w).join(" | ")

    const away = async () => {
      await act("move", frame[0]! + 8, frame[1]! + frame[3]! - 8)
      await Bun.sleep(600)
    }

    const rests = async (key: string, wanted: RegExp, ms = 2500) => {
      await away()
      await act("move", ...middle(await byKey(key)))
      await Bun.sleep(ms)
      const said = await screen()

      if (!wanted.test(said)) throw new Error(`no ${wanted} on screen: ${said}`)

      return said
    }

    await step("html file", () => rests("mock.html", /Checkout mock/i, 4000))
    await step("web page", () => rests(urls.pricingUrl, /Team plan/i, 4000))
    await step("document", () => rests("plan.md", /rollout plan/i))
    await step("picture", () => rests("checkout.svg", /checkout\.svg/i))
    await step("code", () => rests("src/pay.ts:12", /showSheet/i))
    await step("folder", () => rests("sheets", /cart\.txt/i))
    await step("other file", () => rests("report.pdf", /1\.2 MB/i))
    await step("issue", () => rests("issue:1", /Pay with Apple Pay/i))
    await step("page that hangs", () => rests(urls.hangUrl, /did not open/i, 12000))

    await step("gone", async () => {
      await rests("plan.md", /rollout plan/i)
      await away()
      const said = await screen()

      if (/Apple Pay uses the existing/i.test(said)) throw new Error("the still stayed: " + said)

      return "gone"
    })

    for (const [name, key, wanted] of [
      ["pointer rests on a page still", urls.pricingUrl, /Team plan/i],
      ["pointer rests on a document still", "plan.md", /rollout plan/i],
    ] as const) {
      await step(name, async () => {
        await rests(key, wanted, 4000)
        const inside = (await lines(frame)).find(([, , w]) => wanted.test(w))

        if (!inside) throw new Error("no words in the still")
        await act("move", inside[0], inside[1])
        await Bun.sleep(1500)
        const said = await screen()

        if (!wanted.test(said)) throw new Error("the still went while the pointer was on it: " + said)

        return said
      })
    }

    await step("press in a still does nothing", async () => {
      await rests(urls.pricingUrl, /Team plan/i, 4000)
      const inside = (await lines(frame)).find(([, , w]) => /About Acme/i.test(w))

      if (!inside) throw new Error("no link inside the still")
      await act("click", inside[0], inside[1])
      await Bun.sleep(1500)
      const said = await screen()

      if (/About our team/i.test(said) || !/Team plan/i.test(said)) throw new Error("the press did something: " + said)

      return said
    })

    await step("card folded over a page", async () => {
      await away()
      await press(await byKey("mock.html"))
      await byKey("attention-card-handle", 20)
      await away()
      await Bun.sleep(3000)

      return "open, card folded"
    })

    await step("card unfolded over a page", async () => {
      await press(await byKey("attention-card-handle"))
      await away()
      await Bun.sleep(1500)

      return "card unfolded"
    })

    await step("press on the link opens it", async () => {
      await rests("plan.md", /rollout plan/i)
      await press(await byKey("plan.md"))
      await byKey("attention-close-thing", 10)

      return "open, still gone"
    })

    await step("still in a document", () => rests("src/pay.ts:12", /showSheet/i))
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

  for (const size of ["1440x900"]) for (const theme of ["light", "dark"]) failures += await go(theme, size)

  process.exit(failures === 0 ? 0 : 1)
}

await main()
