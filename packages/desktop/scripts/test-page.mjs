#!/usr/bin/env node
// Runs features/files/src/web/page.js inside headless Chrome/Chromium against fixture HTML pages to verify part
// picking, human-readable names, block-spaced textOf (never reading form fields), wider/narrow, keyboard stepping,
// field placement (reachOf/hides/bar clearance), gone tracking, and trusted-only links.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE_JS = readFileSync(resolve(HERE, "../features/files/src/web/page.js"), "utf8")

function findBrowser() {
  const candidates = [
    process.env.CHROME_BIN,
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean)
  for (const path of candidates) {
    if (existsSync(path)) return path
  }
  throw new Error(`No Chrome/Chromium binary found (checked: ${candidates.join(", ")})`)
}

async function startBrowser() {
  const bin = findBrowser()
  const profile = mkdtempSync(join(tmpdir(), "vibest-page-test-"))
  const proc = spawn(
    bin,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--disable-extensions",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  )

  const wsUrl = await new Promise((resolveUrl, rejectUrl) => {
    let stderr = ""
    const timer = setTimeout(() => rejectUrl(new Error(`Browser startup timed out:\n${stderr}`)), 15_000)
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8")
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/)
      if (match) {
        clearTimeout(timer)
        resolveUrl(match[1])
      }
    })
    proc.once("exit", (code) => {
      clearTimeout(timer)
      rejectUrl(new Error(`Browser exited early (${code}):\n${stderr}`))
    })
  })

  const ws = new WebSocket(wsUrl)
  await new Promise((resolveOpen, rejectOpen) => {
    ws.addEventListener("open", resolveOpen, { once: true })
    ws.addEventListener("error", (ev) => rejectOpen(new Error(`CDP WebSocket error: ${ev.message || "unknown"}`)), {
      once: true,
    })
  })

  let nextId = 1
  const pending = new Map()
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(String(ev.data))
    if (msg.id && pending.has(msg.id)) {
      const { resolve: ok, reject: fail } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) fail(new Error(`CDP error ${msg.error.code}: ${msg.error.message}`))
      else ok(msg.result)
    }
  })

  const send = (method, params = {}, sessionId = undefined) =>
    new Promise((ok, fail) => {
      const id = nextId++
      pending.set(id, { resolve: ok, reject: fail })
      const payload = sessionId ? { id, method, params, sessionId } : { id, method, params }
      ws.send(JSON.stringify(payload))
    })

  const close = async () => {
    try {
      ws.close()
    } catch {}
    try {
      proc.kill("SIGTERM")
    } catch {}
    await new Promise((done) => {
      const t = setTimeout(() => {
        try {
          proc.kill("SIGKILL")
        } catch {}
        done()
      }, 2000)
      proc.once("exit", () => {
        clearTimeout(t)
        done()
      })
    })
    rmSync(profile, { recursive: true, force: true })
  }

  return { send, close }
}

async function openFixture(browser, html, width = 800, height = 600) {
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" })
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true })
  await browser.send("Page.enable", {}, sessionId)
  await browser.send(
    "Emulation.setDeviceMetricsOverride",
    { width, height, deviceScaleFactor: 1, mobile: false },
    sessionId,
  )
  const { frameTree } = await browser.send("Page.getFrameTree", {}, sessionId)
  await browser.send("Page.setDocumentContent", { frameId: frameTree.frame.id, html }, sessionId)

  const evalJs = async (expression) => {
    const res = await browser.send(
      "Runtime.evaluate",
      { expression, awaitPromise: true, returnByValue: true },
      sessionId,
    )
    if (res.exceptionDetails) {
      throw new Error(`JS error: ${res.exceptionDetails.text} ${JSON.stringify(res.exceptionDetails.exception)}`)
    }
    return res.result?.value
  }

  await evalJs(`(() => {
    window.__msgs = [];
    window.webkit = {
      messageHandlers: {
        vibest: { postMessage(raw) { window.__msgs.push(JSON.parse(raw)); } },
      },
    };
  })()`)
  await evalJs(PAGE_JS)

  const takeMessages = () => evalJs("window.__msgs.splice(0)")
  const centerOf = (selector) =>
    evalJs(`(() => {
      const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    })()`)
  const close = () => browser.send("Target.closeTarget", { targetId })
  return { evalJs, takeMessages, centerOf, close }
}

const browser = await startBrowser()
try {
  // 1. Part picking, human-readable names, block-spaced textOf, and never reading form inputs / contenteditable.
  {
    const page = await openFixture(
      browser,
      `<!doctype html>
      <html><head><style>
        body { margin: 0; font: 14px/20px sans-serif; }
        #hero { margin: 20px; padding: 20px; width: 420px; }
        .flexcard { display: flex; gap: 6px; padding: 8px; width: 320px; }
        .hidden { display: none; }
      </style></head><body>
        <section id="hero">
          <h1 id="title">The open source alternative to everything we build</h1>
          <p id="para">Click <span id="inline-word">here</span> to read the full release notes.</p>
          <button id="icon-btn" aria-label="Close panel"><svg width="16" height="16"><path d="M0 0h16v16H0z"/></svg></button>
          <svg id="bare-svg" width="24" height="24"><rect width="24" height="24"/></svg>
          <div id="card" class="flexcard"><span>中</span><span>点网页的一块</span><span class="hidden">secret</span></div>
          <input id="secret-input" value="super-secret-typed" />
          <div id="editable" contenteditable="true">typed by person</div>
          <a id="doc-link" href="next.html">Next page</a>
        </section>
      </body></html>`,
    )
    try {
      await page.takeMessages()

      // Inline span promotes to its enclosing paragraph; word cut before 30 chars.
      const [wx, wy] = await page.centerOf("#inline-word")
      await page.evalJs(`vibest.keep(1, [${wx}, ${wy}])`)
      const [keptPara] = (await page.takeMessages()).filter((m) => m.t === "kept")
      assert.equal(keptPara.about.path, "#para")
      assert.equal(keptPara.about.kind, "Text")
      assert.equal(keptPara.about.name, "Text “Click here to read the full…”")
      assert.equal(keptPara.canWiden, true)

      // Heading name cuts cleanly at a word boundary before 30 characters.
      const [tx, ty] = await page.centerOf("#title")
      await page.evalJs(`vibest.over(${tx}, ${ty})`)
      const [overTitle] = (await page.takeMessages()).filter((m) => m.t === "over")
      assert.equal(overTitle.name, "Heading “The open source alternative…”")

      // SVG inside button picks the button and names it from aria-label.
      const [bx, by] = await page.centerOf("#icon-btn svg")
      await page.evalJs(`vibest.over(${bx}, ${by})`)
      const [overBtn] = (await page.takeMessages()).filter((m) => m.t === "over")
      assert.equal(overBtn.name, "Button “Close panel”")

      // Bare SVG picks the SVG itself with kind alone ("Icon").
      const [sx, sy] = await page.centerOf("#bare-svg rect")
      await page.evalJs(`vibest.over(${sx}, ${sy})`)
      const [overSvg] = (await page.takeMessages()).filter((m) => m.t === "over")
      assert.equal(overSvg.name, "Icon")

      // Flex children get spaces between blocks and display:none nodes are skipped.
      const [cx, cy] = await page.centerOf("#card")
      await page.evalJs(`vibest.keep(2, [${cx}, ${cy}])`)
      const [keptCard] = (await page.takeMessages()).filter((m) => m.t === "kept")
      assert.equal(keptCard.about.text, "中 点网页的一块")

      // User typing in input and contenteditable is never read.
      const [ix, iy] = await page.centerOf("#secret-input")
      await page.evalJs(`vibest.keep(3, [${ix}, ${iy}])`)
      const [keptInput] = (await page.takeMessages()).filter((m) => m.t === "kept")
      assert.equal(keptInput.about.text, "")
      assert.equal(keptInput.about.name, "Field")

      const [ex, ey] = await page.centerOf("#editable")
      await page.evalJs(`vibest.keep(4, [${ex}, ${ey}])`)
      const [keptEditable] = (await page.takeMessages()).filter((m) => m.t === "kept")
      assert.equal(keptEditable.about.text, "")
      assert.equal(keptEditable.about.name, "Field")

      // Empty body area misses rather than marking body.
      await page.evalJs("vibest.keep(5, [760, 560])")
      const [missed] = (await page.takeMessages()).filter((m) => m.t === "missed")
      assert.equal(missed.number, 5)

      // Widen promotes #para -> #hero, narrow returns to #para.
      await page.evalJs("vibest.widen(1)")
      const [widened] = (await page.takeMessages()).filter((m) => m.t === "changed")
      assert.equal(widened.about.path, "#hero")
      assert.equal(widened.canNarrow, true)

      await page.evalJs("vibest.narrow(1)")
      const [narrowed] = (await page.takeMessages()).filter((m) => m.t === "changed")
      assert.equal(narrowed.about.path, "#para")
      assert.equal(narrowed.canNarrow, false)

      // Synthetic untrusted link click is ignored.
      await page.evalJs("document.getElementById('doc-link').click()")
      const links = (await page.takeMessages()).filter((m) => m.t === "link")
      assert.equal(links.length, 0)
    } finally {
      await page.close()
    }
  }

  // 2. Field placement: right (including empty space inside a wide text box), left, below, above, tall part, and scroll-up.
  {
    const page = await openFixture(
      browser,
      `<!doctype html>
      <html><head><style>
        body { margin: 0; font: 14px/20px sans-serif; height: 1400px; }
        #wide-short { position: absolute; left: 20px; top: 30px; width: 680px; margin: 0; }
        #right-aligned { position: absolute; left: 520px; top: 140px; width: 240px; height: 40px; margin: 0; }
        #full-band { position: absolute; left: 20px; top: 240px; width: 760px; margin: 0; }
        #tall { position: absolute; left: 20px; top: 320px; width: 760px; height: 220px; background: #eee; }
        #near-bottom { position: absolute; left: 20px; top: 550px; width: 760px; height: 36px; margin: 0; }
      </style></head><body>
        <p id="wide-short">Short lead.</p>
        <p id="right-aligned">Right column text</p>
        <p id="full-band">This single paragraph fills the full width of the viewport from left to right so neither side has 320 pixels free for the floating comment field.</p>
        <article id="tall"><span>Tall block</span></article>
        <p id="near-bottom">Behind the bar initially</p>
      </body></html>`,
      800,
      600,
    )
    try {
      await page.takeMessages()

      // Wide paragraph with short words: reachOf leaves empty right side free -> opens to the right.
      await page.evalJs("vibest.keep(1, [40, 40])")
      const [rightPlace] = (await page.takeMessages()).filter((m) => m.t === "kept")
      assert.equal(rightPlace.place.side, "right")

      // Right-column element with no room on right opens to the left.
      await page.evalJs("vibest.keep(2, [560, 155])")
      const [leftPlace] = (await page.takeMessages()).filter((m) => m.t === "kept")
      assert.equal(leftPlace.place.side, "left")

      // Full-width paragraph has no room beside -> opens below.
      await page.evalJs("vibest.keep(3, [50, 250])")
      const [belowPlace] = (await page.takeMessages()).filter((m) => m.t === "kept")
      assert.equal(belowPlace.place.side, "below")

      // Tall part (> 170px high) spanning full width -> opens just below pointer ("at").
      await page.evalJs("vibest.keep(4, [80, 360])")
      const [tallPlace] = (await page.takeMessages()).filter((m) => m.t === "kept")
      assert.equal(tallPlace.place.side, "at")

      // Part initially behind the bottom bar (y=550..586 in 600px viewport) is scrolled up first.
      await page.evalJs("vibest.keep(5, [60, 565])")
      const [scrolled] = (await page.takeMessages()).filter((m) => m.t === "kept")
      assert.ok(scrolled.rect[1] + scrolled.rect[3] <= 532, `expected scrolled up above bar, got rect=${scrolled.rect}`)
    } finally {
      await page.close()
    }
  }

  // 2b. Full-width part near the bottom of a non-scrollable page opens above, clear of the name tag.
  {
    const page = await openFixture(
      browser,
      `<!doctype html>
      <html><head><style>
        body { margin: 0; font: 14px/20px sans-serif; height: 600px; overflow: hidden; }
        #footer-band { position: absolute; left: 20px; top: 470px; width: 760px; margin: 0; }
      </style></head><body>
        <p id="footer-band">This full-width footer line sits near the bottom bar so the comment field must open above it and stay clear of its name tag.</p>
      </body></html>`,
      800,
      600,
    )
    try {
      await page.takeMessages()
      await page.evalJs("vibest.keep(1, [60, 480])")
      const [abovePlace] = (await page.takeMessages()).filter((m) => m.t === "kept")
      assert.equal(abovePlace.place.side, "above")
    } finally {
      await page.close()
    }
  }

  // 3. Keyboard stepping, keepOver, and gone-element tracking after DOM removal.
  {
    const page = await openFixture(
      browser,
      `<!doctype html>
      <html><head><style>body { margin: 20px; font: 14px/20px sans-serif; }</style></head><body>
        <section id="wrap" style="padding: 16px"><h1 id="h">Heading one</h1><p id="p">Second item</p></section>
      </body></html>`,
    )
    try {
      await page.takeMessages()
      await page.evalJs("vibest.step('next')")
      const [step1] = (await page.takeMessages()).filter((m) => m.t === "over")
      assert.equal(step1.name, "Heading “Heading one”")

      await page.evalJs("vibest.step('next')")
      const [step2] = (await page.takeMessages()).filter((m) => m.t === "over")
      assert.equal(step2.name, "Text “Second item”")

      await page.evalJs("vibest.step('up')")
      const [stepUp] = (await page.takeMessages()).filter((m) => m.t === "over")
      assert.equal(stepUp.name, "Area “Heading one Second item”")

      await page.evalJs("vibest.keepOver(1)")
      const [kept] = (await page.takeMessages()).filter((m) => m.t === "kept")
      assert.equal(kept.about.path, "#wrap")

      await page.evalJs("document.getElementById('wrap').remove()")
      await page.evalJs("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))")
      const places = (await page.takeMessages()).filter((m) => m.t === "places")
      const lastPlaces = places[places.length - 1]
      assert.ok(lastPlaces, "expected places event after DOM removal")
      assert.equal(lastPlaces.marks[0].rect, null)
    } finally {
      await page.close()
    }
  }

  console.log("page.js tests passed (3 suites)")
} finally {
  await browser.close()
}
