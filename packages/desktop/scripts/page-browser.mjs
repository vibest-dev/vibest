import childProcess from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import url from "node:url"

const HERE = path.dirname(url.fileURLToPath(import.meta.url))

const PAGE_JS = ["page-links.js", "page.js"]
  .map((name) => fs.readFileSync(path.resolve(HERE, `../features/files/src/web/${name}`), "utf8"))
  .join("\n")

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

export async function startBrowser() {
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
    const timer = setTimeout(() => rejectUrl(new Error(`Browser startup timed out:\n${stderr}`)), 60_000)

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
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }

  return { send, close }
}

export async function openFixture(browser, html, width = 800, height = 600, address = null) {
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" })
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true })

  await browser.send("Page.enable", {}, sessionId)
  await browser.send(
    "Emulation.setDeviceMetricsOverride",
    { width, height, deviceScaleFactor: 1, mobile: false },
    sessionId,
  )

  if (address) {
    await browser.send("Page.navigate", { url: address }, sessionId)
  } else {
    const { frameTree } = await browser.send("Page.getFrameTree", {}, sessionId)

    await browser.send("Page.setDocumentContent", { frameId: frameTree.frame.id, html }, sessionId)
  }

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

  if (address) {
    await evalJs(
      "new Promise((done) => document.readyState === 'complete' ? done() : addEventListener('load', () => done()))",
    )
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

  const press = async (selector, modifiers = 0) => {
    const [x, y] = await centerOf(selector)

    for (const type of ["mousePressed", "mouseReleased"]) {
      await browser.send(
        "Input.dispatchMouseEvent",
        { type, x, y, button: "left", clickCount: 1, modifiers },
        sessionId,
      )
    }
  }

  return { evalJs, takeMessages, centerOf, press, close }
}
