import { chromium } from "playwright-core";
import childProcess from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const OUT = process.env.OUT;
const DIR = process.env.RUNNER_TEMP;
const SHOP = path.join(process.env.HOME, "shop");
const REMOTE = path.join(process.env.HOME, "remote.git");
const BANNER = path.join(SHOP, "docs", "banner.png");
const CARD = path.join(SHOP, "docs", "card.png");
const PROFILE = path.join(DIR, "chrome-profile");
const PORT = 3773;

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(PROFILE, { recursive: true });

const timings = {};
const logLines = [];
const tStart = performance.now();
const now = () => Math.round(performance.now() - tStart);
const note = (...a) => {
  const line = `${now()} ${a.join(" ")}`;
  console.log(line);
  logLines.push(line);
  fs.appendFileSync(path.join(OUT, "steps.txt"), line + "\n");
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function generateImages() {
  const bannerSvg = `<svg width="800" height="200" xmlns="http://www.w3.org/2000/svg">
    <rect width="800" height="200" fill="#fef3c7"/>
    <rect x="12" y="12" width="776" height="176" fill="none" stroke="#78350f" stroke-width="6" rx="10"/>
    <text x="400" y="88" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="36" font-weight="bold" fill="#1c1917">JANUARY READING CLUB</text>
    <text x="400" y="140" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="26" fill="#78350f">THURSDAYS 18:30 · 42 ELM STREET</text>
  </svg>`;
  await sharp(Buffer.from(bannerSvg)).png().toFile(BANNER);

  const cardSvg = `<svg width="640" height="760" xmlns="http://www.w3.org/2000/svg">
    <rect width="640" height="760" fill="#f5efe6"/>
    <rect x="18" y="18" width="604" height="724" fill="none" stroke="#6b3e17" stroke-width="8" rx="16"/>
    <text x="320" y="110" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="40" font-weight="bold" fill="#6b3e17">JANUARY PICKS</text>
    <text x="320" y="160" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" fill="#5c4b3b">ELM STREET BOOKSHOP</text>
    <line x1="80" y1="200" x2="560" y2="200" stroke="#c8b39a" stroke-width="3"/>
    <text x="90" y="290" font-family="DejaVu Sans, Arial, sans-serif" font-size="30" font-weight="bold" fill="#1f1b16">1. Winter Harbor</text>
    <text x="90" y="330" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" fill="#5c4b3b">8 Jan · 14 in stock</text>
    <text x="90" y="420" font-family="DejaVu Sans, Arial, sans-serif" font-size="30" font-weight="bold" fill="#1f1b16">2. Salt &amp; Ink</text>
    <text x="90" y="460" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" fill="#9a3412">15 Jan · 3 in stock (REORDER)</text>
    <text x="90" y="550" font-family="DejaVu Sans, Arial, sans-serif" font-size="30" font-weight="bold" fill="#1f1b16">3. North Light</text>
    <text x="90" y="590" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" fill="#5c4b3b">22 Jan · 11 in stock</text>
    <rect x="60" y="640" width="520" height="64" rx="10" fill="#6b3e17"/>
    <text x="320" y="681" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="24" font-weight="bold" fill="#faf6ef">FREE TEA FROM 18:15</text>
  </svg>`;
  await sharp(Buffer.from(cardSvg)).png().toFile(CARD);
  note("images-ready", `banner=${fs.statSync(BANNER).size}`, `card=${fs.statSync(CARD).size}`);
}

function startT3Server(tag) {
  const logPath = path.join(OUT, `t3-server-${tag}.log`);
  const fd = fs.openSync(logPath, "w");
  const proc = childProcess.spawn(
    "t3",
    ["--port", String(PORT), "--auto-bootstrap-project-from-cwd", "."],
    {
      cwd: SHOP,
      env: { ...process.env, BROWSER: path.join(DIR, "bin", "xdg-open") },
      stdio: ["ignore", fd, fd],
    },
  );
  return { proc, logPath };
}

async function waitForServer(port, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/`);
      if (r.status < 500) return true;
    } catch {}
    await sleep(250);
  }
  return false;
}

function getPairUrl(tag) {
  const pairOut = childProcess.spawnSync("t3", ["pair"], {
    cwd: SHOP,
    encoding: "utf8",
    timeout: 12000,
  });
  const combined = [
    pairOut.stdout || "",
    pairOut.stderr || "",
    fs.existsSync(path.join(DIR, "url")) ? fs.readFileSync(path.join(DIR, "url"), "utf8") : "",
    fs.existsSync(path.join(OUT, `t3-server-${tag}.log`))
      ? fs.readFileSync(path.join(OUT, `t3-server-${tag}.log`), "utf8")
      : "",
  ]
    .join("\n")
    .replace(/\x1b\[[0-9;]*m/g, "");
  fs.writeFileSync(path.join(OUT, `pair-${tag}.txt`), combined);
  const urls = combined.match(/https?:\/\/(?:127\.0\.0\.1|localhost):\d+[^\s\x1b"']*/g) || [];
  return urls.sort((a, b) => b.length - a.length)[0] || null;
}

async function shot(page, name) {
  const png = await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  const stamp = now();
  await sharp(png).resize(960).jpeg({ quality: 88 }).toFile(path.join(OUT, `${name}.jpg`));
  let aria = "";
  try {
    aria = await page.locator("body").ariaSnapshot({ timeout: 5000 });
  } catch (e) {
    aria = `(aria error: ${e.message})`;
  }
  fs.writeFileSync(path.join(OUT, `${name}.txt`), aria);
  note("shot", name, `at=${stamp}ms`);
  return stamp;
}

async function clickBtn(page, re, waitMs = 600) {
  const b = page.getByRole("button", { name: re }).first();
  if (!(await b.isVisible().catch(() => false))) return false;
  const t0 = performance.now();
  await b.click({ timeout: 4000 });
  if (waitMs > 0) await sleep(waitMs);
  note("click", String(re), `${Math.round(performance.now() - t0)}ms`);
  return true;
}

async function gitSnap(label) {
  const run = (cmd) =>
    childProcess.spawnSync("sh", ["-c", cmd], { cwd: SHOP, encoding: "utf8" }).stdout.trim();
  const text = [
    `=== ${label} ===`,
    `-- status --\n${run("git status -s")}`,
    `-- log --\n${run("git log -3 --stat --oneline")}`,
    `-- remote --\n${run("git ls-remote origin")}`,
  ].join("\n");
  fs.appendFileSync(path.join(OUT, "git-verify.txt"), text + "\n\n");
  note("gitSnap", label, `status=${run("git status -s").replace(/\n/g, " | ")}`);
}

await generateImages();
await gitSnap("initial");

const server = startT3Server("run1");
try {
  const ready = await waitForServer(PORT, 25000);
  note("server-ready", ready);
  await sleep(2000);
  const pairUrl = getPairUrl("run1");
  note("pair-url", pairUrl ? "present" : "missing");
  if (!pairUrl) throw new Error("No local pairing URL from t3");

  const tLaunch = performance.now();
  const context = await chromium.launchPersistentContext(PROFILE, {
    channel: "chrome",
    viewport: { width: 1280, height: 800 },
    recordVideo: { dir: OUT, size: { width: 1280, height: 800 } },
  });
  const page = context.pages()[0] || (await context.newPage());

  await page.goto(pairUrl, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /Start without an agent/i }).waitFor({ state: "visible", timeout: 15000 });
  timings.t3_welcome_ms = Math.round(performance.now() - tLaunch);
  await shot(page, "01-welcome");

  await clickBtn(page, /^Start without an agent$/i, 1000);
  await clickBtn(page, /skip|continue without|maybe later|not now|^continue$/i, 600);
  timings.t3_workspace_ms = Math.round(performance.now() - tLaunch);
  await shot(page, "02-workspace");

  // Open a new thread in shop
  await page.keyboard.press("Control+Shift+n");
  await sleep(900);
  await shot(page, "03-new-thread");

  // =====================================================================
  // LINE 18: Look at a picture, a document or a report it made
  // =====================================================================
  note("section", "LINE 18: documents, HTML, pictures");

  // 18a. Open docs/january-pack.md via Ctrl+P
  const tOpenMd = performance.now();
  await page.keyboard.press("Control+p");
  await sleep(450);
  await page.keyboard.type("january-pack.md");
  await sleep(500);
  await shot(page, "04-quick-open-md");
  await page.keyboard.press("Enter");
  await sleep(800);
  timings.t3_open_md_ms = Math.round(performance.now() - tOpenMd);
  await shot(page, "05-md-opened");

  // Check if there's a Preview / Rendered toggle on markdown file viewer
  const toggledPreview =
    (await clickBtn(page, /preview|rendered|rich|markdown/i, 600)) ||
    (await page.getByRole("tab", { name: /preview/i }).first().click({ timeout: 1500 }).then(() => true).catch(() => false));
  note("md-preview-toggle", toggledPreview);
  if (toggledPreview) {
    await sleep(500);
    await shot(page, "05b-md-preview");
  }
  // Try clicking <details> summary if visible, and scroll down to see inline banner.png
  const detailsSummary = page.getByText(/January tea and print budget/i).first();
  if (await detailsSummary.isVisible().catch(() => false)) {
    await detailsSummary.click().catch(() => {});
    await sleep(400);
    await shot(page, "05c-md-details");
  }
  // Scroll down inside the markdown viewer to check inline image banner.png and flyer.html link
  const mdLink = page.getByText(/Open flyer/i).first();
  if (await mdLink.count()) {
    await mdLink.scrollIntoViewIfNeeded().catch(() => {});
    await sleep(400);
    await shot(page, "05d-md-bottom-image");
  }

  // 18b. Open docs/flyer.html via Ctrl+P (already rendered by default — don't click Open in browser)
  const tOpenHtml = performance.now();
  await page.keyboard.press("Control+p");
  await sleep(450);
  await page.keyboard.type("flyer.html");
  await sleep(500);
  await page.keyboard.press("Enter");
  await sleep(800);
  timings.t3_open_html_ms = Math.round(performance.now() - tOpenHtml);
  await shot(page, "06-html-rendered");
  // Toggle source view </> and back
  const srcToggle = page.getByRole("button", { name: /source|code/i }).first();
  if (await srcToggle.isVisible().catch(() => false)) {
    await srcToggle.click().catch(() => {});
    await sleep(400);
    await shot(page, "06b-html-source");
  }

  // 18c. Open docs/banner.png and docs/card.png via Ctrl+P
  const tOpenBanner = performance.now();
  await page.keyboard.press("Control+p");
  await sleep(450);
  await page.keyboard.type("banner.png");
  await sleep(500);
  await page.keyboard.press("Enter");
  await sleep(800);
  timings.t3_open_banner_ms = Math.round(performance.now() - tOpenBanner);
  await shot(page, "07-banner-file");

  const tOpenCard = performance.now();
  await page.keyboard.press("Control+p");
  await sleep(450);
  await page.keyboard.type("card.png");
  await sleep(500);
  await page.keyboard.press("Enter");
  await sleep(800);
  timings.t3_open_card_ms = Math.round(performance.now() - tOpenCard);
  await shot(page, "08-card-file");

  // 18d. Attach banner.png and card.png to composer, open lightbox & test zoom / draw-annotate
  const fileInputs = page.locator('input[type="file"]');
  if ((await fileInputs.count()) > 0) {
    await fileInputs.first().setInputFiles([BANNER, CARD]);
    await sleep(800);
    await shot(page, "09-images-attached");
    // Click first attached image thumbnail to open ExpandedImageDialog
    const imgThumb = page.locator('img[alt*="banner"], img[src*="blob:"], img[src*="data:image"]').first();
    if (await imgThumb.isVisible().catch(() => false)) {
      const tLightbox = performance.now();
      await imgThumb.click({ timeout: 3000 });
      await sleep(700);
      timings.t3_lightbox_ms = Math.round(performance.now() - tLightbox);
      await shot(page, "10-image-lightbox");
      // Try clicking annotate / draw button inside lightbox
      const drew = await clickBtn(page, /annotate|draw|edit|markup|pen/i, 600);
      note("lightbox-annotate", drew);
      if (drew) {
        await shot(page, "10b-image-annotate");
        // Draw a stroke across the canvas
        const canvas = page.locator("canvas").first();
        const box = await canvas.boundingBox().catch(() => null);
        if (box) {
          await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.5);
          await page.mouse.down();
          await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.5, { steps: 10 });
          await page.mouse.up();
          await sleep(400);
          await shot(page, "10c-image-annotated");
        }
      }
      await page.keyboard.press("Escape");
      await sleep(300);
      await page.keyboard.press("Escape");
      await sleep(300);
    }
  }

  // =====================================================================
  // LINE 19: Commit, push, open the pull request
  // =====================================================================
  note("section", "LINE 19: commit, push, PR");

  // Open Diff (Ctrl+D) and inspect Git actions before enabling anything in Settings
  const tDiff = performance.now();
  await page.keyboard.press("Control+d");
  await sleep(800);
  timings.t3_diff_ms = Math.round(performance.now() - tDiff);
  await shot(page, "11-diff-before-git");

  // Check if Commit / Git button is visible already; also check Settings for Git actions toggle
  const hasCommitAlready = await page.getByRole("button", { name: /^Commit/i }).first().isVisible().catch(() => false);
  note("commit-visible-default", hasCommitAlready);

  // Open Settings to check Git controls setting AND prepare for Line 24 (Scheduled tasks)
  const tSettings = performance.now();
  const openedSettings =
    (await clickBtn(page, /settings/i, 700)) ||
    (await page.keyboard.press("Control+,").then(async () => { await sleep(700); return true; }));
  timings.t3_settings_ms = Math.round(performance.now() - tSettings);
  note("opened-settings", openedSettings);
  await shot(page, "12-settings-home");

  // Use "Search settings" to find "git actions" / "commit" toggle, plus check Appearance, Chat, Labs
  const searchBox = page.getByRole("combobox", { name: /Search settings/i }).first();
  if (await searchBox.isVisible().catch(() => false)) {
    await searchBox.click();
    await searchBox.fill("git");
    await sleep(600);
    await shot(page, "12a-settings-search-git");
    await searchBox.fill("");
    await sleep(300);
  }
  for (const label of ["Appearance", "Chat", "Labs"]) {
    const navBtn = page.getByRole("button", { name: label, exact: true }).first();
    if (await navBtn.isVisible().catch(() => false)) {
      await navBtn.click();
      await sleep(500);
      const slug = label.toLowerCase();
      await shot(page, `12b-settings-${slug}`);
      const switches = page.getByRole("switch");
      const sc = await switches.count();
      for (let i = 0; i < sc; i++) {
        const sw = switches.nth(i);
        const name = (await sw.getAttribute("aria-label")) || (await sw.locator("xpath=ancestor::*[self::div][2]").innerText().catch(() => ""));
        const checked = await sw.getAttribute("aria-checked");
        note("settings-switch", slug, checked, name.replace(/\s+/g, " ").slice(0, 80));
        if (/git|commit|action|toolbar/i.test(name) && checked !== "true") {
          await sw.click();
          await sleep(400);
          await shot(page, `12c-settings-${slug}-toggled`);
        }
      }
    }
  }

  // =====================================================================
  // LINE 24: Let something repeat by itself (while inside Settings!)
  // =====================================================================
  note("section", "LINE 24: scheduled tasks");
  const schedLink = page.getByRole("button", { name: "Scheduled tasks", exact: true }).first();
  if (await schedLink.isVisible().catch(() => false)) {
    const tSched = performance.now();
    await schedLink.click();
    await sleep(700);
    timings.t3_scheduled_page_ms = Math.round(performance.now() - tSched);
    await shot(page, "13-scheduled-tasks-empty");

    const clickedNew = await clickBtn(page, /new task/i, 700);
    note("scheduled-new-clicked", clickedNew);
    await shot(page, "14-scheduled-new-form");

    // Fill Name & Prompt properly
    await page.getByRole("textbox", { name: "Name" }).fill("Monday stock check").catch(() => {});
    await page.getByRole("textbox", { name: "Prompt" }).fill("Check reading-club stock against docs/january-pack.md").catch(() => {});
    await sleep(300);

    // Click "Choose model" to see if a model can be selected without a provider/account
    const chooseModel = page.getByRole("button", { name: /Choose model/i }).first();
    if (await chooseModel.isVisible().catch(() => false)) {
      await chooseModel.click();
      await sleep(500);
      await shot(page, "14b-scheduled-choose-model");
      await page.keyboard.press("Escape");
      await sleep(250);
    }

    // Scroll down inside the New task dialog to capture Schedule (At a time/Once/Interval/Webhook) + Gate script
    const gateBox = page.getByRole("textbox", { name: /Gate script/i }).first();
    if (await gateBox.count()) {
      await gateBox.scrollIntoViewIfNeeded().catch(() => {});
      await gateBox.fill('test -f docs/january-pack.md').catch(() => {});
      await sleep(350);
      await shot(page, "15-scheduled-form-bottom");
    }

    // Try clicking Create task to confirm whether model/provider blocks saving
    const tSaveTask = performance.now();
    await clickBtn(page, /^Create task$/i, 800);
    timings.t3_scheduled_save_ms = Math.round(performance.now() - tSaveTask);
    await shot(page, "16-scheduled-after-save");
    await clickBtn(page, /^Cancel$/i, 400);
  }

  // Close Settings cleanly
  await clickBtn(page, /^Close$/i, 600);
  await shot(page, "17-back-in-workspace");

  // =====================================================================
  // LINE 19: Open Thread Details panel (≡) & test Git Actions (Commit / Commit & push / PR)
  // =====================================================================
  const detailsBtn = page.getByRole("button", { name: /Toggle thread details panel/i }).first();
  if (await detailsBtn.isVisible().catch(() => false)) {
    const tDet = performance.now();
    await detailsBtn.click();
    await sleep(700);
    timings.t3_thread_details_ms = Math.round(performance.now() - tDet);
    await shot(page, "18-thread-details-open");
  }

  // Look for any Commit / Push / PR buttons now visible anywhere on screen
  const allGitBtns = await page.evaluate(() => {
    return [...document.querySelectorAll("button")]
      .filter((b) => {
        const r = b.getBoundingClientRect();
        const t = `${b.textContent || ""} ${b.getAttribute("aria-label") || ""} ${b.getAttribute("title") || ""}`;
        return r.width > 0 && r.height > 0 && /commit|push|pull request|git|stage|pr\b/i.test(t);
      })
      .map((b) => ({
        text: (b.textContent || "").trim().replace(/\s+/g, " ").slice(0, 50),
        aria: b.getAttribute("aria-label") || b.getAttribute("title") || "",
        disabled: b.disabled || b.getAttribute("aria-disabled") === "true",
        x: Math.round(b.getBoundingClientRect().x),
        y: Math.round(b.getBoundingClientRect().y),
      }));
  });
  note("git-buttons-visible", JSON.stringify(allGitBtns));

  // Click Commit / Commit & push if found
  const commitBtn = page.getByRole("button", { name: /^Commit|^Push|^Create PR/i }).first();
  if (await commitBtn.isVisible().catch(() => false)) {
    const label = (await commitBtn.innerText().catch(() => "")).trim();
    const disabled = await commitBtn.isDisabled().catch(() => false);
    note("commit-btn-found", label, `disabled=${disabled}`);
    // First look for a dropdown chevron right beside it (same y within 10px, x slightly right)
    const cbBox = await commitBtn.boundingBox();
    if (cbBox) {
      const siblingMenu = await page.evaluate(({ x, y }) => {
        for (const b of document.querySelectorAll("button")) {
          const r = b.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && Math.abs(r.y - y) < 10 && r.x > x && r.x - x < 220) {
            return { x: r.x + r.width / 2, y: r.y + r.height / 2, aria: b.getAttribute("aria-label") || "", text: (b.textContent || "").trim() };
          }
        }
        return null;
      }, cbBox);
      if (siblingMenu) {
        note("git-split-menu", JSON.stringify(siblingMenu));
        await page.mouse.click(siblingMenu.x, siblingMenu.y);
        await sleep(500);
        await shot(page, "18b-git-actions-dropdown");
        await page.keyboard.press("Escape");
        await sleep(300);
      }
    }

    if (!disabled) {
      const tCommit = performance.now();
      await commitBtn.click();
      await sleep(1500);
      timings.t3_commit_click_ms = Math.round(performance.now() - tCommit);
      await shot(page, "19-commit-clicked");

      // If a commit message dialog or confirmation popped up, capture & try confirming
      const commitDialogInput = page.locator("dialog textarea, [role=dialog] textarea, [role=dialog] input[type=text]").first();
      if (await commitDialogInput.isVisible().catch(() => false)) {
        await commitDialogInput.fill("Add January reading-club pack").catch(() => {});
        await sleep(300);
        await shot(page, "19b-commit-dialog-filled");
      }
      const confirmBtn = page.locator("[role=dialog] button, dialog button").filter({ hasText: /^Commit|^Push/i }).last();
      if (await confirmBtn.isVisible().catch(() => false)) {
        await confirmBtn.click().catch(() => {});
        await sleep(2500);
        await shot(page, "20-after-commit");
      }
    }
  } else {
    note("commit-btn-still-not-visible");
  }

  await gitSnap("after-t3-commit");

  fs.writeFileSync(path.join(OUT, "timings.json"), JSON.stringify(timings, null, 2));
  note("done", JSON.stringify(timings));
  await context.close();
} finally {
  server.proc.kill("SIGTERM");
}
