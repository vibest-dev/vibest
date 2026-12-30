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
  readonly text: string
}

const root = path.resolve(import.meta.dirname, "../..")
const out = path.join(root, "walk-out")
const work = "/private/tmp/dg/walk/work"
const shop = path.join(work, "repos/shop")
const indexHtmlPath = path.join(shop, "site/index.html")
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

        if (parts.length < 3) return []
        const rx = Number(parts[0])
        const ry = Number(parts[1])

        if (Number.isNaN(rx) || Number.isNaN(ry)) return []

        return [{ rx, ry, text: parts.slice(2).join(" ") }]
      })

    return { rect, lines }
  }

  const locateInPage = async (
    pattern: RegExp,
    fallback: readonly [number, number],
  ): Promise<{ readonly pt: readonly [number, number]; readonly matched?: string }> => {
    const { rect, lines } = await ocrPage()
    const hit = lines.find((line) => pattern.test(line.text))

    if (hit !== undefined) {
      return {
        pt: [rect[0] + hit.rx * rect[2], rect[1] + hit.ry * rect[3]],
        matched: hit.text,
      }
    }

    return {
      pt: [rect[0] + fallback[0] * rect[2], rect[1] + fallback[1] * rect[3]],
    }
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

  const ensureCommentOff = async () => {
    const all = await elements()

    if (!all.some((e) => e.key === "page-marks-frame")) return
    const stop = all.find((e) => e.key === "page-bar-stop")

    if (stop !== undefined) {
      await pressEl(stop)
    } else {
      await pressEl(await byKey("page-comment", 10))
    }

    await waitUntil(async () => !(await elements()).some((e) => e.key === "page-marks-frame"), "comment mode off", 10)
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
      await picture(`FAIL-${name.replaceAll(/[^a-z0-9]+/gi, "-")}`).catch(() => {})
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

    const originalHtml = await fs.readFile(indexHtmlPath, "utf8")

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
    await Bun.sleep(600)
    await picture("00-page-opened")

    await step("1-hover-parts", async () => {
      await ensureCommentOn()
      await Bun.sleep(400)

      const results: Array<string> = []

      const heading = await locateInPage(/Plans for growing teams/i, [0.35, 0.14])
      await act("move", ...heading.pt)
      await Bun.sleep(450)
      const hTag = await tagName()
      results.push(`heading=${JSON.stringify(hTag ?? null)}`)
      await picture("step1-hover-heading")

      const card = await locateInPage(/Shared workspaces/i, [0.5, 0.34])
      await act("move", ...card.pt)
      await Bun.sleep(450)
      const cTag = await tagName()
      results.push(`card=${JSON.stringify(cTag ?? null)}`)
      await picture("step1-hover-card")

      const shadow = await locateInPage(/Annual billing/i, [0.4, 0.5])
      await act("move", ...shadow.pt)
      await Bun.sleep(450)
      const sTag = await tagName()
      results.push(`shadow=${JSON.stringify(sTag ?? null)}`)
      await picture("step1-hover-shadow")

      const iframe = await locateInPage(/Live estimate widget|\$60/i, [0.4, 0.62])
      await act("move", ...iframe.pt)
      await Bun.sleep(450)
      const iTag = await tagName()
      results.push(`iframe=${JSON.stringify(iTag ?? null)}`)
      await picture("step1-hover-iframe")

      if (hTag === undefined || cTag === undefined) {
        throw new Error(`hover tag missing (${results.join(" ")})`)
      }

      if (hTag === cTag) {
        throw new Error(`hover tag did not change between heading and card: ${hTag}`)
      }

      return results.join(" ")
    })

    await step("2-mark-add-scroll-mark", async () => {
      await ensureCommentOn()
      const card = await locateInPage(/Shared workspaces|Choose Team/i, [0.5, 0.34])
      await act("click", ...card.pt)
      await waitCommentWords(10)
      await Bun.sleep(250)
      await act("type", "Highlight Team as the recommended plan.")
      await Bun.sleep(300)
      await picture("step2a-card-writing")

      await act("key", KEY.enter, "cmd")
      const mark1Before = await byKey("page-marks-mark-1", 10)
      const count1 = await byKey("page-bar-count", 10)
      const mark1YBefore = mark1Before.rect?.[1] ?? 0
      await picture("step2b-card-added")

      const rect = await pageRect()
      const midX = rect[0] + rect[2] * 0.5
      const midY = rect[1] + rect[3] * 0.5
      await act("wheel", midX, midY, -36, 18)
      await Bun.sleep(600)
      await picture("step2c-scrolled-down")

      const rowTarget = await locateInPage(
        /Nightly backups|Custom domains|Outgoing webhooks|Priority support|Storage|Retention/i,
        [0.35, 0.45],
      )

      await act("click", ...rowTarget.pt)
      await waitCommentWords(10)
      await Bun.sleep(250)
      await act("type", "Include this feature in the Team plan.")
      await Bun.sleep(300)
      await act("key", KEY.enter, "cmd")
      const mark2AtBottom = await byKey("page-marks-mark-2", 10)
      const count2 = await byKey("page-bar-count", 10)
      const mark2YAtBottom = mark2AtBottom.rect?.[1] ?? 0
      await picture("step2d-second-mark-lower")

      await act("wheel", midX, midY, 28, 6)
      await Bun.sleep(550)
      const mark2Shifted = await byKey("page-marks-mark-2", 10)
      const mark2YShifted = mark2Shifted.rect?.[1] ?? 0
      await picture("step2e-mark2-moved-with-scroll")

      await act("wheel", midX, midY, 40, 22)
      await Bun.sleep(600)
      const mark1Back = await byKey("page-marks-mark-1", 10)
      const mark1YBack = mark1Back.rect?.[1] ?? 0
      await picture("step2f-scrolled-back-to-mark1")

      const shiftDelta = Math.round(mark2YShifted - mark2YAtBottom)
      const returnDrift = Math.round(Math.abs(mark1YBack - mark1YBefore))

      if (shiftDelta < 20) {
        throw new Error(`mark 2 did not move down with upward scroll: ${mark2YAtBottom} -> ${mark2YShifted}`)
      }

      if (returnDrift > 20) {
        throw new Error(`mark 1 drifted after scrolling back to top: ${mark1YBefore} -> ${mark1YBack}`)
      }

      return `count1=${count1.label} count2=${count2.label} mark1Y=${Math.round(mark1YBefore)}->${Math.round(mark1YBack)} mark2Shift=+${shiftDelta}`
    })

    await step("3-send-three-marks", async () => {
      await ensureCommentOn()
      const sentDir = path.join(dir, "sent")
      await fs.mkdir(sentDir, { recursive: true })
      await fs.rm(path.join(work, "sent-comments-raw.txt"), { force: true })

      const third = await locateInPage(/Unlimited workspaces|Contact sales|Scale/i, [0.83, 0.34])
      await act("click", ...third.pt)
      await waitCommentWords(10)
      await Bun.sleep(250)
      await act("type", "Clarify annual discount next to Scale.")
      await Bun.sleep(350)

      const sendBtn = await byKey("page-field-send", 10)
      await picture("step3a-field-send-3")

      if (sendBtn.label !== "Send 3") {
        await log("note", `expected Send 3 button label, got ${JSON.stringify(sendBtn.label)}`)
      }

      await pressEl(sendBtn)
      const sentNotice = await byKey("page-bar-sent", 25)
      const sentText = (await elements()).find((e) => (e.text ?? "").startsWith("Sent to "))?.text
      await picture("step3b-sent-notice")

      let rawMessage = ""

      await waitUntil(
        async () => {
          rawMessage = await fs.readFile(path.join(work, "sent-comments-raw.txt"), "utf8").catch(() => "")

          return rawMessage.length > 0
        },
        "delivered comment message in fake model",
        25,
      )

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
        `${JSON.stringify({ notice: sentText ?? sentNotice.label, sendLabel: sendBtn.label, attachments: copied }, null, 2)}\n`,
      )

      if (copied.length < 3) {
        throw new Error(`expected 3 sent comment pictures, got ${copied.length}: ${JSON.stringify(copied)}`)
      }

      for (const file of copied) {
        if (file.size === undefined) throw new Error(`${file.name} is not a valid PNG (${file.bytes} bytes)`)
      }

      return `label=${sendBtn.label} notice=${sentText ?? "ok"} files=${copied.map((f) => `${f.name}(${f.size?.join("x")})`).join(",")}`
    })

    await step("4-disk-change-and-gone", async () => {
      try {
        await ensureCommentOn()
        const team = await locateInPage(/Shared workspaces|Choose Team/i, [0.5, 0.34])
        await act("click", ...team.pt)
        await waitCommentWords(10)
        await Bun.sleep(250)
        await act("type", "Double-check the Team seat limit.")
        await Bun.sleep(250)
        await act("key", KEY.enter, "cmd")
        const markBefore = await byKey("page-marks-mark-1", 10)
        const yBefore = markBefore.rect?.[1] ?? 0
        await picture("step4a-before-disk-edit")

        const shiftedHtml = originalHtml.replace(
          '<section id="plans" aria-label="Plans">',
          '<p class="banner">Updated Q1 pricing: every plan now includes live previews, shared notes, and full export.</p>\n      <section id="plans" aria-label="Plans">',
        )

        await fs.writeFile(indexHtmlPath, shiftedHtml)

        let yAfterShift = yBefore

        await waitUntil(
          async () => {
            const m = (await elements()).find((e) => e.key === "page-marks-mark-1")

            if (m?.rect === undefined) return false
            yAfterShift = m.rect[1] ?? yBefore

            return yAfterShift > yBefore + 18
          },
          `mark 1 to shift down after disk edit (was y=${Math.round(yBefore)})`,
          15,
        )

        await Bun.sleep(300)
        await picture("step4b-reloaded-mark-found")

        const withoutTeamHtml = shiftedHtml.replace(
          /<article class="card featured" id="team-plan">[\s\S]*?<\/article>/,
          "",
        )

        await fs.writeFile(indexHtmlPath, withoutTeamHtml)

        await waitUntil(
          async () => !(await elements()).some((e) => e.key === "page-marks-mark-1"),
          "mark 1 badge to disappear when its part is removed",
          15,
        )

        await Bun.sleep(300)
        const countEl = await byKey("page-bar-count", 10)
        await pressEl(countEl)
        await byKey("page-bar-list", 10)

        const goneInList = await findEl(
          (e) => (e.key?.startsWith("page-bar-part-") ?? false) && e.text === "This part is gone",
          '"This part is gone" in comment list',
          10,
        )

        await picture("step4c-part-gone-list")

        const openRow = await findEl((e) => e.key?.startsWith("page-bar-open-") ?? false, "comment row to open", 10)
        await pressEl(openRow)
        const goneTag = await byKey("page-marks-tag-name", 10)
        await picture("step4d-part-gone-field")

        await act("key", KEY.escape)
        await Bun.sleep(300)

        return `shifted y=${Math.round(yBefore)}->${Math.round(yAfterShift)} list=${goneInList.text} tag=${goneTag.text}`
      } finally {
        await fs.writeFile(indexHtmlPath, originalHtml)
        await Bun.sleep(1500)
      }
    })

    await step("5-switch-file-and-close-tab", async () => {
      const hasCount = (await elements()).some((e) => e.key === "page-bar-count")

      if (!hasCount) {
        await ensureCommentOn()
        const solo = await locateInPage(/One project|Start free/i, [0.17, 0.34])
        await act("click", ...solo.pt)
        await waitCommentWords(10)
        await act("type", "Keep across tab close.")
        await act("key", KEY.enter, "cmd")
        await byKey("page-bar-count", 10)
      } else {
        await byKey("page-marks-mark-1", 10).catch(() => undefined)
      }

      await setTreeVisible(true)
      await Bun.sleep(400)
      await picture("step5a-tree-with-comment-badge")

      const readme = await find(
        (n) => n.key === "README.md" || (n.name === "README.md" && /tree/i.test(n.role ?? "")),
        "README.md in Files",
        10,
      )

      await press(readme)
      await byKey("file-document", 15)
      await picture("step5b-switched-to-readme")

      const indexItem = await find(
        (n) => n.key === "site/index.html" || (n.name === "index.html" && /tree/i.test(n.role ?? "")),
        "index.html in Files",
        10,
      )

      await press(indexItem)
      await byKey("page-comment", 15)
      const countBack = await byKey("page-bar-count", 15)
      await byKey("page-marks-mark-1", 15)
      await picture("step5c-back-to-index")

      const indexTab = await findEl(
        (e) => (e.key?.startsWith("tab-file-") ?? false) && (e.key?.endsWith("site/index.html") ?? false),
        "index.html file tab",
        10,
      )

      const tabKey = indexTab.key ?? ""
      await act("move", ...middleRect(indexTab.rect))
      await Bun.sleep(250)
      await pressEl(await byKey(`${tabKey}-close`, 10))

      await waitUntil(
        async () => !(await elements()).some((e) => e.key === tabKey || e.key === "file-page"),
        "index.html tab closed",
        10,
      )

      await picture("step5d-tab-closed")

      let reopenItem = (await nodes()).find(
        (n) => n.key === "site/index.html" || (n.name === "index.html" && /tree/i.test(n.role ?? "")),
      )

      if (reopenItem === undefined) {
        const filesTab = (await elements()).find((e) => e.key === "tab-files")

        if (filesTab !== undefined) {
          await pressEl(filesTab)
        } else {
          await tap("panel-add-button")
          await press(await find((n) => n.name === "Files" && /item/i.test(n.role ?? ""), "Files in menu", 10))
        }

        const folder = await find(
          (n) => n.key === "site" || (n.name === "site" && /tree/i.test(n.role ?? "")),
          "site folder",
          10,
        )

        if (folder.states?.includes("collapsed") === true) await press(folder)
        reopenItem = await find(
          (n) => n.key === "site/index.html" || (n.name === "index.html" && /tree/i.test(n.role ?? "")),
          "index.html in Files",
          10,
        )
      }

      await press(reopenItem)
      await byKey("page-comment", 15)
      const countReopened = await byKey("page-bar-count", 15)
      await byKey("page-marks-mark-1", 15)
      await picture("step5e-tab-reopened-with-comment")

      return `back=${countBack.label} reopened=${countReopened.label}`
    })

    await step("6-comment-off-input-and-link", async () => {
      await ensureCommentOff()
      await setTreeVisible(false)
      await Bun.sleep(500)

      const rect = await pageRect()
      const fieldPt = await locateInPage(/Filter plans/i, [0.82, 0.035])

      const clickInput: readonly [number, number] =
        fieldPt.matched !== undefined ? fieldPt.pt : [rect[0] + rect[2] - 95, rect[1] + 24]

      await act("click", ...clickInput)
      await Bun.sleep(350)
      await act("type", "audit")
      await Bun.sleep(500)

      const afterType = await ocrPage()
      const sawFilter = afterType.lines.some((line) => /Filter:\s*audit|audit/i.test(line.text))
      await picture("step6a-typed-in-page-field")

      const aboutPt = await locateInPage(/^About$/i, [0.16, 0.035])

      const clickAbout: readonly [number, number] =
        aboutPt.matched !== undefined ? aboutPt.pt : [rect[0] + 82, rect[1] + 24]

      await act("click", ...clickAbout)

      const aboutTab = await findEl(
        (e) => (e.key?.startsWith("tab-file-") ?? false) && (e.key?.endsWith("about.html") ?? false),
        "about.html tab opened from link click",
        15,
      )

      await Bun.sleep(700)
      const afterLink = await ocrPage()
      const sawAbout = afterLink.lines.some((line) => /About Acme/i.test(line.text))
      await picture("step6b-clicked-page-link")

      if (!sawFilter) {
        throw new Error(
          `typing "audit" did not appear on page (OCR: ${afterType.lines.map((l) => l.text).join(" | ")})`,
        )
      }

      if (!sawAbout) {
        throw new Error(
          `about.html did not render "About Acme" (OCR: ${afterLink.lines.map((l) => l.text).join(" | ")})`,
        )
      }

      return `filter=ok tab=${aboutTab.key}`
    })
  } catch (error) {
    bad += 1
    await log("FAIL", "setup", String(error))
    await dump("tree-setup-fail").catch(() => {})
    await picture("setup-fail").catch(() => {})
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
  let failures = 0

  for (const theme of ["light", "dark"]) {
    failures += await go(theme)
  }

  process.exit(failures === 0 ? 0 : 1)
}

await main()
