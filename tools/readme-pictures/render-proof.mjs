import fs from "node:fs"
import http from "node:http"
import { createRequire } from "node:module"
import path from "node:path"

const require = createRequire("/tmp/pw/package.json")
const { chromium } = require("playwright")

const outDir = path.resolve(process.argv[2] ?? "out")
const svgDir = path.join(outDir, "svgs")
const shotDir = path.join(outDir, "shots")
fs.mkdirSync(shotDir, { recursive: true })

const files = [
  "talk-light.svg",
  "talk-dark.svg",
  "handoff-light.svg",
  "handoff-dark.svg",
  "notes-light.svg",
  "notes-dark.svg",
  "talk-zh-light.svg",
  "talk-zh-dark.svg",
  "handoff-zh-light.svg",
  "handoff-zh-dark.svg",
  "notes-zh-light.svg",
  "notes-zh-dark.svg",
]

const sizes = {}
for (const name of files) {
  const full = path.join(svgDir, name)
  if (!fs.existsSync(full)) throw new Error(`Missing SVG: ${name}`)
  const bytes = fs.statSync(full).size
  if (bytes >= 500 * 1024) throw new Error(`${name} exceeds 500 kB: ${bytes}`)
  sizes[name] = { bytes, kb: Number((bytes / 1024).toFixed(1)) }
}
fs.writeFileSync(path.join(outDir, "sizes.json"), `${JSON.stringify(sizes, null, 2)}\n`)

const repoImages = path.resolve("docs/images")

const readSvg = (name) => fs.readFileSync(path.join(svgDir, name), "utf8")

const makeReadmeHtml = (theme) => {
  const dark = theme === "dark"
  const bg = dark ? "#0d1117" : "#ffffff"
  const fg = dark ? "#e6edf3" : "#1f2328"
  const muted = dark ? "#9198a1" : "#59636e"
  const border = dark ? "#30363d" : "#d0d7de"
  const vSrc = `/repo/v-${theme}.svg`
  const enRows = [
    ["talk", "They write to each other.", "A message to a busy agent waits until its current turn ends."],
    ["handoff", "One hits its limit. Another takes over.", "The task keeps its messages and its working folder."],
    ["notes", "The next agent already knows.", "The project keeps your rules, notes and issues."],
  ]
  const zhRows = [
    ["talk-zh", "它们互相发消息。", "如果 Agent 正在忙，发给它的消息会等当前这一轮结束后再送达。"],
    ["handoff-zh", "一个用完额度，另一个接着做。", "消息都在，工作目录也不变。"],
    ["notes-zh", "下一个 Agent 照样知道。", "你的规则、笔记和 issue 都留在项目里。"],
  ]
  const renderCol = (title, rows) => `
    <div class="col">
      <h2>${title}</h2>
      <div class="hero">
        <img src="${vSrc}" width="220" alt="V" />
      </div>
      ${rows
        .map(
          ([base, bold, rest]) => `
        <div class="row">
          <img src="/svgs/${base}-${theme}.svg" width="380" alt="${base}" />
          <p><strong>${bold}</strong> ${rest}</p>
        </div>`,
        )
        .join("")}
    </div>`
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px; background: ${bg}; color: ${fg}; font: 16px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans CJK SC", sans-serif; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 36px; max-width: 1520px; margin: 0 auto; }
  .col { border: 1px solid ${border}; border-radius: 10px; padding: 24px; }
  h2 { margin: 0 0 16px; font-size: 20px; border-bottom: 1px solid ${border}; padding-bottom: 10px; }
  .hero { margin-bottom: 24px; }
  .row { display: flex; gap: 20px; align-items: flex-start; margin-bottom: 18px; }
  .row img { flex: none; display: block; height: auto; }
  .row p { margin: 0; color: ${fg}; }
  .note { color: ${muted}; font-size: 13px; margin-top: 8px; }
</style>
</head>
<body>
  <div class="grid">
    ${renderCol(`README.md (${theme})`, enRows)}
    ${renderCol(`README.zh-CN.md (${theme})`, zhRows)}
  </div>
</body>
</html>`
}

const makeGalleryHtml = (theme, lang) => {
  const dark = theme === "dark"
  const bg = dark ? "#0d1117" : "#ffffff"
  const fg = dark ? "#e6edf3" : "#1f2328"
  const border = dark ? "#30363d" : "#d0d7de"
  const suffix = lang === "zh" ? "-zh" : ""
  const items = ["talk", "handoff", "notes"].map((base) => {
    const file = `${base}${suffix}-${theme}.svg`
    return `
      <div class="card">
        <div class="cap">${file} (${sizes[file].kb} kB)</div>
        <img src="/svgs/${file}" width="800" height="432" alt="${file}" />
      </div>`
  })
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 28px; background: ${bg}; color: ${fg}; font: 14px/1.4 monospace; }
  .stack { display: flex; flex-direction: column; gap: 24px; width: max-content; }
  .card { border: 1px solid ${border}; border-radius: 10px; padding: 16px; }
  .cap { margin-bottom: 10px; opacity: 0.8; }
  img { display: block; }
</style>
</head>
<body><div class="stack">${items.join("")}</div></body>
</html>`
}

const makeMomentsHtml = (theme) => {
  const dark = theme === "dark"
  const bg = dark ? "#0d1117" : "#ffffff"
  const fg = dark ? "#e6edf3" : "#1f2328"
  const border = dark ? "#30363d" : "#d0d7de"
  const specs = [
    ["talk", 5.6, 9, [2.8, 5.0, 5.6]],
    ["talk-zh", 5.6, 9, [2.8, 5.6]],
    ["handoff", 8.6, 12, [1.5, 4.0, 5.85, 8.6]],
    ["handoff-zh", 8.6, 12, [1.5, 4.0, 8.6]],
    ["notes", 6.0, 10, [0.9, 2.4, 3.6, 6.0]],
    ["notes-zh", 6.0, 10, [0.9, 2.4, 6.0]],
  ]
  const rows = specs
    .map(([base, start, len, storyTimes]) => {
      const svg = readSvg(`${base}-${theme}.svg`)
      const doc = `<!doctype html><html><body style="margin:0;background:${bg};overflow:hidden">${svg.replace("<svg ", '<svg style="display:block;width:100%;height:auto" ')}</body></html>`
      const escaped = doc.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
      const cells = storyTimes
        .map((st) => {
          const offset = (st - start + len) % len
          return `<div class="cell"><div class="cap">${base} @ t=${st}s</div><iframe class="frame" data-ms="${Math.round(offset * 1000)}" width="340" height="184" srcdoc="${escaped}"></iframe></div>`
        })
        .join("")
      return `<div class="row">${cells}</div>`
    })
    .join("")
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 24px; background: ${bg}; color: ${fg}; font: 13px/1.4 monospace; }
  .row { display: flex; gap: 16px; margin-bottom: 20px; }
  .cell { border: 1px solid ${border}; border-radius: 8px; padding: 10px; }
  .cap { margin-bottom: 6px; opacity: 0.8; }
  iframe.frame { display: block; border: 0; }
</style>
</head>
<body>${rows}</body>
</html>`
}

const server = http.createServer((req, res) => {
  const url = req.url ?? "/"
  if (url.startsWith("/svgs/")) {
    const file = path.join(svgDir, path.basename(url))
    res.writeHead(200, { "content-type": "image/svg+xml" })
    res.end(fs.readFileSync(file))
    return
  }
  if (url.startsWith("/repo/")) {
    const file = path.join(repoImages, path.basename(url))
    res.writeHead(200, { "content-type": "image/svg+xml" })
    res.end(fs.readFileSync(file))
    return
  }
  res.writeHead(404)
  res.end("not found")
})

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
const port = server.address().port
const origin = `http://127.0.0.1:${port}`

const browser = await chromium.launch({ channel: "chrome" })
try {
  for (const theme of ["light", "dark"]) {
    const ctx = await browser.newContext({
      viewport: { width: 1580, height: 1100 },
      deviceScaleFactor: 2,
      reducedMotion: "reduce",
    })
    const page = await ctx.newPage()
    const html = makeReadmeHtml(theme)
      .replaceAll('src="/svgs/', `src="${origin}/svgs/`)
      .replaceAll('src="/repo/', `src="${origin}/repo/`)
    await page.setContent(html, { waitUntil: "networkidle" })
    await page.screenshot({ path: path.join(shotDir, `readme-${theme}.png`), fullPage: true })
    await ctx.close()

    for (const lang of ["en", "zh"]) {
      const gCtx = await browser.newContext({
        viewport: { width: 920, height: 1600 },
        deviceScaleFactor: 2,
        reducedMotion: "reduce",
      })
      const gPage = await gCtx.newPage()
      const gHtml = makeGalleryHtml(theme, lang).replaceAll('src="/svgs/', `src="${origin}/svgs/`)
      await gPage.setContent(gHtml, { waitUntil: "networkidle" })
      await gPage.screenshot({ path: path.join(shotDir, `gallery-${lang}-${theme}.png`), fullPage: true })
      await gCtx.close()
    }

    const mCtx = await browser.newContext({
      viewport: { width: 1560, height: 1600 },
      deviceScaleFactor: 2,
      reducedMotion: "no-preference",
    })
    const mPage = await mCtx.newPage()
    await mPage.setContent(makeMomentsHtml(theme), { waitUntil: "load" })
    await mPage.evaluate(() => {
      for (const frame of document.querySelectorAll("iframe.frame")) {
        const ms = Number(frame.getAttribute("data-ms") ?? "0")
        const doc = frame.contentDocument
        if (!doc) continue
        for (const anim of doc.getAnimations()) {
          anim.pause()
          anim.currentTime = ms
        }
      }
    })
    await mPage.waitForTimeout(80)
    await mPage.screenshot({ path: path.join(shotDir, `moments-${theme}.png`), fullPage: true })
    await mCtx.close()
  }
} finally {
  await browser.close()
  server.close()
}

console.log(JSON.stringify(sizes, null, 2))
