#!/usr/bin/env node
import assert from "node:assert/strict"
import http from "node:http"

import { openFixture, startBrowser } from "./page-browser.mjs"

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

      const namingCases = [
        ["#slotted-pill", "Text “Prefix: Slotted billing note”"],
        ["#titled-frame", "Embedded page “Monthly seat estimate”"],
        ["#untitled-frame", "Embedded page"],
        ["#empty-box", "Area"],
        ["#chart", "Picture"],
        ["#clip", "Picture"],
        ["#photo", "Picture"],
      ]

      for (const [selector, expected] of namingCases) {
        const [mx, my] = await page.centerOf(selector)

        await page.evalJs(`vibest.over(${mx}, ${my})`)

        const [overTarget] = (await page.takeMessages()).filter((m) => m.t === "over")

        assert.equal(overTarget.name, expected, `expected ${expected} for ${selector}`)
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
        body { margin: 0; font: 14px/20px sans-serif; height: 1200px; }
        #plans { position: relative; margin: 16px; padding: 16px; width: 700px; display: flex; gap: 20px; }
        article { flex: 1; padding: 16px; border: 1px solid #ddd; }
        h2 { margin: 0 0 8px; }
        p { margin: 0 0 12px; }
        button { padding: 8px 14px; }
        #bottom-note { position: absolute; left: 20px; top: 550px; width: 420px; height: 36px; margin: 0; }
      </style></head><body>
        <section id="plans">
          <article id="starter-card">
            <h2 id="starter-title">Starter</h2>
            <p id="starter-desc">Free for <span id="starter-span">personal</span> use.</p>
            <button id="starter-cta">Start free</button>
          </article>
          <article id="pro-card">
            <h2 id="pro-title">Pro</h2>
            <p id="pro-desc">Team collaboration tools.</p>
            <button id="pro-cta">Upgrade now</button>
          </article>
        </section>
        <p id="bottom-note">Drawn behind bottom bar</p>
      </body></html>`,
      800,
      600,
    )

    try {
      await page.takeMessages()

      const rectOf = (selector) =>
        page.evalJs(`(() => {
          const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
          return [r.x, r.y, r.width, r.height];
        })()`)

      const keepDrawn = async (number, kind, rect, pt) => {
        await page.evalJs(
          `vibest.keepDrawn(${number}, ${JSON.stringify(kind)}, ${JSON.stringify(rect)}, ${JSON.stringify(pt)})`,
        )

        const [kept] = (await page.takeMessages()).filter((m) => m.t === "kept")

        return kept
      }

      const titleRect = await rectOf("#starter-title")
      const tightBox = [titleRect[0] + 2, titleRect[1] + 2, titleRect[2] - 4, titleRect[3] - 4]
      const keptTitle = await keepDrawn(1, "box", tightBox, [tightBox[0] + 20, tightBox[1] + tightBox[3]])

      assert.equal(keptTitle.about.path, "#starter-title")
      assert.equal(keptTitle.canWiden, false)
      assert.equal(keptTitle.canNarrow, false)

      const ctaRect = await rectOf("#pro-cta")
      const looseCta = [ctaRect[0] - 6, ctaRect[1] - 6, ctaRect[2] + 12, ctaRect[3] + 12]
      const keptCta = await keepDrawn(2, "box", looseCta, [looseCta[0] + 20, looseCta[1] + looseCta[3]])

      assert.equal(keptCta.about.path, "#pro-cta")

      const cardRect = await rectOf("#pro-card")
      const looseCard = [cardRect[0] - 6, cardRect[1] - 6, cardRect[2] + 12, cardRect[3] + 12]
      const keptCard = await keepDrawn(3, "box", looseCard, [looseCard[0] + 20, looseCard[1] + looseCard[3]])

      assert.equal(keptCard.about.path, "#pro-card")

      const starterRect = await rectOf("#starter-card")

      const bothBox = [
        starterRect[0] - 4,
        starterRect[1] - 4,
        cardRect[0] + cardRect[2] - starterRect[0] + 8,
        Math.max(starterRect[3], cardRect[3]) + 8,
      ]

      const keptPlans = await keepDrawn(4, "box", bothBox, [bothBox[0] + 20, bothBox[1] + bothBox[3]])

      assert.equal(keptPlans.about.path, "#plans")

      const midY = titleRect[1] + titleRect[3] / 2
      const crossBox = [titleRect[0] + 4, midY, titleRect[2] - 8, 0]
      const keptCross = await keepDrawn(5, "pen", crossBox, [crossBox[0] + crossBox[2], midY])

      assert.equal(keptCross.about.path, "#starter-title")

      const [spanX, spanY] = await page.centerOf("#starter-span")
      const keptArrowSpan = await keepDrawn(6, "arrow", [spanX, 10, 120, spanY - 10], [spanX, spanY])

      assert.equal(keptArrowSpan.about.path, "#starter-desc")

      const keptArrowBody = await keepDrawn(7, "arrow", [620, 400, 120, 40], [740, 440])

      assert.equal(keptArrowBody.about.path, "body")

      const bottomRect = await rectOf("#bottom-note")
      const keptBottom = await keepDrawn(8, "box", bottomRect, [bottomRect[0] + 20, bottomRect[1] + bottomRect[3]])

      assert.equal(keptBottom.about.path, "#bottom-note")
      assert.ok(keptBottom.shift[1] > 0, `expected positive scroll shift, got ${JSON.stringify(keptBottom.shift)}`)
      assert.ok(keptBottom.rect[1] + keptBottom.rect[3] <= 532)
    } finally {
      await page.close()
    }
  }

  {
    const page = await openFixture(
      browser,
      `<!doctype html>
      <html><head><style>
        body { margin: 16px; font: 14px/20px sans-serif; }
        table { border-collapse: collapse; margin-bottom: 16px; }
        td, th { border: 1px solid #ccc; padding: 8px 16px; }
        input { display: block; width: 220px; height: 32px; margin-bottom: 16px; }
      </style></head><body>
        <table id="pricing-table">
          <tbody>
            <tr id="row-team"><th id="cell-name">Team</th><td id="cell-price">$20</td></tr>
          </tbody>
        </table>
        <input id="email-field" value="private@example.com" />
        <svg id="badge-icon" width="28" height="28"><circle cx="14" cy="14" r="12" /></svg>
      </body></html>`,
      800,
      600,
    )

    try {
      await page.takeMessages()

      const rectOf = (selector) =>
        page.evalJs(`(() => {
          const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
          return [r.x, r.y, r.width, r.height];
        })()`)

      for (const [number, kind, selector, expectedKind] of [
        [1, "box", "#cell-price", "Text"],
        [2, "box", "#email-field", "Field"],
        [3, "pen", "#badge-icon", "Icon"],
      ]) {
        const r = await rectOf(selector)
        const box = [r[0] - 3, r[1] - 3, r[2] + 6, r[3] + 6]

        await page.evalJs(
          `vibest.keepDrawn(${number}, ${JSON.stringify(kind)}, ${JSON.stringify(box)}, ${JSON.stringify([r[0] + r[2] / 2, r[1] + r[3] / 2])})`,
        )

        const [kept] = (await page.takeMessages()).filter((m) => m.t === "kept")

        assert.equal(kept.about.path, selector)
        assert.equal(kept.about.kind, expectedKind)

        if (selector === "#email-field") assert.equal(kept.about.text, "")
      }
    } finally {
      await page.close()
    }
  }

  {
    const sections = Array.from(
      { length: 100 },
      (_, i) =>
        `<section id="sec-${i}" class="sec"><h3>Section ${i}</h3><p id="p-${i}">Paragraph ${i} with copy.</p><ul><li>One</li><li>Two</li><li>Three</li></ul><div><span>A</span><span>B</span><button id="btn-${i}">Action ${i}</button></div></section>`,
    ).join("")

    const page = await openFixture(
      browser,
      `<!doctype html>
      <html><head><style>
        body { margin: 16px; font: 14px/20px sans-serif; }
        .sec { padding: 8px; margin-bottom: 8px; border: 1px solid #eee; }
      </style></head><body>${sections}</body></html>`,
      800,
      600,
    )

    try {
      await page.takeMessages()

      const timing = await page.evalJs(`(() => {
        const r = document.getElementById("btn-0").getBoundingClientRect();
        const box = [r.x - 4, r.y - 4, r.width + 8, r.height + 8];
        const t0 = performance.now();
        vibest.keepDrawn(1, "box", box, [r.x + 12, r.y + r.height]);
        const elapsed = performance.now() - t0;
        return { count: document.body.querySelectorAll("*").length, elapsed };
      })()`)

      const [kept] = (await page.takeMessages()).filter((m) => m.t === "kept")

      assert.ok(timing.count >= 1000, `expected >= 1000 elements, got ${timing.count}`)
      assert.equal(kept.about.path, "#btn-0")
      assert.ok(timing.elapsed < 250, `inBox on ${timing.count} elements took ${timing.elapsed.toFixed(1)} ms`)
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

  {
    const page = await openFixture(
      browser,
      `<!doctype html>
      <html><head><style>
        body { margin: 0; font: 14px/20px sans-serif; height: 2200px; }
        #deck { position: relative; width: 420px; height: 220px; margin: 16px; }
        .slide { position: absolute; inset: 0; padding: 20px; background: #fff; }
        #slide-behind { z-index: 1; }
        #slide-front { z-index: 2; }
        #slide-invisible { z-index: 3; opacity: 0; }
        #slide-hidden { z-index: 4; visibility: hidden; }
        .box-card { width: 180px; height: 70px; padding: 8px; border: 1px solid #ccc; }
        #fixed-cta { position: fixed; right: 24px; bottom: 20px; width: 140px; height: 36px; }
        #tall-section { margin: 300px 16px 16px; width: 420px; height: 1500px; background: #f8f8f8; }
      </style></head><body>
        <div id="deck">
          <div id="slide-behind" class="slide">
            <div id="behind-card" class="box-card">Hidden slide card</div>
            <div id="behind-only" style="position:absolute; left:240px; top:130px; width:120px; height:60px;">Covered child</div>
          </div>
          <div id="slide-front" class="slide">
            <div id="front-card" class="box-card">Visible slide card</div>
          </div>
          <div id="slide-invisible" class="slide">
            <div id="invisible-card" class="box-card">Opacity zero card</div>
            <div id="invisible-only" style="position:absolute; left:240px; top:130px; width:120px; height:60px;">Invisible child</div>
          </div>
          <div id="slide-hidden" class="slide">
            <div id="hidden-card" class="box-card">Visibility hidden card</div>
          </div>
        </div>
        <button id="fixed-cta">Stay fixed</button>
        <section id="tall-section">Tall container</section>
      </body></html>`,
      800,
      600,
    )

    try {
      await page.takeMessages()

      const rectOf = (selector) =>
        page.evalJs(`(() => {
          const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
          return [r.x, r.y, r.width, r.height];
        })()`)

      const cardRect = await rectOf("#front-card")
      const tightCard = [cardRect[0] + 4, cardRect[1] + 4, cardRect[2] - 8, cardRect[3] - 8]

      await page.evalJs(
        `vibest.keepDrawn(1, "box", ${JSON.stringify(tightCard)}, ${JSON.stringify([tightCard[0] + 20, tightCard[1] + tightCard[3]])})`,
      )

      const [keptFrontTight] = (await page.takeMessages()).filter((m) => m.t === "kept")

      assert.equal(keptFrontTight.about.path, "#front-card")

      const looseCard = [cardRect[0] - 6, cardRect[1] - 6, cardRect[2] + 12, cardRect[3] + 12]

      await page.evalJs(
        `vibest.keepDrawn(2, "pen", ${JSON.stringify(looseCard)}, ${JSON.stringify([looseCard[0] + 20, looseCard[1] + looseCard[3]])})`,
      )

      const [keptFrontLoose] = (await page.takeMessages()).filter((m) => m.t === "kept")

      assert.equal(keptFrontLoose.about.path, "#front-card")

      const deckRect = await rectOf("#deck")
      const emptyFrontBox = [deckRect[0] + 240, deckRect[1] + 130, 120, 60]

      await page.evalJs(
        `vibest.keepDrawn(3, "box", ${JSON.stringify(emptyFrontBox)}, ${JSON.stringify([emptyFrontBox[0] + 20, emptyFrontBox[1] + 60])})`,
      )

      const [keptSlideFront] = (await page.takeMessages()).filter((m) => m.t === "kept")

      assert.equal(keptSlideFront.about.path, "#slide-front")

      const fixedRect = await rectOf("#fixed-cta")
      const fixedTip = [fixedRect[0] + fixedRect[2] / 2, fixedRect[1] + fixedRect[3] / 2]

      await page.evalJs(
        `vibest.keepDrawn(4, "arrow", ${JSON.stringify([fixedTip[0] - 80, fixedTip[1] - 40, 80, 40])}, ${JSON.stringify(fixedTip)})`,
      )

      const [keptFixed] = (await page.takeMessages()).filter((m) => m.t === "kept")

      assert.equal(keptFixed.about.path, "#fixed-cta")
      assert.deepEqual(keptFixed.shift, [0, 0])

      await page.evalJs("window.scrollTo(0, 0)")
      await page.takeMessages()
      await page.evalJs(`vibest.find([{ number: 5, path: "#tall-section" }])`)
      await page.takeMessages()
      await page.evalJs("vibest.reveal(5, [40, 1100, 140, 40])")

      const sy1 = await page.evalJs("window.scrollY")
      const top1 = (await rectOf("#tall-section"))[1] + 1100

      assert.ok(top1 >= 40 && top1 + 40 <= 520, `expected drawn bounds in view, scrollY=${sy1}, top=${top1}`)

      await page.evalJs("vibest.reveal(5, [40, 1100, 140, 40])")

      const sy2 = await page.evalJs("window.scrollY")

      assert.ok(Math.abs(sy2 - sy1) <= 1, `already visible drawing must not scroll away (${sy1} -> ${sy2})`)
    } finally {
      await page.close()
    }
  }

  {
    const page = await openFixture(
      browser,
      `<!doctype html>
      <html><head><style>
        body { margin: 0; font: 14px/20px sans-serif; height: 2200px; }
        #title { margin: 20px; width: 320px; color: rgb(20, 20, 20); font-size: 20px; }
        #card { margin: 20px; width: 220px; height: 60px; background: rgb(240, 240, 240); }
        #centred { margin: 0 auto; width: 100px; transform: translateX(-10%); }
        #far { position: absolute; left: 20px; top: 1400px; width: 200px; height: 40px; }
      </style></head><body>
        <h1 id="title">Original heading</h1>
        <div id="card">Stable card</div><div id="centred">Centred</div>
        <p id="far">Far below</p>
      </body></html>`,
      800,
      600,
    )

    try {
      await page.takeMessages()
      const [tx, ty] = await page.centerOf("#title")
      const [cx, cy] = await page.centerOf("#card")
      await page.evalJs(`vibest.keep(1, [${tx}, ${ty}])`)
      await page.evalJs(`vibest.keep(2, [${cx}, ${cy}])`)
      const keptMsgs = (await page.takeMessages()).filter((m) => m.t === "kept")
      const baseTitle = keptMsgs.find((m) => m.number === 1).snap
      const baseCard = keptMsgs.find((m) => m.number === 2).snap
      assert.ok(baseTitle?.markup && baseTitle?.style && baseTitle.size[0] > 0)

      const waitFrame = () => page.evalJs("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))")
      await page.evalJs(`document.getElementById("title").textContent = "Shorter heading"`)
      await page.evalJs(`document.styleSheets[0].insertRule("#card { color: rgb(0, 122, 85); }")`)
      await waitFrame()
      const places1 = (await page.takeMessages()).filter((m) => m.t === "places").at(-1)
      const t1 = places1.marks.find((m) => m.number === 1).snap
      const c1 = places1.marks.find((m) => m.number === 2).snap
      assert.notEqual(t1.markup, baseTitle.markup)
      assert.equal(c1.markup, baseCard.markup)
      assert.notEqual(c1.style, baseCard.style)

      await page.evalJs(`vibest.keep(3, [${await page.centerOf("#centred")}])`)
      const centred = (await page.takeMessages()).find((m) => m.t === "kept" && m.number === 3).snap
      await page.evalJs(`document.body.style.width = "500px"`)
      await waitFrame()
      const moved = (await page.takeMessages()).findLast((m) => m.t === "places").marks
      assert.equal(moved.find((m) => m.number === 3).snap.style, centred.style, "layout movement is no change")

      await page.evalJs(`document.getElementById("card").remove()`)
      await waitFrame()
      const places2 = (await page.takeMessages()).filter((m) => m.t === "places").at(-1)
      const c2 = places2.marks.find((m) => m.number === 2)
      assert.equal(c2.rect, null)
      assert.equal(c2.snap, null)

      await page.evalJs(`vibest.peek("#far")`)
      const [peekMsg] = (await page.takeMessages()).filter((m) => m.t === "peek")
      peekMsg.rect[1] -= await page.evalJs("scrollY")
      assert.ok(peekMsg.rect[1] >= 40 && peekMsg.rect[1] + peekMsg.rect[3] <= 520)

      await page.evalJs(`vibest.peek("#missing-id")`)
      const [peekNone] = (await page.takeMessages()).filter((m) => m.t === "peek")
      assert.equal(peekNone.rect, null)
    } finally {
      await page.close()
    }
  }

  {
    const page = await openFixture(
      browser,
      `<!doctype html>
      <html><head><style>
        body { margin: 0; font: 14px/20px sans-serif; height: 1400px; position: relative; }
        #last { position: absolute; left: 20px; top: 1360px; height: 40px; margin: 0; }
      </style></head><body><p id="last">Last line</p></body></html>`,
      800,
      600,
    )

    try {
      assert.equal(await page.evalJs("document.documentElement.scrollHeight"), 1400)
      assert.equal(await page.evalJs("document.documentElement.style.paddingBottom"), "")

      await page.evalJs("window.scrollTo(0, 300); vibest.inset(136)")
      assert.equal(await page.evalJs("window.scrollY"), 300)
      assert.equal(await page.evalJs("document.documentElement.scrollHeight"), 1536)

      const lastBottom = await page.evalJs(`(() => {
        window.scrollTo(0, document.documentElement.scrollHeight)
        return document.getElementById("last").getBoundingClientRect().bottom
      })()`)

      assert.ok(lastBottom <= 600 - 136 + 1, `last line should clear 136 inset, got bottom=${lastBottom}`)

      await page.evalJs("window.scrollTo(0, 300); vibest.inset(76)")
      assert.equal(await page.evalJs("window.scrollY"), 300)
      assert.equal(await page.evalJs("document.documentElement.scrollHeight"), 1476)

      await page.evalJs("vibest.inset(0)")
      assert.equal(await page.evalJs("document.documentElement.style.paddingBottom"), "")
      assert.equal(await page.evalJs("document.documentElement.scrollHeight"), 1400)
    } finally {
      await page.close()
    }
  }

  {
    const page = await openFixture(
      browser,
      `<!doctype html>
      <html><head><style>
        * { box-sizing: border-box; }
        html { height: 100%; }
        body { min-height: 100%; margin: 0; }
        main { height: 1400px; }
      </style></head><body><main>Long content</main></body></html>`,
      800,
      600,
    )

    try {
      await page.evalJs("vibest.inset(136)")
      assert.equal(await page.evalJs("document.documentElement.getBoundingClientRect().height"), 600)
      assert.equal(await page.evalJs("document.documentElement.scrollHeight"), 1536)
    } finally {
      await page.close()
    }
  }

  for (const html of [
    `<!doctype html><html><head><style>html, body { margin: 0; height: 600px; overflow: hidden; }</style></head><body><p>Locked</p></body></html>`,
    `<!doctype html><html><head><style>html, body { margin: 0; height: 100%; } main { height: 100%; overflow-y: auto; } .tall { height: 1400px; }</style></head><body><main><div class="tall">Inner scroll</div></main></body></html>`,
    `<!doctype html><html><head><style>body { margin: 0; }</style></head><body><p>Short page</p></body></html>`,
  ]) {
    const page = await openFixture(browser, html, 800, 600)

    try {
      await page.evalJs("vibest.inset(136)")
      assert.equal(await page.evalJs("document.documentElement.style.paddingBottom"), "")
      assert.equal(await page.evalJs("document.body.style.paddingBottom"), "")
      assert.equal(await page.evalJs("document.documentElement.scrollHeight"), 600)
    } finally {
      await page.close()
    }
  }

  console.log("page.js tests passed (11 suites)")

  const server = http.createServer((_, response) => {
    response.setHeader("Content-Type", "text/html")
    response.end(`<!doctype html>
      <body style="margin: 0; font: 14px/20px sans-serif">
        <main id="app"><h1 id="first">First page</h1></main>
        <a id="plain" href="/about">Plain</a>
        <a id="blank" href="/docs" target="_blank">New window</a>
        <a id="mail" href="mailto:team@example.com">Mail</a>
        <a id="local" href="vibest-page://page/secret.html" target="_blank">Project file</a>
        <a id="save" href="/report.zip" target="_blank" download>Save</a>
        <form action="mailto:team@example.com"><button id="send">Send</button></form>
        <button id="script" type="button">Script</button>
        <script>
          document.getElementById("script").onclick = () => {
            document.getElementById("blank").click()
            document.getElementById("mail").click()
          }
          window.prevented = []
          addEventListener("click", (event) => {
            prevented.push(event.defaultPrevented)
            event.preventDefault()
          })
        </script>
      </body>`)
  })

  await new Promise((done) => server.listen(0, "127.0.0.1", done))

  const origin = `http://127.0.0.1:${server.address().port}`
  const page = await openFixture(browser, "", 800, 600, `${origin}/`)

  try {
    const pressed = async (selector, modifiers) => {
      await page.takeMessages()
      await page.press(selector, modifiers)

      return (await page.takeMessages()).filter((m) => m.t === "link").map((m) => m.href)
    }

    assert.deepEqual(await pressed("#plain"), [])
    assert.equal(await page.evalJs("prevented.at(-1)"), false, "a plain link goes on in place")
    assert.deepEqual(await pressed("#plain", 4), [`${origin}/about`])
    assert.deepEqual(await pressed("#blank"), [`${origin}/docs`])
    assert.deepEqual(await pressed("#mail"), ["mailto:team@example.com"])
    assert.deepEqual(await pressed("#local"), [])
    assert.deepEqual(await pressed("#save"), [])
    assert.deepEqual(await pressed("#save", 4), [])
    assert.deepEqual(await pressed("#send"), [])
    assert.deepEqual(await pressed("#script"), [], "a click made by script hands nothing over")

    const frames = () => page.evalJs("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))")
    const marks = async () => (await page.takeMessages()).filter((m) => m.t === "places").at(-1)?.marks

    await page.evalJs(`vibest.find([{ number: 1, path: "#first" }])`)
    await frames()
    assert.ok((await marks())[0].rect)

    await page.evalJs(
      `history.pushState({}, "", "/second"); document.getElementById("app").innerHTML = "<p>Second</p>"`,
    )
    await frames()
    assert.deepEqual(await marks(), [], "no mark of the page left behind")
    await page.evalJs(`history.pushState({}, "", "/"); vibest.find([{ number: 1, path: "#first" }])`)
    await frames()
    await page.evalJs(`document.getElementById("app").innerHTML = '<h1 id="first">First page</h1>'`)
    await frames()
    assert.ok((await marks())[0].rect, "the mark is found once its part is drawn")
  } finally {
    await page.close()
    server.close()
  }
} finally {
  await browser.close()
}
