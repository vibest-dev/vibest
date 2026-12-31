// Round 47 · t3code 0.1.18 side-by-side walk (no account): Lines 14, 17, 21.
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
const notes = [];
const tStart = performance.now();
const now = () => Math.round(performance.now() - tStart);
const note = (...a) => {
  const line = `${now()} ${a.join(" ")}`;
  console.log(line);
  notes.push(line);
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
      if (r.ok) {
        const txt = await r.text();
        return { up: true, status: r.status, body: txt.trim() };
      }
    } catch {}
    await sleep(300);
  }
  return { up: false };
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
  return aria;
}

async function clickBtn(page, re, waitMs = 600) {
  const b = page.getByRole("button", { name: re }).first();
  if (!(await b.isVisible().catch(() => false))) return { ok: false, ms: 0 };
  const t0 = performance.now();
  await b.click({ timeout: 4000 });
  if (waitMs > 0) await sleep(waitMs);
  const ms = Math.round(performance.now() - t0);
  note("click", String(re), `${ms}ms`);
  return { ok: true, ms };
}

async function listVisibleButtons(page, label) {
  const btns = await page.locator("button:visible, [role=menuitem]:visible, [role=tab]:visible, [role=combobox]:visible").evaluateAll((els) =>
    els.map((el) => ({
      role: el.getAttribute("role") || el.tagName.toLowerCase(),
      text: (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 80),
      aria: (el.getAttribute("aria-label") || el.getAttribute("title") || "").slice(0, 80),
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
  await sleep(1000);
  await shot(page, "03-new-thread");
  await listVisibleButtons(page, "03-new-thread");

  // =========================================================================
  // LINE 14: See what changed (uncommitted, branch, commits, expand all)
  // =========================================================================
  note("section", "LINE 14: diff panel, expand all, branch vs uncommitted vs commits");

  const tDiffOpen = performance.now();
  await page.keyboard.press("Control+d");
  await sleep(1200);
  timings.diff_open_ms = Math.round(performance.now() - tDiffOpen);
  await shot(page, "04-diff-open");
  const diffCtrls = await listVisibleButtons(page, "04-diff-open");

  // Click Expand all files if present
  const tExp = performance.now();
  let expRes = await clickBtn(page, /expand all/i, 900);
  if (!expRes.ok) {
    // Try icon button with title/aria-label matching expand
    const expLoc = page.locator("button[title*='Expand' i], button[aria-label*='Expand' i]").first();
    if (await expLoc.isVisible().catch(() => false)) {
      await expLoc.click();
      await sleep(900);
      expRes = { ok: true, ms: Math.round(performance.now() - tExp) };
      note("click-expand-icon", `${expRes.ms}ms`);
    }
  }
  timings.diff_expand_all_ms = expRes.ok ? expRes.ms : -1;
  await shot(page, "05-diff-expanded");

  // Scroll diff panel down to verify scanning multiple files in one pass
  await page.mouse.move(960, 420);
  await page.mouse.wheel(0, 700);
  await sleep(500);
  await shot(page, "05b-diff-scrolled");
  await page.mouse.wheel(0, -700);
  await sleep(300);

  // Open diff scope selector (Uncommitted / Branch / Commits)
  const scopeBtn = page
    .locator("button:visible, [role=combobox]:visible")
    .filter({ hasText: /uncommitted|working|branch|all changes|changes|commit|main|spring-catalog/i })
    .filter({ hasNotText: /^commit$/i })
    .first();
  if (await scopeBtn.isVisible().catch(() => false)) {
    const scopeLabel = (await scopeBtn.innerText()).replace(/\s+/g, " ").trim();
    note("diff-scope-button", scopeLabel);
    await scopeBtn.click();
    await sleep(700);
    await shot(page, "06-diff-scope-menu");
    await listVisibleButtons(page, "06-diff-scope-menu");

    // Pick Branch / All branch changes option if present
    const branchOpt = page
      .locator("[role=menuitem]:visible, [role=option]:visible, button:visible")
      .filter({ hasText: /branch|all changes|vs main|spring-catalog/i })
      .first();
    if (await branchOpt.isVisible().catch(() => false)) {
      const optTxt = (await branchOpt.innerText()).replace(/\s+/g, " ").trim();
      const tBr = performance.now();
      await branchOpt.click();
      await sleep(1000);
      timings.diff_branch_ms = Math.round(performance.now() - tBr);
      note("diff-scope-picked-branch", optTxt, `${timings.diff_branch_ms}ms`);
      await shot(page, "06b-diff-branch");
      await clickBtn(page, /expand all/i, 800);
      await shot(page, "06c-diff-branch-expanded");
    } else {
      await page.keyboard.press("Escape");
      await sleep(300);
    }

    // Re-open scope selector to try selecting an individual commit if listed
    if (await scopeBtn.isVisible().catch(() => false)) {
      await scopeBtn.click();
      await sleep(600);
      const commitOpt = page
        .locator("[role=menuitem]:visible, [role=option]:visible, button:visible")
        .filter({ hasText: /Add spring seed list|Update delivery zones/i })
        .first();
      if (await commitOpt.isVisible().catch(() => false)) {
        const cTxt = (await commitOpt.innerText()).replace(/\s+/g, " ").trim();
        const tCm = performance.now();
        await commitOpt.click();
        await sleep(900);
        timings.diff_commit_ms = Math.round(performance.now() - tCm);
        note("diff-scope-picked-commit", cTxt, `${timings.diff_commit_ms}ms`);
        await shot(page, "06d-diff-commit");
      } else {
        await page.keyboard.press("Escape");
        await sleep(300);
      }
    }
  } else {
    note("diff-scope-button-not-found", JSON.stringify(diffCtrls.filter((c) => c.box.x > 600).map((c) => c.text || c.aria)));
  }

  // Close diff panel
  await page.keyboard.press("Control+d");
  await sleep(600);

  // =========================================================================
  // LINE 17: Run the project (saved project scripts, terminal drawer, servers)
  // =========================================================================
  note("section", "LINE 17: Add project scripts, run check & preview server, Stop server");

  async function openAddScriptForm(tag) {
    // Try direct button "Add project script" / "Add script" / "Run" / "Actions"
    const direct = page
      .locator("button:visible")
      .filter({ hasText: /add.*script|add action|run|actions|scripts/i })
      .first();
    const ariaAdd = page
      .locator("button[aria-label*='script' i]:visible, button[title*='script' i]:visible, button[aria-label*='Run' i]:visible, button[title*='Run' i]:visible")
      .first();
    let opened = false;
    if (await ariaAdd.isVisible().catch(() => false)) {
      await ariaAdd.click();
      await sleep(700);
      opened = true;
    } else if (await direct.isVisible().catch(() => false)) {
      await direct.click();
      await sleep(700);
      opened = true;
    }
    if (opened) {
      // Check if a menu opened with "Add project script" / "Add action"
      const menuAdd = page
        .locator("[role=menuitem]:visible, button:visible")
        .filter({ hasText: /add.*script|add.*action|new script|new action/i })
        .first();
      if (await menuAdd.isVisible().catch(() => false)) {
        await menuAdd.click();
        await sleep(700);
      }
    }
    await shot(page, tag);
    return await page.locator("input:visible, textarea:visible").count();
  }

  const formInputs1 = await openAddScriptForm("07-add-script-dialog");
  await listVisibleButtons(page, "07-add-script-dialog");
  note("script-form-inputs", formInputs1);

  async function fillAndSaveScript(nameVal, cmdVal, shotTag) {
    const dialog = page.locator("[role=dialog]:visible").first();
    const scope = (await dialog.isVisible().catch(() => false)) ? dialog : page;
    const nameInput = scope
      .locator("input[placeholder*='name' i]:visible, input[placeholder*='label' i]:visible, input[id*='name' i]:visible, input[type='text']:visible, input:not([type]):visible")
      .first();
    const cmdInput = scope
      .locator("textarea:visible, input[placeholder*='command' i]:visible, input[placeholder*='npm' i]:visible, input[placeholder*='script' i]:visible")
      .first();
    if (await nameInput.isVisible().catch(() => false)) {
      await nameInput.fill(nameVal);
      await sleep(200);
    }
    if (await cmdInput.isVisible().catch(() => false)) {
      await cmdInput.fill(cmdVal);
      await sleep(200);
    }
    await shot(page, `${shotTag}-filled`);
    const saveRes = await clickBtn(page, /save action|save script|save|create/i, 900);
    note("save-script", nameVal, saveRes.ok ? `${saveRes.ms}ms` : "not-found");
    await shot(page, `${shotTag}-saved`);
    return saveRes.ok;
  }

  if (formInputs1 > 0) {
    await fillAndSaveScript("Check catalog", "sh check.sh", "08-script-check");

    // Click "Check catalog" to run it in the terminal drawer
    const tRun1 = performance.now();
    const runCheck = await clickBtn(page, /Check catalog/i, 2200);
    timings.run_check_script_ms = runCheck.ok ? Math.round(performance.now() - tRun1) : -1;
    await shot(page, "09-script-check-ran");

    // Add second project script: Preview server
    const formInputs2 = await openAddScriptForm("10-add-server-dialog");
    if (formInputs2 > 0) {
      await fillAndSaveScript("Preview server", "node server.mjs", "10-script-server");

      // Run "Preview server"
      const tRunSrv = performance.now();
      let ranSrv = await clickBtn(page, /Preview server/i, 1200);
      if (!ranSrv.ok) {
        // Maybe scripts are in a dropdown next to the default script
        const chev = page.locator("button[aria-label*='script' i]:visible, button[title*='script' i]:visible, button[aria-haspopup='menu']:visible").filter({ hasText: /Check catalog|Run|Actions/i }).first();
        if (await chev.isVisible().catch(() => false)) {
          await chev.click();
          await sleep(500);
          await shot(page, "10b-script-dropdown");
          const item = page.locator("[role=menuitem]:visible, button:visible").filter({ hasText: /Preview server/i }).first();
          if (await item.isVisible().catch(() => false)) {
            await item.click();
            await sleep(1200);
            ranSrv = { ok: true, ms: Math.round(performance.now() - tRunSrv) };
          }
        }
      }
      const healthUp = await probeHealth(4173, 8000);
      timings.preview_server_ready_ms = healthUp.up ? Math.round(performance.now() - tRunSrv) : -1;
      note("preview-server-health-up", JSON.stringify(healthUp));
      await shot(page, "11-server-running");
      await listVisibleButtons(page, "11-server-running");

      // Look for Running servers panel / button and click Stop
      const srvBtn = page
        .locator("button:visible")
        .filter({ hasText: /server|4173|running|port/i })
        .first();
      const srvAria = page
        .locator("button[aria-label*='server' i]:visible, button[title*='server' i]:visible")
        .first();
      if (await srvAria.isVisible().catch(() => false)) {
        await srvAria.click();
        await sleep(700);
        await shot(page, "12-servers-panel");
      } else if (await srvBtn.isVisible().catch(() => false)) {
        await srvBtn.click();
        await sleep(700);
        await shot(page, "12-servers-panel");
      }

      const stopRes = await clickBtn(page, /^stop$/i, 1200);
      if (!stopRes.ok) {
        const stopIcon = page.locator("button[aria-label*='stop' i]:visible, button[title*='stop' i]:visible").first();
        if (await stopIcon.isVisible().catch(() => false)) {
          await stopIcon.click();
          await sleep(1200);
          note("click-stop-server-icon", "ok");
        }
      }
      const healthAfterStop = await probeHealth(4173, 2500);
      note("preview-server-health-after-stop", JSON.stringify(healthAfterStop));
      await shot(page, "12b-server-stopped");
    }
  } else {
    // Fallback: toggle terminal drawer with Ctrl+J and inspect
    await page.keyboard.press("Control+j");
    await sleep(900);
    await shot(page, "08-terminal-fallback");
    await listVisibleButtons(page, "08-terminal-fallback");
  }

  // =========================================================================
  // LINE 21: Put it away, and bring it back (Settle/Archive, Restore, Settings)
  // =========================================================================
  note("section", "LINE 21: Settle/Archive thread, view settled, restore, settings");

  // Type a draft in Thread 1 so we can see its title/draft survival
  const composer = page.locator("[contenteditable='true']:visible, textarea:visible").last();
  if (await composer.isVisible().catch(() => false)) {
    await composer.click();
    await page.keyboard.type("Double check Sungold tomato packet price before printing", { delay: 15 });
    await sleep(500);
  }
  await shot(page, "14-thread1-draft");

  // Create Thread 2
  await page.keyboard.press("Control+Shift+n");
  await sleep(900);
  const composer2 = page.locator("[contenteditable='true']:visible, textarea:visible").last();
  if (await composer2.isVisible().catch(() => false)) {
    await composer2.click();
    await page.keyboard.type("Check Zone B Saturday pickup time", { delay: 15 });
    await sleep(500);
  }
  await shot(page, "14b-two-threads");
  await listVisibleButtons(page, "14b-two-threads");

  // Inspect sidebar thread rows & hover/right-click Thread 1 to Settle/Archive
  const sidebarThreads = await page.locator("aside a:visible, aside button:visible, nav a:visible, nav button:visible").evaluateAll((els) =>
    els.map((el) => ({
      tag: el.tagName.toLowerCase(),
      text: (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 80),
      aria: (el.getAttribute("aria-label") || el.getAttribute("title") || "").slice(0, 80),
      box: el.getBoundingClientRect().toJSON(),
    })),
  );
  fs.writeFileSync(path.join(OUT, "sidebar-rows.json"), JSON.stringify(sidebarThreads, null, 2));

  // Find a thread row in sidebar (x < 300, y > 100 and < 680)
  const threadRow = page
    .locator("aside [data-thread-id], aside a, aside [role='button'], nav a, nav [role='button']")
    .filter({ hasText: /New thread|Double check|Sungold|spring-catalog|shop/i })
    .first();
  if (await threadRow.isVisible().catch(() => false)) {
    const box = await threadRow.boundingBox();
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await sleep(500);
      await shot(page, "15-thread-hover");
      // Try right-click menu as well
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
      await sleep(600);
      await shot(page, "15b-thread-context-menu");

      const settleOpt = page
        .locator("[role=menuitem]:visible, button:visible")
        .filter({ hasText: /settle|archive/i })
        .first();
      if (await settleOpt.isVisible().catch(() => false)) {
        const sLabel = (await settleOpt.innerText()).replace(/\s+/g, " ").trim();
        const tSettle = performance.now();
        await settleOpt.click();
        await sleep(900);
        timings.settle_ms = Math.round(performance.now() - tSettle);
        note("settled-thread", sLabel, `${timings.settle_ms}ms`);
        await shot(page, "15c-after-settle");
      } else {
        await page.keyboard.press("Escape");
        await sleep(300);
        // Hover and click inline settle/archive icon button
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await sleep(400);
        const inlineSettle = page
          .locator("button[aria-label*='settle' i]:visible, button[title*='settle' i]:visible, button[aria-label*='archive' i]:visible, button[title*='archive' i]:visible")
          .first();
        if (await inlineSettle.isVisible().catch(() => false)) {
          const tSettle = performance.now();
          await inlineSettle.click();
          await sleep(900);
          timings.settle_ms = Math.round(performance.now() - tSettle);
          note("settled-thread-inline", `${timings.settle_ms}ms`);
          await shot(page, "15c-after-settle");
        }
      }
    }
  }

  // Look for Settled / Archived view in sidebar
  const settledToggle = page
    .locator("button:visible, a:visible")
    .filter({ hasText: /settled|archived|show settled|show archived/i })
    .first();
  if (await settledToggle.isVisible().catch(() => false)) {
    await settledToggle.click();
    await sleep(800);
    await shot(page, "16-settled-list");
  }

  // Open Settings to check auto-archive (7 days / merge) & worktree cleanup rules
  const settingsRes = await clickBtn(page, /settings/i, 900);
  if (!settingsRes.ok) {
    await page.keyboard.press("Control+,");
    await sleep(900);
  }
  await shot(page, "17-settings-top");
  await listVisibleButtons(page, "17-settings");
  // Scroll Settings to see archive/settle & worktree rules
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, 700);
  await sleep(500);
  await shot(page, "17b-settings-mid");
  await page.mouse.wheel(0, 700);
  await sleep(500);
  await shot(page, "17c-settings-bottom");

  // Also check General / Threads / Workspaces tabs inside Settings if any
  for (const tabRe of [/general|threads|sidebar/i, /git|worktree|workspace/i]) {
    const tabBtn = page.locator("button:visible, a:visible, [role=tab]:visible").filter({ hasText: tabRe }).first();
    if (await tabBtn.isVisible().catch(() => false)) {
      const label = (await tabBtn.innerText()).replace(/\s+/g, " ").trim().replace(/[^a-z0-9]+/gi, "-").toLowerCase();
      await tabBtn.click();
      await sleep(600);
      await shot(page, `17d-settings-${label}`);
    }
  }

  fs.writeFileSync(path.join(OUT, "timings.json"), JSON.stringify(timings, null, 2));
  await context.close();
} finally {
  try {
    server.proc.kill("SIGTERM");
  } catch {}
}
