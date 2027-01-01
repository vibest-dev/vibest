// Round 55 · t3code 0.1.18, no account. Lines 2 (start choices), 3 (own copy), 16 (find a line).
import { chromium } from "playwright-core";
import childProcess from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const OUT = process.env.OUT;
const DIR = process.env.RUNNER_TEMP;
const SHOP = path.join(process.env.HOME, "shop");
const PROFILE = path.join(DIR, "chrome-profile");
const PORT = 3773;

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(PROFILE, { recursive: true });

const timings = {};
const tStart = performance.now();
const now = () => Math.round(performance.now() - tStart);
const note = (...a) => {
  const line = `${now()} ${a.join(" ")}`;
  console.log(line);
  fs.appendFileSync(path.join(OUT, "steps.txt"), line + "\n");
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startT3Server(tag) {
  const logPath = path.join(OUT, `t3-server-${tag}.log`);
  const fd = fs.openSync(logPath, "w");
  const proc = childProcess.spawn(
    "t3",
    ["--port", String(PORT), "--auto-bootstrap-project-from-cwd", "."],
    { cwd: SHOP, env: { ...process.env, BROWSER: path.join(DIR, "bin", "xdg-open") }, stdio: ["ignore", fd, fd] },
  );
  return { proc, logPath };
}

async function waitForServer(port, timeoutMs = 25000) {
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
  const pairOut = childProcess.spawnSync("t3", ["pair"], { cwd: SHOP, encoding: "utf8", timeout: 12000 });
  const combined = [
    pairOut.stdout || "",
    pairOut.stderr || "",
    fs.existsSync(path.join(DIR, "url")) ? fs.readFileSync(path.join(DIR, "url"), "utf8") : "",
    fs.existsSync(path.join(OUT, `t3-server-${tag}.log`))
      ? fs.readFileSync(path.join(OUT, `t3-server-${tag}.log`), "utf8")
      : "",
  ].join("\n").replace(/\x1b\[[0-9;]*m/g, "");
  fs.writeFileSync(path.join(OUT, `pair-${tag}.txt`), combined);
  const urls = combined.match(/https?:\/\/(?:127\.0\.0\.1|localhost):\d+[^\s\x1b"']*/g) || [];
  return urls.sort((a, b) => b.length - a.length)[0] || null;
}

async function shot(page, name) {
  const png = await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  await sharp(png).resize(960).jpeg({ quality: 80 }).toFile(path.join(OUT, `${name}.jpg`));
  let aria = "";
  try {
    aria = await page.locator("body").ariaSnapshot({ timeout: 5000 });
  } catch (e) {
    aria = `(aria error: ${e.message})`;
  }
  fs.writeFileSync(path.join(OUT, `${name}.txt`), aria);
  note("shot", name);
  return aria;
}

async function controls(page, label) {
  const btns = await page
    .locator("button:visible, [role=menuitem]:visible, [role=option]:visible, [role=tab]:visible, [role=combobox]:visible, [role=radio]:visible")
    .evaluateAll((els) =>
      els.map((el) => ({
        role: el.getAttribute("role") || el.tagName.toLowerCase(),
        text: (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 100),
        aria: (el.getAttribute("aria-label") || el.getAttribute("title") || "").slice(0, 100),
      })),
    );
  fs.writeFileSync(path.join(OUT, `controls-${label}.json`), JSON.stringify(btns, null, 2));
  note("controls", label, `count=${btns.length}`);
  return btns;
}

async function clickNamed(page, re, label) {
  const t0 = performance.now();
  const loc = page
    .locator("button:visible, [role=menuitem]:visible, [role=option]:visible, [role=tab]:visible, [role=combobox]:visible")
    .filter({ hasText: re })
    .first();
  const aria = page.locator(`button[aria-label]:visible`).filter({ hasText: re }).first();
  const byAria = page.getByRole("button", { name: re }).first();
  for (const cand of [byAria, loc]) {
    if (await cand.isVisible().catch(() => false)) {
      await cand.click({ timeout: 4000 });
      const ms = Math.round(performance.now() - t0);
      note("click", label, `${ms}ms`);
      return ms;
    }
  }
  note("miss", label);
  return null;
}

const server = startT3Server("run1");
let context;
try {
  const ready = await waitForServer(PORT, 30000);
  note("server-ready", ready);
  await sleep(1500);
  const pairUrl = getPairUrl("run1");
  if (!pairUrl) throw new Error("No local pairing URL from t3");
  note("pair", pairUrl.slice(0, 80));

  const tLaunch = performance.now();
  context = await chromium.launchPersistentContext(PROFILE, {
    channel: "chrome",
    viewport: { width: 1280, height: 800 },
    recordVideo: { dir: OUT, size: { width: 1280, height: 800 } },
  });
  const page = context.pages()[0] || (await context.newPage());
  await page.goto(pairUrl, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /Start without an agent/i }).waitFor({ state: "visible", timeout: 20000 });
  timings.welcome_ms = Math.round(performance.now() - tLaunch);
  await shot(page, "01-welcome");
  await clickNamed(page, /^Start without an agent$/i, "start-without");
  await sleep(800);
  await clickNamed(page, /skip|continue without|maybe later|not now/i, "skip");
  await sleep(600);
  await shot(page, "02-workspace");
  await controls(page, "02-workspace");

  // Line 2: the choices under a new thread.
  note("section", "LINE 2");
  const tNew = performance.now();
  await page.keyboard.press("Control+Shift+n");
  await sleep(900);
  timings.new_thread_ms = Math.round(performance.now() - tNew);
  await shot(page, "03-new-thread");
  await controls(page, "03-new-thread");

  const picker = page.locator("button:visible").filter({ hasText: /model|provider|effort|permission|claude|codex|agent/i }).first();
  const pickerAria = page.locator("button[aria-label*='model' i], button[aria-label*='provider' i], button[aria-label*='Model' i]").first();
  const tPick = performance.now();
  if (await pickerAria.isVisible().catch(() => false)) {
    await pickerAria.click();
  } else if (await picker.isVisible().catch(() => false)) {
    await picker.click();
  } else {
    // The picker sits under the composer; try the last small buttons in the composer row by opening any combobox.
    const combo = page.locator("[role=combobox]:visible, button[aria-haspopup]:visible").first();
    if (await combo.isVisible().catch(() => false)) await combo.click();
  }
  await sleep(700);
  timings.picker_ms = Math.round(performance.now() - tPick);
  await shot(page, "04-picker");
  await controls(page, "04-picker");
  await page.keyboard.press("Escape");
  await sleep(300);

  // Line 3: own copy / worktree, from the composer, not from a model.
  note("section", "LINE 3");
  const tWt = performance.now();
  const wt = page.locator("button:visible").filter({ hasText: /worktree|workspace|branch/i }).first();
  const wtAria = page.locator("button[aria-label*='worktree' i], button[aria-label*='Workspace' i], button[aria-label*='branch' i]").first();
  if (await wtAria.isVisible().catch(() => false)) await wtAria.click();
  else if (await wt.isVisible().catch(() => false)) await wt.click();
  else note("miss", "worktree-button");
  await sleep(700);
  timings.worktree_ms = Math.round(performance.now() - tWt);
  await shot(page, "05-worktree");
  await controls(page, "05-worktree");
  const neu = page.locator("[role=menuitem]:visible, button:visible").filter({ hasText: /new worktree/i }).first();
  if (await neu.isVisible().catch(() => false)) {
    await neu.click();
    await sleep(800);
    timings.worktree_new_ms = Math.round(performance.now() - tWt);
    await shot(page, "05b-worktree-new");
    await controls(page, "05b-worktree-new");
  }
  await page.keyboard.press("Escape");
  await sleep(200);

  // Line 16: by name, then by words, then the line.
  note("section", "LINE 16");
  const tName = performance.now();
  await page.keyboard.press("Control+p");
  await sleep(500);
  await page.keyboard.type("hours", { delay: 20 });
  await sleep(600);
  timings.name_ms = Math.round(performance.now() - tName);
  await shot(page, "06-by-name");
  await controls(page, "06-by-name");
  await page.keyboard.press("Enter");
  await sleep(700);
  timings.name_open_ms = Math.round(performance.now() - tName);
  await shot(page, "06b-hours-open");

  const tWords = performance.now();
  await page.keyboard.press("Control+Shift+f");
  await sleep(500);
  await page.keyboard.type("Saturday counter", { delay: 15 });
  await sleep(800);
  timings.words_ms = Math.round(performance.now() - tWords);
  await shot(page, "07-by-words");
  await controls(page, "07-by-words");
  await page.keyboard.press("Enter");
  await sleep(700);
  timings.words_open_ms = Math.round(performance.now() - tWords);
  await shot(page, "07b-line");
  await controls(page, "07b-line");

  const editor = page.locator("button:visible, [role=menuitem]:visible").filter({ hasText: /open in|editor/i }).first();
  note("editor-visible", await editor.isVisible().catch(() => false));

  fs.writeFileSync(path.join(OUT, "timings.json"), JSON.stringify(timings, null, 2));
  await context.close();
  context = null;
} finally {
  try { if (context) await context.close(); } catch {}
  try { server.proc.kill("SIGTERM"); } catch {}
}
