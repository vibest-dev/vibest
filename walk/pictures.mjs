// The screens of the terminals as pictures.
import fs from "node:fs"
import path from "node:path"
import Convert from "ansi-to-html"
import { chromium } from "playwright-core"

const dir = process.argv[2]
const convert = new Convert({ fg: "#ddd", bg: "#111", escapeXML: true })
const browser = await chromium.launch({ channel: "chrome" })
const page = await browser.newPage({ viewport: { width: 1100, height: 760 } })
for (const name of fs.readdirSync(dir).filter((n) => n.endsWith(".ansi"))) {
  const html = convert.toHtml(fs.readFileSync(path.join(dir, name), "utf8"))
  await page.setContent("<style>body{margin:14px;background:#111;color:#ddd}pre{font:14px/1.3 'DejaVu Sans Mono',Menlo,monospace}</style><pre>" + html + "</pre>")
  await page.screenshot({ path: path.join(dir, name.replace(".ansi", ".png")), fullPage: true })
  fs.rmSync(path.join(dir, name))
}
await browser.close()
