import fs from "node:fs/promises"
import path from "node:path"

type Node = {
  readonly role?: string
  readonly key?: string
  readonly name?: string
  readonly value?: string
  readonly states?: ReadonlyArray<string>
  readonly bounds?: ReadonlyArray<number>
  readonly children?: ReadonlyArray<Node>
}

type InputEvent =
  | { readonly type: "tap"; readonly key: string }
  | { readonly type: "type"; readonly text: string }
  | { readonly type: "key"; readonly name: string }

type PageState = {
  readonly via: string
  readonly raw: string
  readonly values: Map<string, string>
}

const root = path.resolve(import.meta.dirname, "../..")
const out = path.join(root, "walk-out")
const work = "/private/tmp/dg/walk/work"
const sock = "/tmp/walk.sock"
const KEY = { tab: 48, enter: 36, escape: 53, a: 0, c: 8, v: 9 }

const run = async (argv: ReadonlyArray<string>, cwd = root): Promise<string> => {
  const proc = Bun.spawn([...argv], { cwd, stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])

  if ((await proc.exited) !== 0) {
    throw new Error(`${argv.join(" ").slice(0, 200)}: ${stderr.slice(0, 600)}${stdout.slice(0, 300)}`)
  }

  return stdout
}

const act = (...args: ReadonlyArray<string | number>) => run(["act", ...args.map(String)])

const inspect = (action: string, ...args: ReadonlyArray<string>) =>
  run(["rune", "inspect", action, "--socket", sock, ...args], work)

const nodes = async (): Promise<ReadonlyArray<Node>> => {
  const all: Array<Node> = []

  const walk = (n: Node) => {
    all.push(n)
    n.children?.forEach(walk)
  }

  const parsed: { tree: { accessibility: Node } } = JSON.parse(await inspect("tree", "--compact"))
  walk(parsed.tree.accessibility)

  return all
}

const send = async (...events: ReadonlyArray<InputEvent>) => {
  await inspect("input", "--compact", JSON.stringify(events))
  await Bun.sleep(400)
}

const tap = (key: string) => send({ type: "tap", key })

const parseState = (raw: string): Map<string, string> => {
  const values = new Map<string, string>()

  for (const match of raw.matchAll(/\b([a-z]+)=([^\s]+)/g)) {
    const key = match[1]
    const value = match[2]

    if (key !== undefined && value !== undefined) values.set(key, value)
  }

  return values
}

const stopProcess = async (proc: Bun.Subprocess | undefined) => {
  if (proc === undefined) return
  proc.kill("SIGINT")
  await Promise.race([proc.exited, Bun.sleep(8000)])

  if (proc.exitCode === null) {
    proc.kill("SIGKILL")
    await proc.exited
  }
}

const go = async (theme: string): Promise<number> => {
  let bad = 0
  const dir = path.join(out, theme)
  await fs.mkdir(dir, { recursive: true })
  await fs.rm(sock, { force: true })

  const log = (...words: ReadonlyArray<string>) => {
    console.log(theme, ...words)

    return fs.appendFile(path.join(dir, "log.txt"), `${words.join(" ")}\n`)
  }

  let count = 0
  let frame: ReadonlyArray<number> = [0, 0, 1280, 800]

  const picture = async (name: string) => {
    count += 1
    const file = `${String(count).padStart(2, "0")}-${name}.png`
    await run(["screencapture", "-x", "-R", frame.join(","), path.join(dir, file)]).catch((error) => log(String(error)))
  }

  const dump = async (name: string) => {
    const lines = (await nodes()).map((n) =>
      [n.role, n.key, n.name, n.value, n.states?.join(" "), n.bounds?.map(Math.round).join(",")]
        .map((x) => x ?? "")
        .join("\t"),
    )

    await fs.writeFile(path.join(dir, `${name}.tsv`), lines.join("\n"))
  }

  const find = async (is: (n: Node) => boolean, what: string, seconds = 20): Promise<Node> => {
    const end = Date.now() + seconds * 1000

    for (;;) {
      const found = (await nodes()).find(is)

      if (found !== undefined) return found

      if (Date.now() > end) throw new Error(`not there: ${what}`)
      await Bun.sleep(250)
    }
  }

  const byKey = (key: string, seconds?: number) => find((n) => n.key === key, key, seconds)

  const middle = (n: Node): readonly [number, number] => {
    const [x = 0, y = 0, w = 0, h = 0] = n.bounds ?? []

    return [(frame[0] ?? 0) + x + w / 2, (frame[1] ?? 0) + y + h / 2]
  }

  const press = async (n: Node) => {
    const [x, y] = middle(n)
    await act("click", x, y)
    await Bun.sleep(500)
  }

  const step = async (name: string, what: () => Promise<string>) => {
    try {
      const said = await what()
      await log("ok  ", name, said)
    } catch (error) {
      bad += 1
      await log("FAIL", name, String(error))
      await dump(`tree-${name.replaceAll(" ", "-")}`).catch(() => {})
    }

    await picture(name.replaceAll(" ", "-"))
  }

  const slot = Bun.spawn(["bun", "acceptance/walk/walk.ts", "walk"], {
    cwd: root,
    stdout: Bun.file(path.join(dir, "slot.log")),
    stderr: Bun.file(path.join(dir, "slot-errors.log")),
  })

  let client: Bun.Subprocess | undefined
  let film: Bun.Subprocess | undefined

  try {
    for (let i = 0; ; i += 1) {
      const ready = await fs.readFile(path.join(dir, "slot.log"), "utf8").catch(() => "")

      if (ready.includes("ready")) break

      if (i > 240 || slot.exitCode !== null) {
        throw new Error(await fs.readFile(path.join(dir, "slot-errors.log"), "utf8").catch(() => "slot failed"))
      }

      await Bun.sleep(500)
    }

    client = Bun.spawn(
      [
        "env",
        "-i",
        "bash",
        "-c",
        `. ${work}/env.sh; cd ${work}; exec ${root}/packages/desktop/target/debug/vibest-desktop --inspect-socket ${sock} --size 1280x800 --theme ${theme}`,
      ],
      {
        stdout: Bun.file(path.join(dir, "client.log")),
        stderr: Bun.file(path.join(dir, "client-errors.log")),
      },
    )

    let shopRow: Node | undefined

    for (let i = 0; ; i += 1) {
      shopRow = await nodes().then(
        (all) => all.find((n) => (n.key?.startsWith("project-") ?? false) && (n.key?.endsWith("/shop") ?? false)),
        () => undefined,
      )

      if (shopRow !== undefined) break

      if (i > 120) {
        const err = await fs.readFile(path.join(dir, "client-errors.log"), "utf8").catch(() => "")
        throw new Error(`no shop project in sidebar: ${err.slice(-800)}`)
      }

      await Bun.sleep(500)
    }

    const clientPid = client.pid
    frame = (await act("window", clientPid)).trim().split(" ").map(Number)
    await log("window", JSON.stringify(frame))

    film = Bun.spawn(["screencapture", "-v", "-R", frame.join(","), path.join(dir, "film.mov")], {
      stdin: "pipe",
      stdout: "ignore",
      stderr: Bun.file(path.join(dir, "film.log")),
    })

    if (shopRow.states?.includes("selected") !== true) {
      await press(shopRow)
    }

    const startField = await find(
      (n) => (n.key?.startsWith("start-field-") ?? false) && (n.key?.endsWith("/shop") ?? false),
      "shop start field",
      30,
    )

    const pageBounds = async (): Promise<ReadonlyArray<number>> => {
      const page = await find((n) => n.name === "Page" && n.role === "group", "the page", 20)

      if (page.bounds === undefined || page.bounds.length < 4) throw new Error("page has no bounds")

      return page.bounds
    }

    const inPage = (box: ReadonlyArray<number>, x: number, y: number): readonly [number, number] => [
      (frame[0] ?? 0) + (box[0] ?? 0) + x,
      (frame[1] ?? 0) + (box[1] ?? 0) + y,
    ]

    const readState = async (): Promise<PageState> => {
      const box = await pageBounds()

      const rect = [
        Math.round((frame[0] ?? 0) + (box[0] ?? 0)),
        Math.round((frame[1] ?? 0) + (box[1] ?? 0)),
        Math.round(box[2] ?? 0),
        Math.round(box[3] ?? 0),
      ]

      const fromAx = (await act("state", clientPid, ...rect)).trim()

      if (fromAx.startsWith("STATE ")) {
        return { via: "ax", raw: fromAx, values: parseState(fromAx) }
      }

      const barHeight = Math.min(128, Math.max(40, rect[3] ?? 128))
      const barRect = [rect[0] ?? 0, (rect[1] ?? 0) + (rect[3] ?? 0) - barHeight, rect[2] ?? 0, barHeight]
      const shot = path.join(dir, "state.png")
      await run(["screencapture", "-x", "-R", barRect.join(","), shot])

      const raw = (await act("words", shot))
        .trim()
        .split("\n")
        .flatMap((line) => {
          const parts = line.split(" ")

          return parts.length > 2 ? [parts.slice(2).join(" ")] : []
        })
        .join(" ")

      return { via: "bar", raw, values: parseState(raw) }
    }

    const waitState = async (
      check: (values: Map<string, string>) => boolean,
      what: string,
      seconds = 20,
    ): Promise<PageState> => {
      const end = Date.now() + seconds * 1000
      let last: PageState | undefined

      for (;;) {
        last = await readState()

        if (check(last.values)) return last

        if (Date.now() > end) {
          throw new Error(`state timed out (${what}); last [${last.via}]: ${last.raw}`)
        }

        await Bun.sleep(300)
      }
    }

    const num = (values: Map<string, string>, key: string): number => {
      const raw = values.get(key)
      const parsed = Number(raw)

      if (raw === undefined || Number.isNaN(parsed)) throw new Error(`missing numeric ${key}: ${raw ?? "none"}`)

      return parsed
    }

    await find(
      (n) =>
        (n.key?.startsWith("start-button-") ?? false) &&
        (n.key?.endsWith("/shop") ?? false) &&
        n.states?.includes("disabled") !== true,
      "enabled shop start button",
      30,
    )

    await tap(startField.key ?? "")
    await send({ type: "type", text: "Where is the page?" })
    await send({ type: "key", name: "Enter" })

    const chatEntry = await find(
      (n) => (n.key?.startsWith("pane-chat-") ?? false) || (n.key?.startsWith("chat-field-") ?? false),
      "chat toggle or chat field",
      30,
    )

    if (chatEntry.key?.startsWith("pane-chat-") === true) {
      await tap(chatEntry.key)
    }

    await find((n) => n.key?.startsWith("chat-field-") === true, "chat field", 20)

    await step("from the conversation", async () => {
      const link = await find(
        (n) => n.role === "link" && n.key === "site/pricing.html",
        "pricing.html link in chat",
        45,
      )

      await press(link)
      await byKey("files-md-Preview", 15)

      const state = await waitState(
        (v) =>
          v.get("page") === "pricing" &&
          v.get("script") === "ok" &&
          v.get("net") !== "pending" &&
          v.get("up") !== "pending" &&
          v.get("sym") !== "pending" &&
          v.get("dot") !== "pending",
        "pricing page loaded from chat",
        20,
      )

      if (state.values.get("theme") !== theme) {
        throw new Error(`expected theme=${theme}, got ${state.raw}`)
      }

      return `[${state.via}] ${state.raw}`
    })

    await step("folders", async () => {
      await Bun.sleep(600)
      const entries = await fs.readdir(path.join(work, "vibest"))
      const own = entries.filter((name) => name.startsWith("desktop"))

      if (own.join(",") !== "desktop") throw new Error(`expected only desktop folder, got ${own.join(",")}`)

      return own.join(",")
    })

    await step("sandbox", async () => {
      const state = await waitState(
        (v) =>
          v.get("net") === "blocked" &&
          v.get("up") === "blocked" &&
          v.get("sym") === "blocked" &&
          v.get("dot") === "blocked" &&
          v.get("rtc") === "undefined" &&
          v.get("ours") === "undefined",
        "network and outside-folder blocked",
        10,
      )

      return `[${state.via}] net=${state.values.get("net")} up=${state.values.get("up")} sym=${state.values.get("sym")} dot=${state.values.get("dot")} rtc=${state.values.get("rtc")} ours=${state.values.get("ours")}`
    })

    await step("files", async () => {
      await tap("panel-add-button")
      await press(await find((n) => n.name === "Files" && /item/i.test(n.role ?? ""), "Files in the menu"))
      const folder = await find((n) => n.name === "site" && /tree/i.test(n.role ?? ""), "site folder in Files")

      if (folder.states?.includes("collapsed") === true) await press(folder)
      await press(await find((n) => n.name === "pricing.html" && /tree/i.test(n.role ?? ""), "pricing.html in Files"))
      await byKey("files-md-Preview", 15)
      const toggle = (await nodes()).find((n) => n.key === "files-toggle-tree")

      if (toggle !== undefined && /Hide/i.test(toggle.name ?? "")) {
        await press(toggle)
      }

      const state = await waitState((v) => v.get("page") === "pricing" && v.get("script") === "ok", "files live page")

      return `[${state.via}] vw=${state.values.get("vw")}`
    })

    await dump("tree-files")

    await step("click and type", async () => {
      const box = await pageBounds()
      const before = await readState()
      const nx = num(before.values, "nx")
      const ny = num(before.values, "ny")
      await act("click", ...inPage(box, nx, ny))
      await Bun.sleep(400)
      await act("type", "Ann")
      const state = await waitState((v) => v.get("focus") === "name" && v.get("name") === "Ann", "name typed", 10)

      return `[${state.via}] focus=${state.values.get("focus")} name=${state.values.get("name")} auto=${state.values.get("auto")}`
    })

    await step("link without press", async () => {
      const state = await waitState((v) => v.get("auto") !== "pending", "unpressed link right after key", 10)
      await Bun.sleep(600)
      const after = await readState()

      if (state.values.get("auto") !== "blocked") throw new Error(`unexpected auto=${state.raw}`)

      if (after.values.get("page") !== "pricing") throw new Error(`navigated away: ${after.raw}`)
      const openedMore = (await nodes()).some((n) => n.key?.includes("more.html") === true)

      if (openedMore) throw new Error("more.html tab opened without a press")

      return `[${after.via}] auto=${state.values.get("auto")} page=${after.values.get("page")}`
    })

    await step("tab to mail", async () => {
      await act("key", KEY.tab)
      const state = await waitState((v) => v.get("focus") === "mail", "tabbed to mail", 10)

      return `[${state.via}] focus=${state.values.get("focus")}`
    })

    await step("copy and paste", async () => {
      await act("type", "ann@x.org")
      await Bun.sleep(200)
      await act("key", KEY.a, "cmd")
      await act("key", KEY.c, "cmd")
      await act("key", KEY.v, "cmd")
      await act("key", KEY.v, "cmd")
      const state = await waitState((v) => v.get("mail") === "ann@x.organn@x.org", "pasted mail twice", 10)

      return `[${state.via}] mail=${state.values.get("mail")}`
    })

    await step("enter", async () => {
      await act("key", KEY.enter)
      const state = await waitState((v) => v.get("said") === "Ann|ann@x.organn@x.org", "submitted form", 10)

      return `[${state.via}] said=${state.values.get("said")}`
    })

    let stood = 0
    await step("scroll", async () => {
      const box = await pageBounds()
      await act("wheel", ...inPage(box, (box[2] ?? 400) / 2, (box[3] ?? 400) / 2), -20, 18)
      await waitState((v) => num(v, "y") > 100, "scrolled down", 10)
      await Bun.sleep(500)
      const settled = await readState()
      stood = num(settled.values, "y")

      return `[${settled.via}] y=${stood}`
    })

    await step("source", async () => {
      await press(await byKey("files-md-Source"))
      await byKey("file-code", 10)

      return "file-code"
    })

    await step("back to preview", async () => {
      await press(await byKey("files-md-Preview"))

      const state = await waitState(
        (v) => v.get("page") === "pricing" && Math.abs(num(v, "y") - stood) <= 10,
        `scroll kept at ${stood} after Source`,
        15,
      )

      return `[${state.via}] y=${state.values.get("y")} (was ${stood})`
    })

    const pricingTab = await find(
      (n) => (n.key?.startsWith("tab-file-") ?? false) && (n.key?.endsWith("pricing.html") ?? false),
      "pricing.html tab",
      10,
    )

    await step("other tab", async () => {
      await press(await byKey("tab-overview"))
      const end = Date.now() + 10_000

      for (;;) {
        const hasPage = (await nodes()).some((n) => n.key === "file-page")

        if (!hasPage) break

        if (Date.now() > end) throw new Error("file-page still present on Overview")
        await Bun.sleep(250)
      }

      return "tab-overview"
    })

    await step("back to pricing tab", async () => {
      await press(await byKey(pricingTab.key ?? ""))

      const state = await waitState(
        (v) => v.get("page") === "pricing" && Math.abs(num(v, "y") - stood) <= 10,
        `scroll kept at ${stood} after tab switch`,
        15,
      )

      return `[${state.via}] y=${state.values.get("y")} (was ${stood})`
    })

    await step("client menu", async () => {
      await press(await byKey("files-more-actions"))

      const item = await find(
        (n) => n.role === "menuitem" && (n.name === "View source" || n.name === "Copy path"),
        "file actions menu over page",
        10,
      )

      return item.name ?? "menuitem"
    })

    await step("escape menu", async () => {
      await act("key", KEY.escape)
      const end = Date.now() + 10_000

      for (;;) {
        const open = (await nodes()).some(
          (n) => n.role === "menuitem" && (n.name === "View source" || n.name === "Copy path"),
        )

        if (!open) break

        if (Date.now() > end) throw new Error("client menu did not close on Escape")
        await Bun.sleep(200)
      }

      const state = await readState()

      if (state.values.get("page") !== "pricing") throw new Error(state.raw)

      return `[${state.via}] closed`
    })

    let widthBefore = 0
    let vwBefore = 0
    let widthNarrow = 0
    let vwNarrow = 0

    await step("narrower", async () => {
      const boxBefore = await pageBounds()
      const stateBefore = await readState()
      widthBefore = Math.round(boxBefore[2] ?? 0)
      vwBefore = num(stateBefore.values, "vw")
      const edge = await byKey("panel-edge")
      const [ex, ey] = middle(edge)
      await act("drag", ex, ey, ex + 140, ey)
      await Bun.sleep(500)
      const boxAfter = await pageBounds()
      const stateAfter = await waitState((v) => num(v, "vw") < vwBefore - 50, "narrower vw", 10)
      widthNarrow = Math.round(boxAfter[2] ?? 0)
      vwNarrow = num(stateAfter.values, "vw")

      if (widthNarrow >= widthBefore - 50) {
        throw new Error(`panel width did not shrink: ${widthBefore} -> ${widthNarrow}`)
      }

      return `[${stateAfter.via}] width ${widthBefore}->${widthNarrow}, vw ${vwBefore}->${vwNarrow}`
    })

    await step("wider", async () => {
      const edge = await byKey("panel-edge")
      const [ex, ey] = middle(edge)
      await act("drag", ex, ey, ex - 200, ey)
      await Bun.sleep(500)
      const boxAfter = await pageBounds()
      const stateAfter = await waitState((v) => num(v, "vw") > vwNarrow + 80, "wider vw", 10)
      const widthWide = Math.round(boxAfter[2] ?? 0)
      const vwWide = num(stateAfter.values, "vw")

      if (widthWide <= widthNarrow + 80) {
        throw new Error(`panel width did not grow: ${widthNarrow} -> ${widthWide}`)
      }

      return `[${stateAfter.via}] width ${widthNarrow}->${widthWide}, vw ${vwNarrow}->${vwWide}`
    })

    await step("agent edits file", async () => {
      let current = await readState()
      let beforeEdit = num(current.values, "y")

      if (beforeEdit <= 100) {
        const box = await pageBounds()
        await act("wheel", ...inPage(box, (box[2] ?? 400) / 2, (box[3] ?? 400) / 2), -20, 14)
        current = await waitState((v) => num(v, "y") > 100, "scrolled before edit", 10)
        await Bun.sleep(500)
        current = await readState()
        beforeEdit = num(current.values, "y")
      }

      const chatField = await find((n) => n.key?.startsWith("chat-field-") === true, "chat field", 10)
      await tap(chatField.key ?? "")
      await send({ type: "type", text: "Update the Team plan on site/pricing.html." })
      await send({ type: "key", name: "Enter" })

      const reloaded = await waitState(
        (v) => v.get("page") === "pricing" && v.get("team") === "10" && Math.abs(num(v, "y") - beforeEdit) <= 10,
        `reloaded with team=10 at y=${beforeEdit}`,
        45,
      )

      return `[${reloaded.via}] team=${reloaded.values.get("team")} y=${reloaded.values.get("y")} (was ${beforeEdit})`
    })

    let moreTabKey = ""

    await step("real link press", async () => {
      const box = await pageBounds()
      const before = await readState()
      const lx = num(before.values, "lx")
      const ly = num(before.values, "ly")
      await act("click", ...inPage(box, lx, ly))

      const moreTab = await find(
        (n) => (n.key?.startsWith("tab-file-") ?? false) && (n.key?.endsWith("more.html") ?? false),
        "more.html tab opened by real press",
        15,
      )

      moreTabKey = moreTab.key ?? ""
      const state = await waitState((v) => v.get("page") === "more", "more.html live page", 15)

      return `[${state.via}] ${moreTabKey} page=${state.values.get("page")}`
    })

    const backToShop = async () => {
      const target = await find(
        (n) =>
          (n.key?.startsWith("session-row-session:") ?? false) ||
          ((n.key?.startsWith("project-") ?? false) && (n.key?.endsWith("/shop") ?? false)),
        "shop row in sidebar",
        15,
      )

      await press(target)
    }

    await step("other project", async () => {
      const otherRow = await find(
        (n) => (n.key?.startsWith("project-") ?? false) && (n.key?.endsWith("/other") ?? false),
        "other project in sidebar",
        15,
      )

      await press(otherRow)

      await find(
        (n) => (n.key?.startsWith("start-field-") ?? false) && (n.key?.endsWith("/other") ?? false),
        "other project start field",
        15,
      )

      const hasPage = (await nodes()).some((n) => n.key === "file-page")

      if (hasPage) throw new Error("file-page still present on other project")

      return "other project"
    })

    await step("back from other project", async () => {
      await backToShop()
      const state = await waitState((v) => v.get("page") === "more", "more.html back after other project", 15)

      return `[${state.via}] page=${state.values.get("page")}`
    })

    await step("attention away", async () => {
      await tap("attention")

      const end = Date.now() + 15_000

      for (;;) {
        const all = await nodes()
        const onAttention = all.some((n) => n.key === "attention-page")
        const hasPage = all.some((n) => n.key === "file-page")

        if (onAttention && !hasPage) break

        if (Date.now() > end) throw new Error("attention-page did not hide file-page")
        await Bun.sleep(250)
      }

      return "attention-page"
    })

    await step("back from attention", async () => {
      await backToShop()
      const state = await waitState((v) => v.get("page") === "more", "more.html back after Attention", 15)

      return `[${state.via}] page=${state.values.get("page")}`
    })

    await step("close page tab", async () => {
      if (moreTabKey.length === 0) throw new Error("missing more.html tab key")
      const tab = await byKey(moreTabKey, 10)
      await act("move", ...middle(tab))
      await Bun.sleep(200)
      await press(await byKey(`${moreTabKey}-close`, 10))

      const end = Date.now() + 10_000

      for (;;) {
        const all = await nodes()
        const stillOpen = all.some((n) => n.key === moreTabKey || n.key === "file-page")

        if (!stillOpen) break

        if (Date.now() > end) throw new Error("page tab did not close")
        await Bun.sleep(250)
      }

      return `closed ${moreTabKey}`
    })

    await fs.copyFile(path.join(work, "asked.txt"), path.join(dir, "asked.txt")).catch(() => {})

    const projectDirs = (await fs.readdir(path.join(work, "vibest/projects"))).filter((name) => name.startsWith("prj_"))

    let project = ""
    let session = ""

    for (const dirName of projectDirs) {
      const candidate = path.join(work, "vibest/projects", dirName)
      const sessions = await fs.readdir(path.join(candidate, "sessions")).catch(() => [])
      const found = sessions.find((name) => name.startsWith("ses_"))

      if (found !== undefined) {
        project = candidate
        session = found
        break
      }
    }

    if (project.length === 0 || session.length === 0) {
      throw new Error("no shop project session folder in vibest/projects")
    }

    const artifacts = path.join(project, "artifacts")
    await fs.mkdir(artifacts, { recursive: true })

    for (const file of ["more.html", "look.css", "page.js", "pricing.html"]) {
      await fs.copyFile(path.join(import.meta.dirname, file), path.join(artifacts, file))
    }

    await fs.writeFile(path.join(artifacts, ".hidden.txt"), "TOP_SECRET_HIDDEN\n")

    await step("library", async () => {
      await tap("panel-add-button")
      await press(await find((n) => n.name === "Library" && /item/i.test(n.role ?? ""), "Library in the menu"))

      let card = await find((n) => /^recent-.*pricing\.html$/.test(n.key ?? ""), "pricing.html in Library", 5).catch(
        () => undefined,
      )

      if (card === undefined) {
        const refresh = (await nodes()).find((n) => n.key === "library-refresh")

        if (refresh !== undefined) await press(refresh)
        card = await find((n) => /^recent-.*pricing\.html$/.test(n.key ?? ""), "pricing.html in Library", 15)
      }

      await press(card)
      await byKey("files-md-Preview", 15)

      const state = await waitState(
        (v) =>
          v.get("page") === "pricing" &&
          v.get("script") === "ok" &&
          v.get("team") === "base" &&
          v.get("net") === "blocked" &&
          v.get("dot") === "blocked",
        "pricing page loaded from Library",
        20,
      )

      if (state.values.get("theme") !== theme) throw new Error(`expected theme=${theme}, got ${state.raw}`)

      return `[${state.via}] team=${state.values.get("team")} net=${state.values.get("net")} dot=${state.values.get("dot")}`
    })

    await dump("tree-of-library")

    await step("attention", async () => {
      await run([
        "bash",
        "-c",
        `. ${work}/env.sh; cd ${work}/repos/shop; VIBEST_SESSION_ID=${session} vibest attention open 'Are these prices right? See artifacts/pricing.html'`,
      ])
      await tap("attention")

      const target = await find(
        (n) => n.key === "ev-doc-pricing.html" || (n.key?.startsWith("ask-att_") ?? false),
        "attention item or pricing.html chip",
        20,
      )

      if (target.key !== "ev-doc-pricing.html") {
        await press(target)
      }

      await dump("tree-of-attention")
      await press(await byKey("ev-doc-pricing.html", 15))
      await byKey("hub-file-md-0-Preview", 15)

      const state = await waitState(
        (v) =>
          v.get("page") === "pricing" &&
          v.get("script") === "ok" &&
          v.get("team") === "base" &&
          v.get("net") === "blocked" &&
          v.get("dot") === "blocked",
        "pricing page loaded from Attention",
        20,
      )

      if (state.values.get("theme") !== theme) throw new Error(`expected theme=${theme}, got ${state.raw}`)

      return `[${state.via}] team=${state.values.get("team")} net=${state.values.get("net")} dot=${state.values.get("dot")}`
    })

    await dump("tree-in-attention")
  } catch (error) {
    bad += 1
    await log("FAIL", String(error))
    await picture("end")
  } finally {
    await stopProcess(film)
    client?.kill()
    await client?.exited
    slot.kill("SIGTERM")
    await slot.exited
  }

  return bad
}

const main = async () => {
  let failures = 0

  for (const theme of ["light", "dark"]) {
    failures += await go(theme)
  }

  process.exit(failures === 0 ? 0 : 1)
}

await main()
