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
  // Try clicking <details> summary if visible
  const detailsSummary = page.getByText(/January tea and print budget/i).first();
  if (await detailsSummary.isVisible().catch(() => false)) {
    await detailsSummary.click().catch(() => {});
    await sleep(400);
    await shot(page, "05c-md-details");
  }

  // 18b. Open docs/flyer.html via Ctrl+P
  const tOpenHtml = performance.now();
  await page.keyboard.press("Control+p");
  await sleep(450);
  await page.keyboard.type("flyer.html");
  await sleep(500);
  await page.keyboard.press("Enter");
  await sleep(800);
  timings.t3_open_html_ms = Math.round(performance.now() - tOpenHtml);
  await shot(page, "06-html-opened");
  const toggledHtmlPreview = await clickBtn(page, /preview|rendered/i, 600);
  if (toggledHtmlPreview) {
    await shot(page, "06b-html-preview");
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

  // Search Settings page for Git actions toggle (scroll or find switch)
  const gitToggleText = page.getByText(/git action|commit.*button|show git/i).first();
  if (await gitToggleText.isVisible().catch(() => false)) {
    await gitToggleText.scrollIntoViewIfNeeded();
    await sleep(300);
    await shot(page, "12b-settings-git-toggle");
  }
  // Check all tabs/links in Settings nav
  const navItems = await page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll("a, button, [role=tab], [role=menuitem]")) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.x < 360) {
        const txt = (el.textContent || "").trim().replace(/\s+/g, " ");
        if (txt) out.push(txt.slice(0, 60));
      }
    }
    return [...new Set(out)];
  });
  note("settings-nav", JSON.stringify(navItems));

  // Toggle "Show Git" or "Git" switch if found in Settings (check General / Appearance / Git tabs)
  for (const tabName of [/general/i, /appearance/i, /git/i, /workspace/i]) {
    const tab = page.locator("a, button").filter({ hasText: tabName }).first();
    if (await tab.isVisible().catch(() => false)) {
      await tab.click().catch(() => {});
      await sleep(400);
      const bodyText = await page.locator("body").innerText().catch(() => "");
      if (/git action|commit/i.test(bodyText)) {
        await shot(page, `12c-settings-${tabName.source}`);
        const switches = page.getByRole("switch");
        const sc = await switches.count();
        for (let i = 0; i < sc; i++) {
          const sw = switches.nth(i);
          const containerText = await sw.locator("xpath=ancestor::*[self::div or self::label][1]").innerText().catch(() => "");
          const parentText = await sw.locator("xpath=ancestor::*[self::div][2]").innerText().catch(() => "");
          if (/git|commit/i.test(containerText + " " + parentText)) {
            const checked = await sw.getAttribute("aria-checked");
            note("found-git-switch", checked, parentText.replace(/\s+/g, " ").slice(0, 80));
            if (checked !== "true") {
              await sw.click();
              await sleep(400);
              await shot(page, "12d-settings-git-enabled");
            }
          }
        }
      }
    }
  }

  // =====================================================================
  // LINE 24: Let something repeat by itself (while inside Settings!)
  // =====================================================================
  note("section", "LINE 24: scheduled tasks");
  const schedLink = page.locator("a, button").filter({ hasText: /scheduled|automation|cron/i }).first();
  if (await schedLink.isVisible().catch(() => false)) {
    const tSched = performance.now();
    await schedLink.click();
    await sleep(700);
    timings.t3_scheduled_page_ms = Math.round(performance.now() - tSched);
    await shot(page, "13-scheduled-tasks-empty");

    // Click New task / Add task / Create
    const clickedNew = await clickBtn(page, /new task|new scheduled|create task|add task/i, 700);
    note("scheduled-new-clicked", clickedNew);
    await shot(page, "14-scheduled-new-form");

    // Inspect inputs in the modal/form
    const formFields = await page.evaluate(() => {
      return [...document.querySelectorAll("input, textarea, select, [role=combobox]")]
        .filter((el) => el.getBoundingClientRect().width > 0)
        .map((el) => ({
          tag: el.tagName,
          type: el.getAttribute("type") || "",
          name: el.getAttribute("name") || "",
          placeholder: el.getAttribute("placeholder") || "",
          aria: el.getAttribute("aria-label") || "",
          val: el.value || (el.textContent || "").trim().slice(0, 40),
        }));
    });
    note("scheduled-form-fields", JSON.stringify(formFields));

    // Try filling Name, Prompt, and saving
    const textInputs = page.locator('input[type="text"], input:not([type])');
    const tiCount = await textInputs.count();
    for (let i = 0; i < tiCount; i++) {
      const inp = textInputs.nth(i);
      if (!(await inp.isVisible().catch(() => false))) continue;
      const ph = (await inp.getAttribute("placeholder")) || "";
      const val = await inp.inputValue().catch(() => "");
      if (/name|title/i.test(ph) || (i === 0 && !val)) {
        await inp.fill("Monday stock check").catch(() => {});
        break;
      }
    }
    const ta = page.locator("textarea").first();
    if (await ta.isVisible().catch(() => false)) {
      await ta.fill("Check reading-club stock against docs/january-pack.md").catch(() => {});
    }
    await sleep(400);
    await shot(page, "15-scheduled-form-filled");

    const tSaveTask = performance.now();
    const saved = await clickBtn(page, /^create$|^save$|^create task$|^add task$/i, 900);
    timings.t3_scheduled_save_ms = Math.round(performance.now() - tSaveTask);
    note("scheduled-saved", saved);
    await shot(page, "16-scheduled-after-save");
  } else {
    note("scheduled-link-not-found");
  }

  // Return to workspace to test Git Commit & Push (Line 19)
  const backBtn = page.getByRole("button", { name: /back|close|return/i }).first();
  if (await backBtn.isVisible().catch(() => false)) {
    await backBtn.click().catch(() => {});
    await sleep(600);
  } else {
    await page.keyboard.press("Escape");
    await sleep(400);
  }
  // If still in settings, click project / thread in sidebar or navigate back
  if (page.url().includes("settings")) {
    await page.goBack().catch(() => {});
    await sleep(700);
  }
  await shot(page, "17-back-in-workspace");

  // Look for Git actions button or split menu in top toolbar
  const gitButtons = await page.evaluate(() => {
    return [...document.querySelectorAll("button")]
      .filter((b) => {
        const r = b.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.y < 100;
      })
      .map((b) => ({
        text: (b.textContent || "").trim().replace(/\s+/g, " ").slice(0, 50),
        aria: b.getAttribute("aria-label") || b.getAttribute("title") || "",
        x: Math.round(b.getBoundingClientRect().x),
        y: Math.round(b.getBoundingClientRect().y),
      }));
  });
  note("top-bar-buttons", JSON.stringify(gitButtons));

  // Open Commit menu / click Commit button
  const commitBtn = page.getByRole("button", { name: /commit|push|pr|git/i }).first();
  if (await commitBtn.isVisible().catch(() => false)) {
    const commitLabel = (await commitBtn.innerText().catch(() => "")).trim();
    note("git-action-btn-found", commitLabel);
    // Check if there's a chevron dropdown right next to it
    const chevron = page.getByRole("button", { name: /git actions|more git|commit options/i }).first();
    if (await chevron.isVisible().catch(() => false)) {
      await chevron.click();
      await sleep(500);
      await shot(page, "18-git-menu");
      await page.keyboard.press("Escape");
      await sleep(300);
    }
    const tCommit = performance.now();
    await commitBtn.click();
    await sleep(1200);
    timings.t3_commit_click_ms = Math.round(performance.now() - tCommit);
    await shot(page, "19-commit-clicked");

    // If a commit dialog / message box opened, fill commit message and confirm
    const msgInput = page.locator("textarea, input[type='text']").filter({ hasText: /^$/ }).last();
    if (await msgInput.isVisible().catch(() => false)) {
      await msgInput.fill("Add January reading-club pack").catch(() => {});
      await sleep(300);
      await shot(page, "19b-commit-message");
    }
    const confirmCommit = page.getByRole("button", { name: /^commit$|^commit & push$|^push$/i }).last();
    if (await confirmCommit.isVisible().catch(() => false)) {
      await confirmCommit.click().catch(() => {});
      await sleep(2500);
      await shot(page, "20-after-commit");
    }
  } else {
    note("git-action-btn-not-visible");
  }

  await gitSnap("after-t3-commit");

  fs.writeFileSync(path.join(OUT, "timings.json"), JSON.stringify(timings, null, 2));
  note("done", JSON.stringify(timings));
  await context.close();
} finally {
  server.proc.kill("SIGTERM");
}
