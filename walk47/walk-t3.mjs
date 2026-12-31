// Round 47 Pass 2 · t3code 0.1.18 side-by-side walk (no account): Lines 14, 17, 21.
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
    {
      cwd: SHOP,
      env: { ...process.env, BROWSER: path.join(DIR, "bin", "xdg-open") },
      stdio: ["ignore", fd, fd],
    },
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

async function probeHealth(port, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/health`);
      if (r.ok) return { up: true, status: r.status, body: (await r.text()).trim() };
    } catch {}
    await sleep(300);
  }
  return { up: false };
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
  return aria;
}

async function clickBtn(page, re, waitMs = 600) {
  const b = page.getByRole("button", { name: re }).first();
  if (!(await b.isVisible().catch(() => false))) return { ok: false, ms: 0 };
  const t0 = performance.now();
  await b.click({ timeout: 5000 });
  if (waitMs > 0) await sleep(waitMs);
  const ms = Math.round(performance.now() - t0);
  note("click", String(re), `${ms}ms`);
  return { ok: true, ms };
}

async function listVisibleButtons(page, label) {
  const btns = await page
    .locator("button:visible, [role=menuitem]:visible, [role=option]:visible, [role=tab]:visible, [role=combobox]:visible")
    .evaluateAll((els) =>
      els.map((el) => ({
        role: el.getAttribute("role") || el.tagName.toLowerCase(),
        text: (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 90),
        aria: (el.getAttribute("aria-label") || el.getAttribute("title") || "").slice(0, 90),
        box: el.getBoundingClientRect().toJSON(),
      })),
    );
  fs.writeFileSync(path.join(OUT, `controls-${label}.json`), JSON.stringify(btns, null, 2));
  note("controls", label, `count=${btns.length}`);
  return btns;
}

const server = startT3Server("run1");
try {
  const ready = await waitForServer(PORT, 25000);
  note("server-ready", ready);
  await sleep(2000);
  const pairUrl = getPairUrl("run1");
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
  await clickBtn(page, /^Start without an agent$/i, 1000);
  await clickBtn(page, /skip|continue without|maybe later|not now|^continue$/i, 600);
  timings.t3_workspace_ms = Math.round(performance.now() - tLaunch);
  await page.keyboard.press("Control+Shift+n");
  await sleep(1000);
  await shot(page, "03-new-thread");

  // =========================================================================
  // LINE 14: Diff scope menu (Changes vs origin/main, Uncommitted, Commits, Tree, Split)
  // =========================================================================
  note("section", "LINE 14: DiffPanel scope menu, uncommitted, commits, split, tree");
  const tDiff = performance.now();
  await page.keyboard.press("Control+d");
  await sleep(1100);
  timings.diff_open_ms = Math.round(performance.now() - tDiff);
  await shot(page, "04-diff-open");

  const tExp = performance.now();
  await page.locator("button[aria-label='Expand all files']").click({ timeout: 5000 });
  await sleep(800);
  timings.diff_expand_all_ms = Math.round(performance.now() - tExp);
  await shot(page, "05-diff-expanded");

  // Open Diff scope menu ("Diff scope: Changes")
  const scopeBtn = page.locator("button[aria-label^='Diff scope:']").first();
  if (await scopeBtn.isVisible().catch(() => false)) {
    await scopeBtn.click();
    await sleep(600);
    await shot(page, "06-diff-scope-menu");
    await listVisibleButtons(page, "06-diff-scope-menu");

    // Pick Uncommitted changes
    const uncomOpt = page.locator("[role=menuitem]:visible, [role=option]:visible, [role=menuitemradio]:visible").filter({ hasText: /uncommitted/i }).first();
    if (await uncomOpt.isVisible().catch(() => false)) {
      const tU = performance.now();
      await uncomOpt.click();
      await sleep(900);
      timings.diff_uncommitted_ms = Math.round(performance.now() - tU);
      await shot(page, "06b-diff-uncommitted");
    } else {
      await page.keyboard.press("Escape");
      await sleep(300);
    }

    // Reopen Diff scope menu, hover/click Commits >, then pick Add spring seed list
    await page.locator("button[aria-label^='Diff scope:']").first().click();
    await sleep(600);
    const commitsSub = page.locator("[role=menuitem]:visible").filter({ hasText: /^Commits/i }).first();
    if (await commitsSub.isVisible().catch(() => false)) {
      await commitsSub.hover();
      await sleep(500);
      await shot(page, "06c-diff-commits-submenu");
      const commitItem = page.locator("[role=menuitem]:visible").filter({ hasText: /Add spring seed list/i }).first();
      if (await commitItem.isVisible().catch(() => false)) {
        const tC = performance.now();
        await commitItem.click();
        await sleep(900);
        timings.diff_commit_ms = Math.round(performance.now() - tC);
        note("diff-commit-picked", "Add spring seed list", `${timings.diff_commit_ms}ms`);
        await shot(page, "06d-diff-commit-selected");
      } else {
        await page.keyboard.press("Escape");
      }
    } else {
      await page.keyboard.press("Escape");
    }

    // Switch back to Changes (whole branch vs origin/main)
    await page.locator("button[aria-label^='Diff scope:']").first().click();
    await sleep(500);
    const changesOpt = page.locator("[role=menuitem]:visible, [role=menuitemradio]:visible").filter({ hasText: /^Changes$/i }).first();
    if (await changesOpt.isVisible().catch(() => false)) {
      await changesOpt.click();
      await sleep(700);
    } else {
      await page.keyboard.press("Escape");
    }
  }

  // Toggle Show file tree (then Hide file tree) and Split diff view
  const treeBtn = page.locator("button[aria-label='Show file tree']").first();
  if (await treeBtn.isVisible().catch(() => false)) {
    await treeBtn.click();
    await sleep(500);
    await shot(page, "06e-diff-file-tree");
    await page.locator("button[aria-label='Hide file tree']").first().click().catch(() => {});
    await sleep(300);
  }
  const splitBtn = page.locator("button[aria-label='Split diff view']").first();
  if (await splitBtn.isVisible().catch(() => false)) {
    await splitBtn.click();
    await sleep(500);
    await shot(page, "06f-diff-split");
  }

  // Close Diff panel so Thread details panel is unobstructed
  await page.keyboard.press("Control+d");
  await sleep(600);

  // =========================================================================
  // LINE 17: Add project scripts, run Check catalog, start Preview server & Stop
  // =========================================================================
  note("section", "LINE 17: Project scripts, terminal drawer, running servers + Stop");

  // Ensure Thread details panel is open so "Add project script" is visible
  const addScriptBtn = page.locator("button[aria-label='Add project script']").first();
  if (!(await addScriptBtn.isVisible().catch(() => false))) {
    await page.locator("button[aria-label='Toggle thread details panel']").first().click();
    await sleep(600);
  }
  await addScriptBtn.click({ timeout: 5000 });
  await sleep(700);
  await shot(page, "07-add-script-dialog");
  await listVisibleButtons(page, "07-add-script-dialog");

  async function fillScriptDialog(nameVal, cmdVal, tag) {
    const dialog = page.locator("[role=dialog]:visible").first();
    const inputs = dialog.locator("input:visible, textarea:visible");
    const count = await inputs.count();
    note("dialog-inputs", tag, count);
    // Log placeholders/labels
    const info = await inputs.evaluateAll((els) =>
      els.map((el) => ({
        tag: el.tagName.toLowerCase(),
        type: el.getAttribute("type") || "",
        ph: el.getAttribute("placeholder") || "",
        id: el.id || "",
        val: el.value || "",
      })),
    );
    note("dialog-fields", tag, JSON.stringify(info));
    if (count >= 1) await inputs.nth(0).fill(nameVal);
    // Find textarea for command, or second text input
    const cmdLoc = dialog.locator("textarea:visible").first();
    if (await cmdLoc.isVisible().catch(() => false)) {
      await cmdLoc.fill(cmdVal);
    } else if (count >= 2) {
      await inputs.nth(1).fill(cmdVal);
    }
    await sleep(300);
    await shot(page, `${tag}-filled`);
    const saveBtn = dialog.getByRole("button", { name: /save action|save script|save|create/i }).first();
    const tS = performance.now();
    await saveBtn.click({ timeout: 5000 });
    await sleep(900);
    const ms = Math.round(performance.now() - tS);
    note("saved-script", nameVal, `${ms}ms`);
    await shot(page, `${tag}-saved`);
    return ms;
  }

  timings.save_check_script_ms = await fillScriptDialog("Check catalog", "sh check.sh", "08-script-check");
  await listVisibleButtons(page, "08-after-first-script");

  // Run "Check catalog"
  const tRunCheck = performance.now();
  await clickBtn(page, /Check catalog/i, 2500);
  timings.run_check_script_ms = Math.round(performance.now() - tRunCheck);
  await shot(page, "09-script-check-ran");
  await listVisibleButtons(page, "09-script-check-ran");

  // Add second script: "Preview server" -> "node server.mjs"
  // Look for script menu dropdown / "+" / "Add action" beside Check catalog
  const scriptMenuBtn = page
    .locator("button[aria-label*='script' i]:visible, button[title*='script' i]:visible, button[aria-label*='action' i]:visible")
    .filter({ hasNotText: /Check catalog/i })
    .first();
  let openedSecond = false;
  if (await scriptMenuBtn.isVisible().catch(() => false)) {
    await scriptMenuBtn.click();
    await sleep(600);
    await shot(page, "10a-script-menu");
    const addItem = page.locator("[role=menuitem]:visible, button:visible").filter({ hasText: /add.*action|add.*script|new.*script/i }).first();
    if (await addItem.isVisible().catch(() => false)) {
      await addItem.click();
      await sleep(700);
      openedSecond = true;
    } else if (await page.locator("[role=dialog]:visible").isVisible().catch(() => false)) {
      openedSecond = true;
    }
  }
  if (!openedSecond) {
    // Try clicking chevron button right after Check catalog
    const chev = page.locator("button[aria-haspopup='menu']:visible").filter({ hasNotText: /Full access|Changes|spring-catalog|shop|Current checkout/i }).first();
    if (await chev.isVisible().catch(() => false)) {
      await chev.click();
      await sleep(600);
      await shot(page, "10a-script-menu-fallback");
      const addItem = page.locator("[role=menuitem]:visible, button:visible").filter({ hasText: /add.*action|add.*script|new/i }).first();
      if (await addItem.isVisible().catch(() => false)) {
        await addItem.click();
        await sleep(700);
        openedSecond = true;
      }
    }
  }

  if (openedSecond && (await page.locator("[role=dialog]:visible").isVisible().catch(() => false))) {
    timings.save_server_script_ms = await fillScriptDialog("Preview server", "node server.mjs", "10-script-server");
    await listVisibleButtons(page, "10-after-second-script");

    // Run "Preview server" (direct button or from script menu)
    const tRunSrv = performance.now();
    let startedSrv = (await clickBtn(page, /Preview server/i, 1200)).ok;
    if (!startedSrv && (await scriptMenuBtn.isVisible().catch(() => false))) {
      await scriptMenuBtn.click();
      await sleep(500);
      const item = page.locator("[role=menuitem]:visible, button:visible").filter({ hasText: /Preview server/i }).first();
      if (await item.isVisible().catch(() => false)) {
        await item.click();
        await sleep(1200);
        startedSrv = true;
      }
    }
    const up = await probeHealth(4173, 10000);
    timings.preview_server_ready_ms = up.up ? Math.round(performance.now() - tRunSrv) : -1;
    note("preview-server-up", JSON.stringify(up));
    await shot(page, "11-server-running");
    await listVisibleButtons(page, "11-server-running");

    // Inspect Running servers panel and click Stop
    const srvToggle = page
      .locator("button:visible")
      .filter({ hasText: /4173|server|port/i })
      .first();
    const srvAria = page
      .locator("button[aria-label*='server' i]:visible, button[title*='server' i]:visible")
      .first();
    if (await srvAria.isVisible().catch(() => false)) {
      await srvAria.click();
      await sleep(700);
      await shot(page, "12-servers-panel");
      await listVisibleButtons(page, "12-servers-panel");
    } else if (await srvToggle.isVisible().catch(() => false)) {
      await srvToggle.click();
      await sleep(700);
      await shot(page, "12-servers-panel");
      await listVisibleButtons(page, "12-servers-panel");
    }

    const tStop = performance.now();
    let stopped = (await clickBtn(page, /^stop$/i, 1200)).ok;
    if (!stopped) {
      const stopAria = page.locator("button[aria-label*='stop' i]:visible, button[title*='stop' i]:visible").first();
      if (await stopAria.isVisible().catch(() => false)) {
        await stopAria.click();
        await sleep(1200);
        stopped = true;
      }
    }
    timings.stop_server_ms = stopped ? Math.round(performance.now() - tStop) : -1;
    const afterStop = await probeHealth(4173, 2500);
    note("preview-server-after-stop", JSON.stringify(afterStop));
    await shot(page, "12b-server-stopped");
  }

  // Close terminal drawer if open
  await page.locator("button[aria-label='Toggle terminal drawer']").first().click().catch(() => {});
  await sleep(500);

  // =========================================================================
  // LINE 21: Put it away, and bring it back (Settle, Settled list, Restore, Snooze, Settings)
  // =========================================================================
  note("section", "LINE 21: Settle 1-click, Settled list, Restore, Settings rules");

  // Click Settle button on the active thread row (seen in 04-diff-open: aria-label="Settle thread")
  const firstThreadRow = page.locator("aside button[aria-label='Settle thread'], button[aria-label='Settle thread']").first();
  if (await firstThreadRow.isVisible().catch(() => false)) {
    const tSettle = performance.now();
    await firstThreadRow.click({ force: true });
    await sleep(900);
    timings.settle_ms = Math.round(performance.now() - tSettle);
    note("settled-1click", `${timings.settle_ms}ms`);
    await shot(page, "15-after-settle");
  } else {
    // Hover over "New thread" in sidebar first so Settle appears
    const row = page.locator("text=New thread").first();
    if (await row.isVisible().catch(() => false)) {
      await row.hover();
      await sleep(400);
      await shot(page, "14b-thread-hover");
      const sb = page.locator("button[aria-label='Settle thread']").first();
      if (await sb.isVisible().catch(() => false)) {
        const tSettle = performance.now();
        await sb.click();
        await sleep(900);
        timings.settle_ms = Math.round(performance.now() - tSettle);
        note("settled-hover-1click", `${timings.settle_ms}ms`);
        await shot(page, "15-after-settle");
      }
    }
  }

  // Open Settled list at bottom-left ("Settled 1")
  const settledRow = page.locator("button:visible, a:visible, [role=button]:visible").filter({ hasText: /^Settled/i }).first();
  if (await settledRow.isVisible().catch(() => false)) {
    const tOpenSettled = performance.now();
    await settledRow.click();
    await sleep(900);
    timings.open_settled_ms = Math.round(performance.now() - tOpenSettled);
    await shot(page, "16-settled-list");
    await listVisibleButtons(page, "16-settled-list");

    // Try restoring / unsettling the settled thread
    const restoreBtn = page
      .locator("button:visible")
      .filter({ hasText: /restore|unsettle|reopen|unarchive/i })
      .first();
    const restoreAria = page
      .locator("button[aria-label*='restore' i]:visible, button[aria-label*='unsettle' i]:visible, button[aria-label*='reopen' i]:visible, button[title*='Restore' i]:visible, button[title*='Unsettle' i]:visible")
      .first();
    if (await restoreBtn.isVisible().catch(() => false)) {
      const tRes = performance.now();
      await restoreBtn.click();
      await sleep(900);
      timings.restore_ms = Math.round(performance.now() - tRes);
      await shot(page, "16b-after-restore");
    } else if (await restoreAria.isVisible().catch(() => false)) {
      const tRes = performance.now();
      await restoreAria.click();
      await sleep(900);
      timings.restore_ms = Math.round(performance.now() - tRes);
      await shot(page, "16b-after-restore");
    } else {
      // Hover or click the settled thread row itself
      const item = page.locator("text=New thread").first();
      if (await item.isVisible().catch(() => false)) {
        await item.hover();
        await sleep(400);
        await shot(page, "16a-settled-hover");
        await item.click();
        await sleep(700);
        await shot(page, "16b-settled-clicked");
      }
    }
  } else {
    note("settled-row-not-found", true);
  }

  // Open Settings to inspect Auto-settle / Auto-archive (7 days / merge) & Worktree rules
  await page.locator("button[aria-label='Settings']").first().click({ timeout: 5000 });
  await sleep(900);
  await shot(page, "17-settings-general");
  await listVisibleButtons(page, "17-settings-general");

  // Scroll General settings & inspect tabs
  await page.mouse.move(760, 460);
  await page.mouse.wheel(0, 700);
  await sleep(500);
  await shot(page, "17b-settings-general-scrolled");

  // Check Threads / Git / Workspaces / Appearance tabs in Settings
  for (const label of ["Threads", "Git", "Workspaces", "Agents", "Projects"]) {
    const t = page.locator("button:visible, a:visible, [role=tab]:visible").filter({ hasText: new RegExp(`^${label}$`, "i") }).first();
    if (await t.isVisible().catch(() => false)) {
      await t.click();
      await sleep(600);
      await shot(page, `17c-settings-${label.toLowerCase()}`);
    }
  }

  fs.writeFileSync(path.join(OUT, "timings.json"), JSON.stringify(timings, null, 2));
  await context.close();
} finally {
  try {
    server.proc.kill("SIGTERM");
  } catch {}
}
