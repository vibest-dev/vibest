import type { Box, Side } from "./graph"

export type Harness = "claude" | "pi" | "opencode" | "grok" | "agy"

export type Kind = "you" | "tool" | "out" | "msg" | "text"

export interface Moment {
  readonly beat: number
  readonly at: number
}

export interface Row extends Moment {
  readonly text: string
  readonly kind: Kind
  readonly delay: number
}

export interface Pane extends Moment {
  readonly id: string
  readonly title: string
  readonly harness: Harness
  readonly size: "lead" | "pane" | "tile"
  readonly wide: Box
  readonly narrow?: Box
  readonly rows: readonly Row[]
}

export interface Edge extends Moment {
  readonly from: string
  readonly to: string
  readonly kind: "thread" | "link"
  readonly pulse: "forward" | "back" | "both" | "none"
  readonly sides?: readonly [Side, Side]
}

export interface Floor extends Moment {
  readonly name: string
  readonly role: string
  readonly x: number
  readonly y: number
}

export interface Hand {
  readonly from: string
  readonly to: string
}

export const harnessName: Record<Harness, string> = {
  claude: "Claude Code",
  pi: "Pi",
  opencode: "OpenCode",
  grok: "Grok Build",
  agy: "Antigravity",
}

const row = (text: string, kind: Kind, beat: number, at: number, delay = 0): Row => ({ text, kind, beat, at, delay })

const later = (text: string, kind: Kind): Row => row(text, kind, 2, 0)

const tile = (id: string, title: string, harness: Harness, x: number, y: number, rows: readonly Row[]): Pane => ({
  id,
  title,
  harness,
  size: "tile",
  beat: 2,
  at: 0,
  wide: { x, y, w: 160, h: 92 },
  rows,
})

const ids = {
  lead: "ses_daeac45d8ffeXzTYqyrEmyVyFu",
  plan: "ses_daeac493affemhgSMucKBJ10QE",
  build: "ses_daeac4b12ffeKlT4q14fBRFHCX",
  review: "ses_daeac4e38ffeIpC3TTm5T09t7S",
  alerts: "ses_daeac5218ffeQm7cWkPo2LtHzA",
  alertsReview: "ses_daeac556cffeA1JdJdPIfbZcpc",
  tiles: "ses_daeac5c50ffeTr8sNyhD4eKqWb",
  search: "ses_daeac5e21ffeGx2pLmVb9uRcYo",
}

const from = (title: string, id: string) => `Message from @General · ${title} (${id.slice(0, 16)}…)`

export const world = { w: 3160, h: 1520 }

export const panes: readonly Pane[] = [
  {
    id: "lead",
    title: "tidepool",
    harness: "claude",
    size: "lead",
    beat: 0,
    at: 0,
    wide: { x: 920, y: 30, w: 560, h: 430 },
    narrow: { x: 920, y: 30, w: 560, h: 440 },
    rows: [
      row(
        "> Ship tide alerts: a surge forecast, push notices, an alerts page, the station map, docs and a release. Split it up and review it.",
        "you",
        0,
        0.3,
      ),
      row("⏺ One team per part. Push notices first: plan, build and review, linked as a chain.", "text", 0, 1.3),
      row(`⏺ Bash(vibest run --harness pi --title "Push plan" -- '…')`, "tool", 0, 2.1),
      row(`  ⎿ {"sessionId":"${ids.plan.slice(0, 16)}…",…}`, "out", 0, 2.4),
      row(`⏺ Bash(vibest run --harness claude --title "Push build" -- '…')`, "tool", 0, 3),
      row(`  ⎿ {"sessionId":"${ids.build.slice(0, 16)}…",…}`, "out", 0, 3.3),
      row(`⏺ Bash(vibest run --harness opencode --title "Push review" -- '…')`, "tool", 0, 3.9),
      row(`  ⎿ {"sessionId":"${ids.review.slice(0, 16)}…",…}`, "out", 0, 4.2),
      row("⏺ Bash(vibest session link --chain ses_daeac493 ses_daeac4b1 ses_daeac4e3)", "tool", 0, 4.9),
      row('  ⎿ {"edges":[…]}', "out", 0, 5.2),
      row(`⏺ Bash(vibest send ${ids.plan.slice(0, 12)} -- 'Go: plan push notices for surge forecasts.')`, "tool", 1, 0),
      row(`  ⎿ {"sessionId":"${ids.plan.slice(0, 16)}…"}`, "out", 1, 0, 0.4),
      row(`❯ ${from("Push review", ids.review)}`, "msg", 1, 4),
      row("  Push notices reviewed and approved. Ready to merge.", "msg", 1, 4, 0.2),
      row("⏺ One of seven teams reported: push notices.", "text", 1, 4, 0.9),
      later("⏺ Bash(vibest session link ses_daeac4e3 ses_daeac5f1 ses_daeac8a2)", "tool"),
      later('  ⎿ {"edges":[…]}', "out"),
      later("⏺ Linked the teams that share work, across both environments.", "text"),
    ],
  },
  {
    id: "plan",
    title: "Push plan",
    harness: "pi",
    size: "pane",
    beat: 0,
    at: 2.5,
    wide: { x: 760, y: 560, w: 260, h: 200 },
    narrow: { x: 920, y: 560, w: 170, h: 190 },
    rows: [
      row("Ready. Waiting for my go.", "text", 0, 2.9),
      row(from("tidepool", ids.lead), "msg", 1, 1),
      row("Go: plan push notices for surge forecasts.", "msg", 1, 1, 0.2),
      row("Wrote docs/push-plan.md: three surge levels.", "text", 1, 1, 0.6),
      row(`$ vibest send ${ids.build.slice(0, 12)} -- 'Plan ready.'`, "tool", 1, 1, 0.9),
      row(`{"sessionId":"${ids.build.slice(0, 16)}…"}`, "out", 1, 1, 1.1),
    ],
  },
  {
    id: "build",
    title: "Push build",
    harness: "claude",
    size: "pane",
    beat: 0,
    at: 3.4,
    wide: { x: 1070, y: 560, w: 260, h: 200 },
    narrow: { x: 1115, y: 560, w: 170, h: 190 },
    rows: [
      row("⏺ Ready. Waiting for the plan.", "text", 0, 3.8),
      row(`❯ ${from("Push plan", ids.plan)}`, "msg", 1, 2),
      row("  Plan ready: docs/push-plan.md.", "msg", 1, 2, 0.2),
      row("⏺ notify.ts sends the notices; 9 of 9 tests pass.", "text", 1, 2, 0.6),
      row(`⏺ Bash(vibest send ${ids.review.slice(0, 12)} -- 'Built.')`, "tool", 1, 2, 0.9),
    ],
  },
  {
    id: "review",
    title: "Push review",
    harness: "opencode",
    size: "pane",
    beat: 0,
    at: 4.3,
    wide: { x: 1380, y: 560, w: 260, h: 200 },
    narrow: { x: 1310, y: 560, w: 170, h: 190 },
    rows: [
      row("Ready. Waiting for the build.", "text", 0, 4.7),
      row(from("Push build", ids.build), "msg", 1, 3),
      row("Built: src/alerts/notify.ts, 9 tests pass.", "msg", 1, 3, 0.2),
      row("Approved.", "text", 1, 3, 0.6),
      row(`$ vibest send ${ids.lead.slice(0, 12)} -- 'Push notices reviewed.'`, "tool", 1, 3, 0.9),
    ],
  },
  {
    id: "alerts",
    title: "Alerts page",
    harness: "grok",
    size: "pane",
    beat: 2,
    at: 0,
    wide: { x: 150, y: 560, w: 250, h: 180 },
    rows: [
      later("◆ Ran vibest send ses_daeac556 -- 'Draft: web/alerts.tsx.'", "tool"),
      later(`❯ ${from("Alerts review", ids.alertsReview)}`, "msg"),
      later("  Show the level as text, not only a colour.", "msg"),
      later("◆ Ran vibest send ses_daeac556 -- 'Fixed: level as text.'", "tool"),
    ],
  },
  {
    id: "alertsReview",
    title: "Alerts review",
    harness: "claude",
    size: "pane",
    beat: 2,
    at: 0,
    wide: { x: 450, y: 560, w: 250, h: 180 },
    rows: [
      later(`❯ ${from("Alerts page", ids.alerts)}`, "msg"),
      later("  Fixed: level as text.", "msg"),
      later("⏺ The alerts page is reviewed. Ready to merge.", "text"),
    ],
  },
  {
    id: "docs",
    title: "Docs",
    harness: "pi",
    size: "pane",
    beat: 2,
    at: 0,
    wide: { x: 1900, y: 560, w: 250, h: 180 },
    rows: [
      later(`$ vibest run --harness claude --title "Alerts guide" -- '…'`, "tool"),
      later(`$ vibest run --harness agy --title "API reference" -- '…'`, "tool"),
      later(`$ vibest run --harness opencode --title "Push setup" -- '…'`, "tool"),
      later(`$ vibest run --harness grok --title "Quiet hours" -- '…'`, "tool"),
    ],
  },
  tile("guide", "Alerts guide", "claude", 1740, 850, [later("⏺ Wrote docs/alerts.md.", "text")]),
  tile("reference", "API reference", "agy", 1920, 850, [later("Created docs/api/surge.md", "text")]),
  tile("setup", "Push setup", "opencode", 2100, 850, [later("Wrote docs/push-setup.md", "text")]),
  tile("quiet", "Quiet hours", "grok", 2280, 850, [later("◆ Ran bun test docs", "tool")]),
  tile("tiles", "Map tiles", "grok", 1120, 890, [later("◆ Tiles at /tiles/{z}/{x}/{y}.png", "text")]),
  tile("markers", "Station markers", "agy", 1345, 1050, [later(`> ${from("Map tiles", ids.tiles)}`, "msg")]),
  tile("search", "Map search", "pi", 1265, 1295, [later("$ vibest send ses_daeac5e2 -- 'Ids match.'", "tool")]),
  tile("offline", "Offline map", "opencode", 975, 1295, [later(from("Map search", ids.search), "msg")]),
  tile("tests", "Map tests", "claude", 895, 1050, [later("⏺ 14 tests pass.", "text")]),
  tile("changelog", "Changelog", "agy", 60, 1120, [later("Created CHANGELOG entry", "text")]),
  tile("bump", "Version bump", "opencode", 245, 1120, [later("2.4.0", "text")]),
  tile("package", "Package", "grok", 430, 1120, [later("◆ Ran bun run pack", "tool")]),
  tile("check", "Release check", "pi", 615, 1120, [later("Installs cleanly.", "text")]),
  {
    id: "surge",
    title: "Surge forecast",
    harness: "claude",
    size: "pane",
    beat: 2,
    at: 0,
    wide: { x: 2600, y: 530, w: 250, h: 150 },
    rows: [
      later("⏺ Model trained, backtested, served.", "text"),
      later("⏺ Bash(vibest run --harness grok -- '…')", "tool"),
    ],
  },
  tile("gauges", "Tide gauges", "opencode", 2520, 740, [later("Reading 212 gauges", "text")]),
  tile("wind", "Wind feed", "pi", 2690, 740, [later("$ bun test feed", "tool")]),
  tile("training", "Model training", "grok", 2860, 740, [later("◆ Epoch 40 of 40", "text")]),
  {
    id: "import",
    title: "Data import",
    harness: "opencode",
    size: "pane",
    beat: 2,
    at: 0,
    wide: { x: 2600, y: 960, w: 250, h: 150 },
    rows: [
      later("Every station count checked.", "text"),
      later("$ vibest send ses_daeac5c5 -- 'Ids changed.'", "tool"),
    ],
  },
  tile("list", "Station list", "claude", 2520, 1170, [later("⏺ Imported the list.", "text")]),
  tile("aliases", "Station aliases", "grok", 2690, 1170, [later("◆ Wrote data/aliases.json", "text")]),
  tile("history", "History import", "pi", 2860, 1170, [later("$ bun run import", "tool")]),
]

const thread = (to: string, beat: number, at: number): Edge => ({
  from: "lead",
  to,
  kind: "thread",
  pulse: "none",
  beat,
  at,
})

const link = (from: string, to: string, pulse: Edge["pulse"], sides?: readonly [Side, Side]): Edge => ({
  from,
  to,
  kind: "link",
  pulse,
  beat: 2,
  at: 0,
  sides,
})

export const edges: readonly Edge[] = [
  { ...thread("plan", 0, 2.5), pulse: "back" },
  thread("build", 0, 3.4),
  { ...thread("review", 0, 4.3), pulse: "back" },
  { from: "plan", to: "build", kind: "link", pulse: "forward", beat: 0, at: 5.3 },
  { from: "build", to: "review", kind: "link", pulse: "forward", beat: 0, at: 5.7 },
  ...["alerts", "alertsReview", "docs", "tiles", "markers", "search", "offline", "tests"].map((id) => thread(id, 2, 0)),
  ...["changelog", "surge", "import"].map((id) => thread(id, 2, 0)),
  link("alerts", "alertsReview", "both"),
  link("docs", "guide", "both"),
  link("docs", "reference", "back"),
  link("docs", "setup", "forward"),
  link("docs", "quiet", "back"),
  link("tiles", "markers", "both"),
  link("tiles", "search", "none"),
  link("tiles", "offline", "forward"),
  link("tiles", "tests", "none"),
  link("markers", "search", "back"),
  link("markers", "offline", "none"),
  link("markers", "tests", "both"),
  link("search", "offline", "both"),
  link("search", "tests", "none"),
  link("offline", "tests", "back"),
  link("changelog", "bump", "forward"),
  link("bump", "package", "forward"),
  link("package", "check", "forward"),
  link("surge", "gauges", "back"),
  link("surge", "wind", "both"),
  link("surge", "training", "back"),
  link("import", "list", "back"),
  link("import", "aliases", "both"),
  link("import", "history", "back"),
  link("review", "docs", "both"),
  link("alertsReview", "plan", "both"),
  link("docs", "surge", "both"),
  link("markers", "import", "both"),
  link("check", "tests", "both"),
]

export const hands: readonly Hand[] = [
  { from: "lead", to: "plan" },
  { from: "plan", to: "build" },
  { from: "build", to: "review" },
  { from: "review", to: "lead" },
]

export const floors: readonly Floor[] = [
  { name: "Push notices", role: "a pipeline", x: 1200, y: 790, beat: 0, at: 5.6 },
  { name: "Alerts page", role: "a pair", x: 425, y: 770, beat: 2, at: 0 },
  { name: "Docs", role: "a hub", x: 2100, y: 970, beat: 2, at: 0 },
  { name: "Station map", role: "a swarm", x: 1200, y: 1420, beat: 2, at: 0 },
  { name: "Release", role: "a pipeline", x: 420, y: 1240, beat: 2, at: 0 },
]

export const machine = { name: "build-box", note: "a second environment", x: 2480, y: 460, w: 640, h: 1000 }

export const cameras: Record<"wide" | "narrow", readonly Box[]> = {
  wide: [
    { x: 720, y: 10, w: 960, h: 830 },
    { x: 720, y: 10, w: 960, h: 830 },
    { x: 0, y: 0, w: world.w, h: world.h },
  ],
  narrow: [
    { x: 910, y: 20, w: 580, h: 740 },
    { x: 910, y: 20, w: 580, h: 740 },
    { x: 0, y: 0, w: world.w, h: world.h },
  ],
}

export const banners: Record<Harness, readonly string[]> = {
  claude: [" ▐▛███▛█   Claude Code", "▝▜██████▀", " ▝▝   ▝▝   ~/src/tidepool"],
  pi: [" ▀▀█  pi", " █▀ █ escape interrupt · / commands"],
  opencode: [],
  grok: [],
  agy: ["   ▄▀▀▄", " ▄▀▀  ▀▀▄"],
}

export const footers: Record<Harness, string> = {
  claude: "⏸ manual mode on · ? for shortcuts",
  pi: "~/.vibest/worktrees/tidepool (detached)",
  opencode: "Build  ctrl+p commands",
  grok: "Shift+Tab:mode │ Ctrl+c:cancel",
  agy: "? for shortcuts",
}
