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

type El = {
  readonly path?: string
  readonly role?: string
  readonly key?: string
  readonly label?: string
  readonly text?: string
  readonly rect?: ReadonlyArray<number>
  readonly exiting?: boolean
  readonly disabled?: boolean
  readonly focused?: boolean
}

type TreeSnap = {
  readonly nodes: ReadonlyArray<Node>
  readonly elements: ReadonlyArray<El>
}

type InputEvent =
  | { readonly type: "tap"; readonly key: string }
  | { readonly type: "type"; readonly text: string }
  | { readonly type: "key"; readonly name: string }

type OcrLine = {
  readonly rx: number
  readonly ry: number
  readonly rw: number
  readonly rh: number
  readonly text: string
}

type ScreenBox = {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly cx: number
  readonly cy: number
  readonly matched?: string
}

const root = path.resolve(import.meta.dirname, "../..")
const out = path.join(root, "walk-out")
const work = "/private/tmp/dg/walk/work"
const sock = "/tmp/walk.sock"
const KEY = { enter: 36, escape: 53 }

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

const treeSnap = async (): Promise<TreeSnap> => {
  const all: Array<Node> = []

  const walk = (n: Node) => {
    all.push(n)
    n.children?.forEach(walk)
  }

  const parsed: { tree: { accessibility: Node; elements?: ReadonlyArray<El> } } = JSON.parse(
    await inspect("tree", "--compact"),
  )

  walk(parsed.tree.accessibility)
  const elements = (parsed.tree.elements ?? []).filter((e) => e.exiting !== true)

  return { nodes: all, elements }
}

const nodes = async (): Promise<ReadonlyArray<Node>> => (await treeSnap()).nodes

const elements = async (): Promise<ReadonlyArray<El>> => (await treeSnap()).elements

const send = async (...events: ReadonlyArray<InputEvent>) => {
  await inspect("input", "--compact", JSON.stringify(events))
  await Bun.sleep(400)
}

const tap = (key: string) => send({ type: "tap", key })

const stopProcess = async (proc: Bun.Subprocess | undefined) => {
  if (proc === undefined) return
  proc.kill("SIGINT")
  await Promise.race([proc.exited, Bun.sleep(8000)])

  if (proc.exitCode === null) {
    proc.kill("SIGKILL")
    await proc.exited
  }
}

const pngDimensions = (bytes: Uint8Array): readonly [number, number] | undefined => {
  if (bytes.length < 24) return undefined

  const isPng =
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a

  if (!isPng) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  return [view.getUint32(16, false), view.getUint32(20, false)]
}

const ovalCoords = (cx: number, cy: number, rx: number, ry: number, steps = 14): ReadonlyArray<number> => {
  const coords: Array<number> = []

  for (let i = 0; i <= steps; i += 1) {
    const theta = Math.PI + (2 * Math.PI * i) / steps
    coords.push(Math.round(cx + rx * Math.cos(theta)), Math.round(cy + ry * Math.sin(theta)))
  }

  return coords
}

const go = async (): Promise<number> => {
  let bad = 0
  const dir = path.join(out, "light")
  await fs.mkdir(dir, { recursive: true })
  await fs.rm(sock, { force: true })

  const log = (...words: ReadonlyArray<string>) => {
    console.log("light", ...words)

    return fs.appendFile(path.join(dir, "log.txt"), `${words.join(" ")}\n`)
  }

  let frame: ReadonlyArray<number> = [0, 0, 1440, 900]

  const picture = async (file: string) => {
    await run(["screencapture", "-x", "-R", frame.join(","), path.join(dir, file)]).catch((error) => log(String(error)))

    return file
  }

  const dump = async (name: string) => {
    const snap = await treeSnap()

    const lines = snap.nodes.map((n) =>
      [n.role, n.key, n.name, n.value, n.states?.join(" "), n.bounds?.map(Math.round).join(",")]
        .map((x) => x ?? "")
        .join("\t"),
    )

    const elLines = snap.elements
      .filter((e) => e.key !== undefined || (e.text !== undefined && e.text.length > 0))
      .map((e) =>
        [e.role, e.key, e.label, e.text, e.rect?.map(Math.round).join(","), e.path].map((x) => x ?? "").join("\t"),
      )

    await fs.writeFile(
      path.join(dir, `${name}.tsv`),
      `${lines.join("\n")}\n\n--- ELEMENTS ---\n${elLines.join("\n")}\n`,
    )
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

  const findEl = async (is: (e: El) => boolean, what: string, seconds = 20): Promise<El> => {
    const end = Date.now() + seconds * 1000

    for (;;) {
      const found = (await elements()).find(is)

      if (found !== undefined) return found

      if (Date.now() > end) throw new Error(`element not there: ${what}`)
      await Bun.sleep(250)
    }
  }

  const waitUntil = async (check: () => Promise<boolean>, what: string, seconds = 20): Promise<void> => {
    const end = Date.now() + seconds * 1000

    for (;;) {
      if (await check()) return

      if (Date.now() > end) throw new Error(`timed out: ${what}`)
      await Bun.sleep(250)
    }
  }

  const byKey = (key: string, seconds?: number) => findEl((e) => e.key === key, key, seconds)

  const middleRect = (rect: ReadonlyArray<number> | undefined): readonly [number, number] => {
    const [x = 0, y = 0, w = 0, h = 0] = rect ?? []

    return [(frame[0] ?? 0) + x + w / 2, (frame[1] ?? 0) + y + h / 2]
  }

  const middle = (n: Node): readonly [number, number] => middleRect(n.bounds)

  const press = async (n: Node) => {
    const [x, y] = middle(n)
    await act("click", x, y)
    await Bun.sleep(450)
  }

  const pressEl = async (e: El) => {
    const [x, y] = middleRect(e.rect)
    await act("click", x, y)
    await Bun.sleep(450)
  }

  const waitCommentWords = (seconds = 10) =>
    findEl((e) => e.key === "comment-words" || (e.path?.includes("comment-words") ?? false), "comment-words", seconds)

  const pageRect = async (): Promise<readonly [number, number, number, number]> => {
    const page = await find((n) => n.name === "Page" && n.role === "group", "the Page group", 20)
    const [x = 0, y = 0, w = 0, h = 0] = page.bounds ?? []

    if (w <= 0 || h <= 0) throw new Error(`Page has invalid bounds: ${JSON.stringify(page.bounds)}`)

    return [(frame[0] ?? 0) + x, (frame[1] ?? 0) + y, w, h]
  }

  const ocrPage = async (): Promise<{
    readonly rect: readonly [number, number, number, number]
    readonly lines: ReadonlyArray<OcrLine>
  }> => {
    const rect = await pageRect()
    const shot = path.join(dir, "_scan.png")
    await run(["screencapture", "-x", "-R", rect.map(Math.round).join(","), shot])

    const lines = (await act("words", shot))
      .trim()
      .split("\n")
      .flatMap((line): ReadonlyArray<OcrLine> => {
        const parts = line.split(" ")

        if (parts.length < 5) return []
        const rx = Number(parts[0])
        const ry = Number(parts[1])
        const rw = Number(parts[2])
        const rh = Number(parts[3])

        if ([rx, ry, rw, rh].some(Number.isNaN)) return []

        return [{ rx, ry, rw, rh, text: parts.slice(4).join(" ") }]
      })

    return { rect, lines }
  }

  const locateBox = async (
    pattern: RegExp,
    fallback: readonly [number, number, number, number],
  ): Promise<ScreenBox> => {
    const { rect, lines } = await ocrPage()
    const hit = lines.find((line) => pattern.test(line.text))

    if (hit !== undefined) {
      const w = hit.rw * rect[2]
      const h = hit.rh * rect[3]
      const cx = rect[0] + hit.rx * rect[2]
      const cy = rect[1] + hit.ry * rect[3]

      return { x: cx - w / 2, y: cy - h / 2, w, h, cx, cy, matched: hit.text }
    }

    const x = rect[0] + fallback[0] * rect[2]
    const y = rect[1] + fallback[1] * rect[3]
    const w = fallback[2] * rect[2]
    const h = fallback[3] * rect[3]

    return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 }
  }

  const tagName = async (): Promise<string | undefined> => {
    const all = await elements()
    const el = all.find((e) => e.key === "page-marks-tag-name")

    return el?.text ?? el?.label
  }

  const ensureCommentOn = async () => {
    const all = await elements()

    if (all.some((e) => e.key === "page-marks-frame")) return
    await pressEl(await byKey("page-comment", 15))
    await byKey("page-marks-frame", 15)
  }

  const setTreeVisible = async (wantVisible: boolean) => {
    const toggle = (await nodes()).find((n) => n.key === "files-toggle-tree")

    if (toggle === undefined) return
    const isShown = /Hide/i.test(toggle.name ?? "")

    if (isShown !== wantVisible) {
      await press(toggle)
      await Bun.sleep(400)
    }
  }

  const step = async (name: string, what: () => Promise<string>) => {
    try {
      const said = await what()
      await log("ok  ", name, said)
    } catch (error) {
      bad += 1
      await log("FAIL", name, String(error))
      await dump(`tree-${name.replaceAll(/[^a-z0-9]+/gi, "-")}`).catch(() => {})
      await picture(`FAIL-${name.replaceAll(/[^a-z0-9]+/gi, "-")}.png`).catch(() => {})
    }
  }

  const slot = Bun.spawn(["bun", "acceptance/walk/walk.ts", "walk"], {
    cwd: root,
    stdout: Bun.file(path.join(dir, "slot.log")),
    stderr: Bun.file(path.join(dir, "slot-errors.log")),
  })

  let client: Bun.Subprocess | undefined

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
        `. ${work}/env.sh; cd ${work}; exec ${root}/packages/desktop/target/debug/vibest-desktop --inspect-socket ${sock} --size 1440x900 --theme light`,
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
    await act("activate", clientPid)
    frame = (await act("window", clientPid)).trim().split(" ").map(Number)
    await log("window", JSON.stringify(frame))

    if (shopRow.states?.includes("selected") !== true) {
      await press(shopRow)
    }

    const startField = await find(
      (n) => (n.key?.startsWith("start-field-") ?? false) && (n.key?.endsWith("/shop") ?? false),
      "shop start field",
      30,
    )

    await find(
      (n) =>
        (n.key?.startsWith("start-button-") ?? false) &&
        (n.key?.endsWith("/shop") ?? false) &&
        n.states?.includes("disabled") !== true,
      "enabled shop start button",
      30,
    )

    await tap(startField.key ?? "")
    await send({ type: "type", text: "Where is the pricing page?" })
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
    await find((n) => n.role === "link" && n.key === "site/index.html", "site/index.html link in chat", 45)

    await tap("panel-add-button")
    await press(await find((n) => n.name === "Files" && /item/i.test(n.role ?? ""), "Files in the menu"))
    const siteFolder = await find((n) => n.name === "site" && /tree/i.test(n.role ?? ""), "site folder in Files")

    if (siteFolder.states?.includes("collapsed") === true) await press(siteFolder)
    await press(await find((n) => n.name === "index.html" && /tree/i.test(n.role ?? ""), "index.html in Files"))
    await byKey("page-comment", 20)
    await setTreeVisible(false)
    await Bun.sleep(700)

    await step("1-bar-with-three-tools", async () => {
      await ensureCommentOn()
      await byKey("page-bar-tool-point", 10)
      await byKey("page-bar-tool-arrow", 10)
      await byKey("page-bar-tool-pen", 10)
      const hint = await byKey("page-bar-hint", 10)
      await act("move", (frame[0] ?? 0) + 40, (frame[1] ?? 0) + 40)
      await Bun.sleep(350)
      await picture("01-bar-with-three-tools.png")

      if (hint.text !== "Click a part, or drag") {
        throw new Error(`unexpected empty hint: ${JSON.stringify(hint.text)}`)
      }

      return `hint=${JSON.stringify(hint.text)}`
    })

    await step("2-box-being-drawn", async () => {
      await ensureCommentOn()
      const heading = await locateBox(/Plans for growing teams/i, [0.06, 0.11, 0.48, 0.05])
      const x1 = Math.round(heading.x - 14)
      const y1 = Math.round(heading.y - 10)
      const x2 = Math.round(heading.x + heading.w + 14)
      const y2 = Math.round(heading.y + heading.h + 10)

      await act("drag-shot", path.join(dir, "02-box-being-drawn.png"), frame.join(","), x1, y1, x2, y2)
      await waitCommentWords(10)
      await Bun.sleep(300)
      const name = await tagName()
      const hasWiden = (await elements()).some((e) => e.key === "page-marks-tag-widen")

      if (hasWiden) throw new Error("drawn box offered widen button")
      await act("type", "Make the main heading bolder.")
      await Bun.sleep(250)
      await act("key", KEY.enter, "cmd")
      await byKey("page-marks-mark-1", 10)

      return `ocr=${JSON.stringify(heading.matched ?? null)} tag=${JSON.stringify(name ?? null)}`
    })

    await step("3-arrow-with-field-and-text", async () => {
      await ensureCommentOn()
      await pressEl(await byKey("page-bar-tool-arrow", 10))
      await Bun.sleep(250)
      const button = await locateBox(/Choose Team/i, [0.38, 0.37, 0.22, 0.045])
      const sx = Math.round(button.cx + 90)
      const sy = Math.round(button.cy + 62)
      const tx = Math.round(button.cx)
      const ty = Math.round(button.cy)

      await act("drag", sx, sy, tx, ty)
      await waitCommentWords(10)
      await Bun.sleep(300)
      const name = await tagName()
      const hasWiden = (await elements()).some((e) => e.key === "page-marks-tag-widen")

      if (hasWiden) throw new Error("drawn arrow offered widen button")
      await act("type", "Use solid fill for the Team button.")
      await Bun.sleep(350)
      await picture("03-arrow-with-field-and-text.png")
      await act("key", KEY.enter, "cmd")
      await byKey("page-marks-mark-2", 10)

      return `ocr=${JSON.stringify(button.matched ?? null)} tag=${JSON.stringify(name ?? null)}`
    })

    await step("4-pen-circle-kept-after-scroll", async () => {
      await ensureCommentOn()
      const rect = await pageRect()
      const midX = Math.round(rect[0] + rect[2] * 0.5)
      const midY = Math.round(rect[1] + rect[3] * 0.5)
      await act("wheel", midX, midY, -36, 18)
      await Bun.sleep(600)

      await pressEl(await byKey("page-bar-tool-pen", 10))
      await Bun.sleep(250)

      const cell = await locateBox(
        /Nightly backups|Artifact storage|History retention|Custom domains|Build minutes/i,
        [0.08, 0.44, 0.24, 0.04],
      )

      const coords = ovalCoords(cell.cx, cell.cy, Math.max(cell.w / 2 + 16, 44), Math.max(cell.h / 2 + 12, 20))
      await act("drag", ...coords)
      await waitCommentWords(10)
      await Bun.sleep(300)
      const name = await tagName()
      const hasWiden = (await elements()).some((e) => e.key === "page-marks-tag-widen")

      if (hasWiden) throw new Error("drawn pen circle offered widen button")
      await act("type", "Include nightly backups on Solo too.")
      await Bun.sleep(250)
      await act("key", KEY.enter, "cmd")
      const markBefore = await byKey("page-marks-mark-3", 10)
      const yBefore = markBefore.rect?.[1] ?? 0

      await act("wheel", midX, midY, 26, 6)
      await Bun.sleep(600)
      const markAfter = await byKey("page-marks-mark-3", 10)
      const yAfter = markAfter.rect?.[1] ?? 0
      await picture("04-pen-circle-kept-after-scroll.png")

      const shift = Math.round(yAfter - yBefore)

      if (shift < 20) {
        throw new Error(`kept pen mark did not move with scroll: y ${Math.round(yBefore)} -> ${Math.round(yAfter)}`)
      }

      return `ocr=${JSON.stringify(cell.matched ?? null)} tag=${JSON.stringify(name ?? null)} shift=+${shift}`
    })

    await step("5-conversation-message-with-three-pictures", async () => {
      const sentDir = path.join(dir, "sent")
      await fs.mkdir(sentDir, { recursive: true })
      await fs.rm(path.join(work, "sent-comments-raw.txt"), { force: true })

      await pressEl(await byKey("page-bar-send", 10))
      const sentNotice = await byKey("page-bar-sent", 25)
      const sentText = (await elements()).find((e) => (e.text ?? "").startsWith("Sent to "))?.text

      let rawMessage = ""

      await waitUntil(
        async () => {
          rawMessage = await fs.readFile(path.join(work, "sent-comments-raw.txt"), "utf8").catch(() => "")

          return rawMessage.length > 0
        },
        "delivered comment message in fake model",
        25,
      )

      await waitUntil(
        async () => (await elements()).some((e) => (e.text ?? "").includes("Got all three comments and pictures.")),
        "agent reply visible in conversation",
        20,
      )

      await Bun.sleep(600)
      await picture("05-conversation-message-with-three-pictures.png")

      await fs.writeFile(path.join(sentDir, "sent-message-raw.txt"), rawMessage)

      const attachmentPaths = [...rawMessage.matchAll(/<attachment>([^<]+)<\/attachment>/g)].map((m) => m[1] ?? "")

      const plainMessage = rawMessage
        .split("\n")
        .filter((line) => !line.startsWith("<attachment>"))
        .join("\n")
        .trimEnd()

      await fs.writeFile(path.join(sentDir, "sent-message.txt"), `${plainMessage}\n`)

      const copied: Array<{
        readonly name: string
        readonly bytes: number
        readonly size?: readonly [number, number]
      }> = []

      for (const src of attachmentPaths) {
        if (src.length === 0) continue
        const base = path.basename(src)
        const data = await fs.readFile(src)
        await fs.writeFile(path.join(sentDir, base), data)
        copied.push({ name: base, bytes: data.length, size: pngDimensions(data) })
      }

      await fs.writeFile(
        path.join(sentDir, "manifest.json"),
        `${JSON.stringify({ notice: sentText ?? sentNotice.label, attachments: copied }, null, 2)}\n`,
      )

      if (copied.length !== 3) {
        throw new Error(`expected 3 sent comment pictures, got ${copied.length}: ${JSON.stringify(copied)}`)
      }

      for (const expected of ["box around", "arrow to", "free line at"]) {
        if (!plainMessage.includes(expected)) {
          throw new Error(`sent message missing "${expected}":\n${plainMessage}`)
        }
      }

      for (const file of copied) {
        if (file.size === undefined) throw new Error(`${file.name} is not a valid PNG (${file.bytes} bytes)`)
      }

      return `notice=${sentText ?? "ok"} files=${copied.map((f) => `${f.name}(${f.size?.join("x")})`).join(",")}`
    })

    await step("6-crossed-out-part", async () => {
      const rect = await pageRect()
      const midX = Math.round(rect[0] + rect[2] * 0.5)
      const midY = Math.round(rect[1] + rect[3] * 0.5)
      await act("wheel", midX, midY, 48, 22)
      await Bun.sleep(600)

      await ensureCommentOn()
      await pressEl(await byKey("page-bar-tool-pen", 10))
      await Bun.sleep(250)

      const lead = await locateBox(/Simple monthly billing/i, [0.06, 0.16, 0.55, 0.035])
      const x0 = Math.round(lead.x - 6)
      const x1 = Math.round(lead.x + lead.w * 0.25)
      const x2 = Math.round(lead.x + lead.w * 0.5)
      const x3 = Math.round(lead.x + lead.w * 0.75)
      const x4 = Math.round(lead.x + lead.w + 6)
      const cy = Math.round(lead.cy)

      await act("drag", x0, cy + 2, x1, cy - 3, x2, cy + 3, x3, cy - 3, x4, cy + 1)
      await waitCommentWords(10)
      await Bun.sleep(300)
      const name = await tagName()
      await act("type", "Drop this subtitle.")
      await Bun.sleep(350)
      await picture("06-crossed-out-part.png")
      await act("key", KEY.enter, "cmd")
      await byKey("page-marks-mark-1", 10)
      await Bun.sleep(250)
      await picture("06b-crossed-out-part-kept.png")

      return `ocr=${JSON.stringify(lead.matched ?? null)} tag=${JSON.stringify(name ?? null)}`
    })
  } catch (error) {
    bad += 1
    await log("FAIL", "setup", String(error))
    await dump("tree-setup-fail").catch(() => {})
    await picture("setup-fail.png").catch(() => {})
  } finally {
    await fs.rm(path.join(dir, "_scan.png"), { force: true }).catch(() => {})
    await fs
      .copyFile(path.join(work, "received-messages.jsonl"), path.join(dir, "received-messages.jsonl"))
      .catch(() => {})
    await stopProcess(client)
    slot.kill("SIGTERM")
    await slot.exited
  }

  return bad
}

const main = async () => {
  const failures = await go()
  process.exit(failures === 0 ? 0 : 1)
}

await main()
