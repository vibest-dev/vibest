#!/usr/bin/env node
import assert from "node:assert/strict"
import childProcess from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import url from "node:url"

const HERE = path.dirname(url.fileURLToPath(import.meta.url))
const PAGE_JS = fs.readFileSync(path.resolve(HERE, "../features/files/src/web/page.js"), "utf8")

function findBrowser() {
  const candidates = [
    process.env.CHROME_BIN,
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean)

  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin
  }

  throw new Error(`No Chrome/Chromium binary found (checked: ${candidates.join(", ")})`)
}

async function startBrowser() {
  const bin = findBrowser()
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-page-test-"))

  const proc = childProcess.spawn(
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
    fs.rmSync(profile, { recursive: true, force: true })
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
  {
    const page = await openFixture(
      browser,
      `<!doctype html>
      <html><head><style>
        body { margin: 0; font: 14px/20px sans-serif; }
        #hero { margin: 12px; padding: 12px; width: 420px; }
        .flexcard { display: flex; gap: 6px; padding: 8px; width: 320px; }
        .hidden { display: none; }
      </style></head><body>
        <section id="hero">
          <h1 id="title">The open source alternative to everything we build</h1>
          <p id="para">Click <span id="inline-word">here</span> to read the full release notes.</p>
          <button id="icon-btn" aria-label="Close panel"><svg width="16" height="16"><path d="M0 0h16v16H0z"/></svg></button>
          <svg id="bare-svg" style="display:inline" width="24" height="24"><rect width="24" height="24"/></svg>
          <div id="card" class="flexcard"><span>中</span><span>点网页的一块</span><span class="hidden">secret</span></div>
          <input id="secret-input" value="super-secret-typed" />
          <div id="editable" contenteditable="true">typed by person</div>
          <a id="doc-link" href="next.html">Next page</a>
        </section>
      </body></html>`,
    )

    try {
      await page.takeMessages()

      const [wx, wy] = await page.centerOf("#inline-word")

      await page.evalJs(`vibest.keep(1, [${wx}, ${wy}])`)

      const [keptPara] = (await page.takeMessages()).filter((m) => m.t === "kept")

      assert.equal(keptPara.about.path, "#para")
      assert.equal(keptPara.about.kind, "Text")
      assert.equal(keptPara.about.name, "Text “Click here to read the full…”")
      assert.equal(keptPara.canWiden, true)

      const [tx, ty] = await page.centerOf("#title")

      await page.evalJs(`vibest.over(${tx}, ${ty})`)

      const [overTitle] = (await page.takeMessages()).filter((m) => m.t === "over")

      assert.equal(overTitle.name, "Heading “The open source alternative…”")

      const [bx, by] = await page.centerOf("#icon-btn svg")

      await page.evalJs(`vibest.over(${bx}, ${by})`)

      const [overBtn] = (await page.takeMessages()).filter((m) => m.t === "over")

      assert.equal(overBtn.name, "Button “Close panel”")

      const [sx, sy] = await page.centerOf("#bare-svg rect")

      await page.evalJs(`vibest.over(${sx}, ${sy})`)

      const [overSvg] = (await page.takeMessages()).filter((m) => m.t === "over")

      assert.equal(overSvg.name, "Icon")

      const [cx, cy] = await page.centerOf("#card")

      await page.evalJs(`vibest.keep(2, [${cx}, ${cy}])`)

      const [keptCard] = (await page.takeMessages()).filter((m) => m.t === "kept")

      assert.equal(keptCard.about.text, "中 点网页的一块")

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

      await page.evalJs("vibest.keep(5, [760, 560])")

      const [missed] = (await page.takeMessages()).filter((m) => m.t === "missed")

      assert.equal(missed.number, 5)

      await page.evalJs("vibest.widen(1)")

      const [widened] = (await page.takeMessages()).filter((m) => m.t === "changed")

      assert.equal(widened.about.path, "#hero")
      assert.equal(widened.canNarrow, true)

      await page.evalJs("vibest.narrow(1)")

      const [narrowed] = (await page.takeMessages()).filter((m) => m.t === "changed")

      assert.equal(narrowed.about.path, "#para")
      assert.equal(narrowed.canNarrow, false)

      const untrustedPrevented = await page.evalJs(`(() => {
        const link = document.getElementById('doc-link');
        let preventedByPageJs = null;
        link.addEventListener('click', (event) => {
          preventedByPageJs = event.defaultPrevented;
          event.preventDefault();
        }, { once: true });
        link.click();
        return preventedByPageJs;
      })()`)

      assert.equal(untrustedPrevented, false)

      const links = (await page.takeMessages()).filter((m) => m.t === "link")

      assert.equal(links.length, 0)
    } finally {
      await page.close()
    }
  }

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
        <article id="tall">This tall full-width block spans the viewport from left to right with enough words across the entire width so neither side has room beside it for the floating comment field.</article>
        <p id="near-bottom">Behind the bar initially</p>
      </body></html>`,
      800,
      600,
    )

    try {
      await page.takeMessages()

      await page.evalJs("vibest.keep(1, [40, 40])")

      const [rightPlace] = (await page.takeMessages()).filter((m) => m.t === "kept")

      assert.equal(rightPlace.place.side, "right")

      await page.evalJs("vibest.keep(2, [560, 155])")

      const [leftPlace] = (await page.takeMessages()).filter((m) => m.t === "kept")

      assert.equal(leftPlace.place.side, "left")

      await page.evalJs("vibest.keep(3, [50, 250])")

      const [belowPlace] = (await page.takeMessages()).filter((m) => m.t === "kept")

      assert.equal(belowPlace.place.side, "below")

      await page.evalJs("vibest.keep(4, [80, 360])")

      const [tallPlace] = (await page.takeMessages()).filter((m) => m.t === "kept")

      assert.equal(tallPlace.place.side, "at")

      await page.evalJs("vibest.keep(5, [60, 565])")

      const [scrolled] = (await page.takeMessages()).filter((m) => m.t === "kept")

      assert.ok(scrolled.rect[1] + scrolled.rect[3] <= 532, `expected scrolled up above bar, got rect=${scrolled.rect}`)

      await page.evalJs("window.scrollTo(0, 0)")
      await page.takeMessages()
      await page.evalJs("vibest.over(40, 40)")

      const [beforeWheel] = (await page.takeMessages()).filter((m) => m.t === "over")

      assert.equal(beforeWheel.name, "Text “Short lead.”")

      await page.evalJs("vibest.wheel(40, 40, 0, 120)")

      const firstWheelOvers = (await page.takeMessages()).filter((m) => m.t === "over")

      assert.equal(firstWheelOvers.length, 1)
      assert.equal(firstWheelOvers[0].rect, null)
      assert.equal(firstWheelOvers[0].name, "")
      assert.ok((await page.evalJs("window.scrollY")) >= 100)

      await page.evalJs("vibest.wheel(40, 40, 0, 80)")

      const secondWheelOvers = (await page.takeMessages()).filter((m) => m.t === "over")

      assert.equal(secondWheelOvers.length, 0)

      await page.evalJs("vibest.over(50, 50)")

      const [afterMove] = (await page.takeMessages()).filter((m) => m.t === "over")

      assert.ok(afterMove && afterMove.rect !== null)
    } finally {
      await page.close()
    }
  }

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

  {
    const page = await openFixture(
      browser,
      `<!doctype html>
      <html><head><style>
        body { margin: 12px; font: 14px/20px sans-serif; }
        plan-badge, slot-badge { display: block; margin-bottom: 8px; }
        iframe { width: 240px; height: 40px; border: 1px solid #ccc; display: inline-block; margin: 0 8px 8px 0; }
        #empty-box, #chart, #clip, #photo { display: inline-block; width: 60px; height: 30px; margin: 0 8px 8px 0; background: #eee; }
      </style></head><body>
        <plan-badge id="shadow-pill"></plan-badge>
        <slot-badge id="slotted-pill">Slotted billing note</slot-badge>
        <div>
          <iframe id="titled-frame" title="Monthly seat estimate" srcdoc="<p>Estimate</p>"></iframe>
          <iframe id="untitled-frame" srcdoc="<p>Bare</p>"></iframe>
        </div>
        <div id="empty-box"></div>
        <canvas id="chart" width="60" height="30"></canvas>
        <video id="clip" width="60" height="30"></video>
        <img id="photo" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="60" height="30" />
        <script>
          class PlanBadge extends HTMLElement {
            constructor() {
              super()
              const root = this.attachShadow({ mode: "open" })
              root.innerHTML = "<style>.pill{padding:6px 10px}</style><div class=\\"pill\\"><strong>Annual billing</strong> saves 20% on every paid plan.</div>"
            }
          }
          class SlotBadge extends HTMLElement {
            constructor() {
              super()
              const root = this.attachShadow({ mode: "open" })
              root.innerHTML = "<span>Prefix: <slot></slot></span>"
            }
          }
          customElements.define("plan-badge", PlanBadge)
          customElements.define("slot-badge", SlotBadge)
        </script>
      </body></html>`,
    )

    try {
      await page.takeMessages()

      const [px, py] = await page.centerOf("#shadow-pill")

      await page.evalJs(`vibest.keep(1, [${px}, ${py}])`)

      const [keptShadow] = (await page.takeMessages()).filter((m) => m.t === "kept")

      assert.equal(keptShadow.about.text, "Annual billing saves 20% on every paid plan.")
      assert.equal(keptShadow.about.name, "Area “Annual billing saves 20% on…”")

      const [slx, sly] = await page.centerOf("#slotted-pill")

      await page.evalJs(`vibest.over(${slx}, ${sly})`)

      const [overSlotted] = (await page.takeMessages()).filter((m) => m.t === "over")

      assert.equal(overSlotted.name, "Text “Prefix: Slotted billing note”")

      const [tfx, tfy] = await page.centerOf("#titled-frame")

      await page.evalJs(`vibest.over(${tfx}, ${tfy})`)

      const [overTitled] = (await page.takeMessages()).filter((m) => m.t === "over")

      assert.equal(overTitled.name, "Embedded page “Monthly seat estimate”")

      const [ufx, ufy] = await page.centerOf("#untitled-frame")

      await page.evalJs(`vibest.over(${ufx}, ${ufy})`)

      const [overUntitled] = (await page.takeMessages()).filter((m) => m.t === "over")

      assert.equal(overUntitled.name, "Embedded page")

      const [ebx, eby] = await page.centerOf("#empty-box")

      await page.evalJs(`vibest.over(${ebx}, ${eby})`)

      const [overEmpty] = (await page.takeMessages()).filter((m) => m.t === "over")

      assert.equal(overEmpty.name, "Area")

      for (const selector of ["#chart", "#clip", "#photo"]) {
        const [mx, my] = await page.centerOf(selector)

        await page.evalJs(`vibest.over(${mx}, ${my})`)

        const [overMedia] = (await page.takeMessages()).filter((m) => m.t === "over")

        assert.equal(overMedia.name, "Picture", `expected Picture for ${selector}`)
      }
    } finally {
      await page.close()
    }
  }

  {
    const page = await openFixture(
      browser,
      `<!doctype html>
      <html><head><style>
        html, body { margin: 0; height: 600px; overflow: hidden; font: 14px/20px sans-serif; }
        #pane { height: 600px; width: 800px; overflow-y: auto; overflow-x: auto; }
        .spacer { height: 1200px; width: 1600px; }
        #deep-item { margin-left: 900px; width: 220px; padding: 12px; background: #eee; }
      </style></head><body>
        <main id="pane">
          <div class="spacer"></div>
          <article id="deep-item">Far down inside its own scroll container</article>
          <div class="spacer"></div>
        </main>
      </body></html>`,
      800,
      600,
    )

    try {
      await page.takeMessages()
      await page.evalJs(`vibest.find([{ number: 1, path: "#deep-item" }])`)
      await page.takeMessages()

      assert.equal(await page.evalJs("document.getElementById('pane').scrollTop"), 0)
      assert.equal(await page.evalJs("document.getElementById('pane').scrollLeft"), 0)

      await page.evalJs("vibest.reveal(1)")

      const paneScroll = await page.evalJs(`(() => {
        const pane = document.getElementById('pane');
        const pr = pane.getBoundingClientRect();
        const r = document.getElementById('deep-item').getBoundingClientRect();
        return {
          top: pane.scrollTop,
          left: pane.scrollLeft,
          r: { top: r.top, bottom: r.bottom, left: r.left, right: r.right },
          pr: { top: pr.top, bottom: pr.bottom, left: pr.left, right: pr.right },
        };
      })()`)

      assert.ok(paneScroll.top > 800, `expected inner pane to scroll down, got scrollTop=${paneScroll.top}`)
      assert.ok(paneScroll.left > 400, `expected inner pane to scroll right, got scrollLeft=${paneScroll.left}`)
      assert.ok(
        paneScroll.r.top >= paneScroll.pr.top && paneScroll.r.bottom <= paneScroll.pr.bottom,
        `expected revealed mark vertically inside pane, got ${JSON.stringify(paneScroll)}`,
      )
      assert.ok(
        paneScroll.r.left >= paneScroll.pr.left && paneScroll.r.right <= paneScroll.pr.right,
        `expected revealed mark horizontally inside pane, got ${JSON.stringify(paneScroll)}`,
      )
    } finally {
      await page.close()
    }
  }

  console.log("page.js tests passed (5 suites)")
} finally {
  await browser.close()
}
