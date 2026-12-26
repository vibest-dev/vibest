// The screens of the terminals as pictures.
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { chromium } from "playwright-core"

const dir = process.argv[2]
const browser = await chromium.launch({ channel: "chrome" })
const page = await browser.newPage({ viewport: { width: 1100, height: 760 } })
for (const name of fs.readdirSync(dir).filter((n) => n.endsWith(".ansi"))) {
  const html = execFileSync("aha", ["--black", "-f", path.join(dir, name)], { encoding: "utf8", maxBuffer: 1 << 26 })
  await page.setContent(html.replace("</head>", "<style>body{margin:14px;background:#111}pre{font:14px/1.3 'DejaVu Sans Mono',Menlo,monospace}</style></head>"))
  await page.screenshot({ path: path.join(dir, name.replace(".ansi", ".png")), fullPage: true })
  fs.rmSync(path.join(dir, name))
}
await browser.close()
