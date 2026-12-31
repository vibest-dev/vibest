import fs from "node:fs/promises"
import path from "node:path"

import { Slot } from "../src/slot.ts"

const longHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Release 2.4 Design Review</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #eef2f7;
      --ink: #0f172a;
      --muted: #475569;
      --panel: #ffffff;
      --border: #cbd5e1;
      --blue: #dbeafe;
      --blue-border: #93c5fd;
      --green: #dcfce7;
      --green-border: #86efac;
      --amber: #fef3c7;
      --amber-border: #fcd34d;
      --rose: #fce7f3;
      --rose-border: #f9a8d4;
      --violet: #ede9fe;
      --violet-border: #c4b5fd;
      --band: linear-gradient(135deg, #bfdbfe 0%, #fde68a 52%, #fbcfe8 100%);
      --foot: #0f766e;
      --foot-ink: #f8fafc;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #11141c;
        --ink: #f1f5f9;
        --muted: #94a3b8;
        --panel: #1a2030;
        --border: #334155;
        --blue: #172554;
        --blue-border: #3b82f6;
        --green: #052e16;
        --green-border: #22c55e;
        --amber: #451a03;
        --amber-border: #f59e0b;
        --rose: #500724;
        --rose-border: #ec4899;
        --violet: #2e1065;
        --violet-border: #8b5cf6;
        --band: linear-gradient(135deg, #1e3a8a 0%, #581c87 52%, #7c2d12 100%);
        --foot: #115e59;
        --foot-ink: #f0fdfa;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 32px 40px 24px;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
      background: var(--bg);
      color: var(--ink);
      line-height: 1.55;
    }
    .wrap { max-width: 920px; margin: 0 auto; }
    .eyebrow {
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--muted);
      margin-bottom: 8px;
    }
    h1 { font-size: 32px; line-height: 1.2; margin: 0 0 12px; }
    h2 { font-size: 23px; line-height: 1.3; margin: 36px 0 12px; }
    h3 { font-size: 17px; line-height: 1.35; margin: 0 0 6px; }
    p { font-size: 15px; margin: 0 0 14px; color: var(--muted); }
    .grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 18px;
      margin: 20px 0 24px;
    }
    .card {
      border-radius: 14px;
      padding: 20px 22px;
      border: 1.5px solid var(--border);
      background: var(--panel);
    }
    .card p { color: var(--ink); opacity: 0.85; margin-bottom: 0; }
    .blue { background: var(--blue); border-color: var(--blue-border); }
    .green { background: var(--green); border-color: var(--green-border); }
    .amber { background: var(--amber); border-color: var(--amber-border); }
    .rose { background: var(--rose); border-color: var(--rose-border); }
    .violet { background: var(--violet); border-color: var(--violet-border); }
    .band {
      border-radius: 18px;
      padding: 28px 30px;
      margin: 22px 0 28px;
      min-height: 290px;
      background: var(--band);
      border: 1.5px solid var(--border);
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .band p { color: var(--ink); max-width: 680px; }
    .row3 {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 16px;
      margin: 20px 0 26px;
    }
    .tall { min-height: 210px; }
    .foot {
      margin-top: 28px;
      border-radius: 14px;
      padding: 22px 26px;
      background: var(--foot);
      color: var(--foot-ink);
      font-size: 16px;
      font-weight: 700;
    }
    .foot small { display: block; margin-top: 6px; font-weight: 400; opacity: 0.9; font-size: 14px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="eyebrow">Section 1 · Top of document</div>
    <h1>Release 2.4 Design Review</h1>
    <p>This four-screen draft verifies that live web pages extend cleanly down to the bottom edge of the stage while the thumbnail strip and question card float overhead with visible elevation shadows.</p>

    <div class="grid">
      <div class="card blue">
        <h3>Full-bleed viewport</h3>
        <p>The web view occupies the complete stage height so coloured sections continue directly behind the floating controls without a blank strip.</p>
      </div>
      <div class="card green">
        <h3>Clear bottom scroll</h3>
        <p>Document padding scales with the floating inset so the very last footer block scrolls cleanly above the switcher and card.</p>
      </div>
    </div>

    <div class="band">
      <div>
        <h3>Continuous Hero Band Across Fold</h3>
        <p>This bright colour block intentionally crosses the bottom of the first viewport so the floating thumbnail switcher and folded question card sit right on top of coloured content.</p>
      </div>
      <p><strong>Visual check:</strong> look directly beneath the switcher pills and question card for crisp drop shadows over this gradient band.</p>
    </div>

    <div class="grid">
      <div class="card amber tall">
        <h3>Typography rhythm</h3>
        <p>Headings, body paragraphs, and callouts keep steady vertical rhythm across screens so scrolling feels natural and predictable.</p>
      </div>
      <div class="card rose tall">
        <h3>Theme parity</h3>
        <p>Both light and dark themes adjust surface contrast while keeping elevated floating cards clearly separated from the underlying page.</p>
      </div>
    </div>

    <h2 id="midpoint">Section 2: Midpoint Architecture</h2>
    <p>You have reached the middle of the four-screen review document. Coloured metric tiles and narrative blocks below continue down behind the floating controls as you scroll through the specification.</p>

    <div class="row3">
      <div class="card blue tall">
        <h3>Zero DOM observers</h3>
        <p>Inset padding updates once on load and once on inset change without per-frame style polling.</p>
      </div>
      <div class="card violet tall">
        <h3>Preserved scroll</h3>
        <p>Unfolding the floating card to reread the question and folding it back leaves the document scroll offset untouched.</p>
      </div>
      <div class="card green tall">
        <h3>Clamped overlays</h3>
        <p>Floating comment tools, fields, and badge tips stay clear above the card and switcher.</p>
      </div>
    </div>

    <div class="band">
      <div>
        <h3>Mid-Page Callout Block</h3>
        <p>Even in the middle of the document, colourful geometry spans edge-to-edge under the floating card and thumbnail row so nothing feels boxed off or truncated.</p>
      </div>
      <p><strong>Scroll checkpoint:</strong> Section 2 midpoint content stays centered and readable.</p>
    </div>

    <h2>Section 3: Rollout Milestones</h2>
    <p>Each milestone block verifies consistent layout spacing across desktop previews, standalone Attention viewers, and comment annotations before final approval.</p>

    <div class="grid">
      <div class="card amber tall">
        <h3>Milestone A: Desktop macOS</h3>
        <p>Live WKWebView hosts local project HTML folders and remote URLs with unified inset rules.</p>
      </div>
      <div class="card blue tall">
        <h3>Milestone B: Comment Flow</h3>
        <p>Turning on Comment lifts the floating toolbar clear above the thumbnail strip while keeping mark badges anchored to their elements.</p>
      </div>
      <div class="card rose tall">
        <h3>Milestone C: Card Unfold</h3>
        <p>Unfolding the question card finishes marking cleanly, preserves any typed comment text, and renders an unclipped shadow around the card.</p>
      </div>
      <div class="card violet tall">
        <h3>Milestone D: Reload Stability</h3>
        <p>Reloading an open page re-applies the active bottom inset automatically without shrinking the viewport frame.</p>
      </div>
    </div>

    <h2>Section 4: Final Sign-Off</h2>
    <p>This concluding section sits near the foot of the document. Scrolling all the way down must bring the teal sign-off bar below completely clear above the thumbnail strip and folded question card.</p>

    <div class="grid">
      <div class="card green">
        <h3>Checklist item one</h3>
        <p>Page surface continues down behind the floating controls all the way to the window bottom.</p>
      </div>
      <div class="card amber">
        <h3>Checklist item two</h3>
        <p>Refolding the question card leaves this concluding block standing in the exact same spot.</p>
      </div>
    </div>

    <div class="foot" id="final-line">
      FINAL LINE: End of Release 2.4 Design Review — ready for sign-off.
      <small>If this entire teal footer stands clear above the floating strip and card, the bottom scroll inset works.</small>
    </div>
  </div>
</body>
</html>
`

const shortHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Short Release Summary</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #eef2f7;
      --ink: #0f172a;
      --muted: #475569;
      --blue: #dbeafe;
      --blue-border: #93c5fd;
      --green: #dcfce7;
      --green-border: #86efac;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #11141c;
        --ink: #f1f5f9;
        --muted: #94a3b8;
        --blue: #172554;
        --blue-border: #3b82f6;
        --green: #052e16;
        --green-border: #22c55e;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 36px 40px 24px;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
      background: var(--bg);
      color: var(--ink);
      line-height: 1.55;
    }
    .wrap { max-width: 920px; margin: 0 auto; }
    h1 { font-size: 30px; margin: 0 0 10px; }
    p { font-size: 15px; margin: 0 0 22px; color: var(--muted); }
    .grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 20px;
    }
    .card {
      border-radius: 14px;
      padding: 22px 24px;
      border: 1.5px solid transparent;
    }
    .card h2 { font-size: 19px; margin: 0 0 8px; }
    .card p { color: var(--ink); opacity: 0.88; margin: 0; }
    .blue { background: var(--blue); border-color: var(--blue-border); }
    .green { background: var(--green); border-color: var(--green-border); }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>Short Release Summary</h1>
    <p>This compact page fits inside the window without scrolling, while its tinted background fills the entire stage behind the floating thumbnail strip and question card.</p>
    <div class="grid">
      <section class="card blue" id="ship-checklist">
        <h2>Ship Checklist</h2>
        <p>Confirm the floating card shadow, clear comment toolbar placement, and clean single-screen fit.</p>
      </section>
      <section class="card green" id="owner-note">
        <h2>Owner Sign-Off</h2>
        <p>All visual checks pass on the real macOS web view in both light and dark looks.</p>
      </section>
    </div>
  </div>
</body>
</html>
`

const slot = new Slot(process.argv[2] ?? "walk", path.join(await fs.realpath("/tmp"), "dg"))

await slot.make()

const bin = path.join(slot.work, "bin")

await fs.mkdir(bin)

await fs.symlink(await fs.realpath(Bun.which("hc")!), path.join(bin, "hc"))

process.env.PATH = `${bin}:${process.env.PATH}`

for (const name of [".zshenv", ".zprofile", ".zshrc", ".bash_env"]) {
  await fs.writeFile(path.join(slot.home, name), `export PATH="${slot.env().PATH}"\n`)
}

const demo = await slot.fixtureRepository("demo", "# Demo\n\nFloating card over live HTML pages.\n")

await fs.mkdir(path.join(demo, "pages"), { recursive: true })

await fs.writeFile(path.join(demo, "pages/long.html"), longHtml)

await fs.writeFile(path.join(demo, "pages/short.html"), shortHtml)

await slot.start()

await slot.vibest(demo, ["project", "add"])

const uiFile = path.join(slot.work, "attention.a2ui")

await fs.writeFile(
  uiFile,
  `<a2ui>
surface("main")
root = Column([
  Text("Please review [Long draft](pages/long.html) and [Short summary](pages/short.html) before release.\\n\\nConfirm the page runs down to the foot with no empty strip, the last line clears the floating card, and the shadows show in both looks."),
  Row([
    Button(Text("Approve"), "primary", action=Event("reply", userMessage="Approved.")),
    Button(Text("Request changes"), action=Event("reply", userMessage="Request changes."))
  ])
])
</a2ui>
`,
)

await slot.vibest(demo, ["attention", "open", "Review the two draft pages before release", "--ui", uiFile])

await fs.writeFile(
  path.join(slot.work, "env.sh"),
  Object.entries(slot.env())
    .map(([k, v]) => `export ${k}='${v}'`)
    .join("\n") + "\n",
)

console.log("ready", slot.work)

process.on("SIGTERM", async () => {
  await slot.stop().catch((error) => console.error(String(error)))
  process.exit(0)
})

setInterval(() => {}, 1e9)
