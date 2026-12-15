// src/mods/vibest-panel-tabs/index.ts
import { h_flex as h_flex2, ScrollHandle } from "gpui-base";
import { div as div3, svg as svg3, View } from "gpui-kit";
import { checking, openOverlay as openOverlay3, run as run4 } from "herdr";

// src/shared/context-menu.ts
import { exec, openOverlay as openOverlay2, run as run3, setShared as setShared7, shared as shared7, spaces as spaces3, window as window2 } from "herdr";

// src/shared/context-menu-items.ts
var CONTEXT_ROW_H = 30;
var SEPARATOR_H = 9;
var MENU_PAD_Y = 12;
var contextMenuHeight = (items) => {
  let height = MENU_PAD_Y;
  for (const item of items) {
    height += item.kind === "separator" ? SEPARATOR_H : CONTEXT_ROW_H;
  }
  return Math.max(MENU_PAD_Y + CONTEXT_ROW_H, height);
};
var panelTabContextItems = (input) => {
  const { target, totalOpenCount, canCloseSelf } = input;
  const top = [];
  if (target.kind === "tab") {
    if (canCloseSelf) {
      top.push({
        kind: "action",
        id: "panel-close-tab",
        label: "Close tab",
        icon: "x",
        action: { kind: "close-panel-tab", tab: target.tab }
      });
    }
    if (totalOpenCount > 1) {
      top.push({
        kind: "action",
        id: "panel-close-others",
        label: "Close other tabs",
        icon: "x",
        action: { kind: "close-other-panel-tabs", keepTab: target.tab }
      });
    }
  } else {
    top.push({
      kind: "action",
      id: "panel-close-file",
      label: "Close tab",
      icon: "x",
      action: { kind: "close-panel-file", file: target.file }
    });
    if (totalOpenCount > 1) {
      top.push({
        kind: "action",
        id: "panel-close-other-files",
        label: "Close other tabs",
        icon: "x",
        action: { kind: "close-other-panel-files", keepFile: target.file }
      });
    }
  }
  const hide = {
    kind: "action",
    id: "panel-hide",
    label: "Hide panel",
    icon: "panel-right",
    action: { kind: "hide-right-panel" }
  };
  return top.length > 0 ? [...top, { kind: "separator" }, hide] : [hide];
};

// src/shared/view-state.ts
import { setShared, shared } from "herdr";

// src/shared/panel-tab-list.ts
var PINNED_TAB = "overview";
var ALL_TABS = ["overview", "agents", "issues", "notes", "files", "changes"];
var PANEL_LABELS = {
  overview: "Overview",
  agents: "Agents",
  issues: "Issues",
  notes: "Notes",
  files: "Files",
  changes: "Changes"
};
var PANEL_ICONS = {
  overview: "monitor",
  agents: "layers",
  issues: "circle-check",
  notes: "file-text",
  files: "folder",
  changes: "git-compare"
};
var DEFAULT_OPEN = ["overview", "agents", "changes"];
var pinnedFirst = (open) => [
  PINNED_TAB,
  ...open.filter((tab) => tab !== PINNED_TAB)
];
var parseOpenTabs = (raw) => {
  if (raw === "")
    return DEFAULT_OPEN;
  const saved = JSON.parse(raw);
  const open = saved.flatMap((name, at) => ALL_TABS.filter((tab) => tab === name && saved.indexOf(name) === at));
  return open.length > 0 ? pinnedFirst(open) : DEFAULT_OPEN;
};
var moveTab = (open, tab, onto) => {
  const to = open.indexOf(onto);
  if (to < 0 || tab === onto || !open.includes(tab) || tab === PINNED_TAB || onto === PINNED_TAB)
    return open;
  const rest = open.filter((other) => other !== tab);
  return [...rest.slice(0, to), tab, ...rest.slice(to)];
};
var closeTab = (open, tab) => {
  const at = open.indexOf(tab);
  if (at < 0 || open.length < 2 || tab === PINNED_TAB)
    return { open, next: null };
  const rest = open.filter((other) => other !== tab);
  return { open: rest, next: rest[Math.min(at, rest.length - 1)] ?? null };
};
var activePanelTab = (open, files, shown, file) => {
  if (file !== null) {
    const fileIndex = files.findIndex((candidate) => candidate.path === file.path && candidate.on === file.on);
    return fileIndex >= 0 ? { index: open.length + fileIndex, key: `file:${file.on ?? ""}:${file.path}` } : { index: -1, key: null };
  }
  if (shown === null)
    return { index: -1, key: null };
  const tabIndex = open.indexOf(shown);
  return tabIndex >= 0 ? { index: tabIndex, key: `tab:${shown}` } : { index: -1, key: null };
};

// src/shared/vibest-model.ts
var sessionKey = ({ environmentId, sessionId }) => `${environmentId}:${sessionId}`;
var NOT_CONNECTED = "Not connected to vibest";
var MODS_OUTDATED = "The vibest mods need updating to match vibest";
var REFUSED = "vibest refused the connection";
var CANNOT_WATCH = new Set([NOT_CONNECTED, MODS_OUTDATED, REFUSED]);

// src/shared/project-tabs.ts
var PROJECT_TABS_MAX = 12;
var EMPTY_PROJECT_TABS = { byProject: {} };
var sessionTabKey = (ref) => `session:${sessionKey(ref)}`;
var entryTabKey = (entry) => sessionTabKey(entry);
var isClosableEntry = (entry) => !(entry.topLevel && entry.running);
var evictionIndex = (entries, mru, keepKey) => {
  const rank = new Map(mru.map((key, index) => [key, index]));
  let victim = -1;
  let worstRank = -1;
  for (let i = 0;i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry || !isClosableEntry(entry))
      continue;
    const key = entryTabKey(entry);
    if (key === keepKey)
      continue;
    const mruIndex = rank.get(key);
    if (mruIndex === undefined)
      return i;
    if (mruIndex > worstRank) {
      worstRank = mruIndex;
      victim = i;
    }
  }
  return victim;
};
var capEntries = (entries, mru, keepKey, max) => {
  const limit = Math.max(1, max);
  const kept = [...entries];
  while (kept.length > limit) {
    const index = evictionIndex(kept, mru, keepKey);
    if (index === -1)
      break;
    kept.splice(index, 1);
  }
  const valid = new Set(kept.map(entryTabKey));
  return { entries: kept, mru: mru.filter((k) => valid.has(k)) };
};
var isTopLevelSession = (entry) => entry.topLevel;
var orderTopsFirst = (entries) => [
  ...entries.filter(isTopLevelSession),
  ...entries.filter((entry) => !isTopLevelSession(entry))
];
var normalizeList = (raw, max) => {
  if (!raw || !Array.isArray(raw.entries))
    return null;
  const seen = new Set;
  const entries = [];
  for (const item of raw.entries) {
    if (!item || item.kind !== "session" || !item.environmentId || !item.sessionId || item.topLevel === undefined || item.running === undefined) {
      continue;
    }
    const entry = {
      kind: "session",
      environmentId: String(item.environmentId),
      sessionId: String(item.sessionId),
      title: String(item.title ?? ""),
      topLevel: item.topLevel,
      running: item.running
    };
    const key = entryTabKey(entry);
    if (seen.has(key))
      continue;
    seen.add(key);
    entries.push(entry);
  }
  if (entries.length === 0)
    return null;
  const ordered = orderTopsFirst(entries);
  const rawMru = Array.isArray(raw.mru) ? raw.mru.map(String) : [];
  const mru = [...new Set(rawMru.filter((k) => seen.has(k)))];
  const storedActive = String(raw.activeKey ?? "");
  const activeKey = seen.has(storedActive) ? storedActive : mru[0] ?? null;
  const capped = capEntries(ordered, mru, activeKey ?? "", max);
  const keptKeys = new Set(capped.entries.map(entryTabKey));
  return {
    entries: capped.entries,
    activeKey: activeKey && keptKeys.has(activeKey) ? activeKey : capped.mru[0] ?? null,
    mru: capped.mru
  };
};
var parseProjectTabs = (raw, max = PROJECT_TABS_MAX) => {
  if (!raw)
    return EMPTY_PROJECT_TABS;
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return EMPTY_PROJECT_TABS;
  }
  if (!parsed || !parsed.byProject)
    return EMPTY_PROJECT_TABS;
  const byProject = {};
  for (const [projectKey, list] of Object.entries(parsed.byProject)) {
    if (!projectKey)
      continue;
    const normalized = normalizeList(list, max);
    if (normalized)
      byProject[projectKey] = normalized;
  }
  return { byProject };
};
var serializeProjectTabs = (state) => JSON.stringify(state);

// src/shared/view-state-slots.ts
var text = (stored) => String(stored ?? "");
var json = (stored, empty) => {
  const raw = text(stored);
  if (raw === "")
    return empty;
  const value = JSON.parse(raw);
  return value;
};
var jsonSlot = (key, empty) => ({
  key,
  parse: (stored) => json(stored, empty),
  serialize: (value) => JSON.stringify(value)
});
var listSlot = (key) => ({
  key,
  parse: (stored) => Array.isArray(stored) ? stored.map(String) : [],
  serialize: (value) => value
});
var noKinds = {};
var noMarks = {};
var noFiles = [];
var noFile = null;
var inspectorTabOf = (stored) => {
  const tab = text(stored);
  return tab === "agents" || tab === "issues" || tab === "notes" ? tab : "overview";
};
var VIEW = {
  projectTabs: {
    key: "vibest.environment.project-tabs",
    parse: (stored) => parseProjectTabs(text(stored)),
    serialize: serializeProjectTabs
  },
  panelTabs: {
    key: "vibest.panel-tabs",
    parse: (stored) => parseOpenTabs(text(stored)),
    serialize: (value) => JSON.stringify(value)
  },
  panelFiles: jsonSlot("vibest.panel-files", noFiles),
  inspectorTab: {
    key: "vibest.inspector-tab",
    parse: inspectorTabOf,
    serialize: (value) => value
  },
  shownFile: {
    key: "vibest.shown-file",
    parse: (stored) => json(stored, noFile),
    serialize: (value) => value ? JSON.stringify(value) : null
  },
  issuesView: {
    key: "vibest.issues-view",
    parse: (stored) => text(stored) === "list" ? "list" : "board",
    serialize: (value) => value
  },
  filesTreeOpen: {
    key: "vibest.files-tree-open",
    parse: (stored) => text(stored) !== "0",
    serialize: (value) => value ? "1" : "0"
  },
  projectMarks: jsonSlot("vibest.project-marks", noMarks),
  machineKinds: jsonSlot("vibest.environment.machine-kinds", noKinds),
  machineIcons: jsonSlot("vibest.machine-icons", noKinds),
  foldedMachines: {
    key: "machines.folded",
    parse: (stored) => {
      try {
        return json(stored, []).map(String);
      } catch {
        return [];
      }
    },
    serialize: (value) => JSON.stringify(value)
  },
  recentProjects: listSlot("vibest.recent"),
  recentPlaces: listSlot("vibest.recent-places")
};
var SIGNAL = {
  projectTabsSync: "vibest.environment.project-tabs-sync",
  pendingLaunch: "vibest.environment.pending-launch",
  starting: "vibest.environment.starting",
  stoppedShown: "vibest.environment.stopped-shown",
  panelFocus: "vibest.panel-focus",
  panelClosedAt: "vibest.panel-close-at",
  inspectorBadges: "vibest.inspector-badges",
  contextAction: "vibest.environment.context-action",
  filesAction: "vibest.files-action",
  quoteAction: "vibest.quote-action",
  watchLease: "vibest.watch-lease",
  projectSwitch: "vibest.project-switch",
  switcherOpen: "vibest.switcher-open",
  switcherSteps: "vibest.switcher-steps"
};

// src/shared/view-state.ts
var storedAt = (key) => {
  const value = shared(key);
  if (Array.isArray(value))
    return value.map(String);
  return value === null || value === undefined ? null : String(value);
};
var kept = (slot) => {
  let known = null;
  return {
    get: () => {
      const stored = storedAt(slot.key);
      if (known === null || known.stored !== stored)
        known = { stored, value: slot.parse(stored) };
      return known.value;
    },
    set: (value) => {
      setShared(slot.key, slot.serialize(value));
    },
    setIfChanged: (value) => {
      const next = slot.serialize(value);
      if (next !== storedAt(slot.key))
        setShared(slot.key, next);
    }
  };
};
var viewState = {
  projectTabs: kept(VIEW.projectTabs),
  panelTabs: kept(VIEW.panelTabs),
  panelFiles: kept(VIEW.panelFiles),
  inspectorTab: kept(VIEW.inspectorTab),
  shownFile: kept(VIEW.shownFile),
  issuesView: kept(VIEW.issuesView),
  filesTreeOpen: kept(VIEW.filesTreeOpen),
  projectMarks: kept(VIEW.projectMarks),
  machineKinds: kept(VIEW.machineKinds),
  machineIcons: kept(VIEW.machineIcons),
  foldedMachines: kept(VIEW.foldedMachines),
  recentProjects: kept(VIEW.recentProjects),
  recentPlaces: kept(VIEW.recentPlaces)
};

// src/shared/file-view.ts
var shownFile = () => viewState.shownFile.get();
var setShownFile = (file) => {
  viewState.shownFile.set(file);
};
var openFiles = () => viewState.panelFiles.get();
var setOpenFiles = (files) => {
  viewState.panelFiles.set(files);
};
var sameFile = (a, b) => a !== null && b !== null && a.path === b.path && a.on === b.on;
var fileName = (path) => path.split("/").pop() || path;

// src/shared/layout-tree.ts
var RIGHT_STACK = "right-stack";
var RIGHT_PANEL = "right-panel";
var findNode = (node, id) => {
  if (node?.id === id)
    return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found)
      return found;
  }
  return;
};

// src/shared/live-layout.ts
import { layout, window } from "herdr";
var liveLayout = () => {
  const raw = layout();
  if (!raw)
    return;
  return JSON.parse(JSON.stringify(raw));
};

// src/shared/panel-tabs.ts
import { run, setShared as setShared2, shared as shared2 } from "herdr";
var BADGES = SIGNAL.inspectorBadges;
var inspectorTab = () => viewState.inspectorTab.get();
var shownPanelTab = (stackChild) => stackChild === "files" || stackChild === "changes" ? stackChild : inspectorTab();
var openPanelTabs = () => viewState.panelTabs.get();
var setOpenPanelTabs = (open) => {
  viewState.panelTabs.set(open);
};
var showPanelTab = (tab) => {
  const open = openPanelTabs();
  if (!open.includes(tab))
    setOpenPanelTabs([...open, tab]);
  if (tab === "files")
    setShownFile(null);
  if (tab === "files" || tab === "changes")
    return run("layout.select", { stack: RIGHT_STACK, child: tab });
  viewState.inspectorTab.set(tab);
  run("layout.select", { stack: RIGHT_STACK, child: "agents" });
};
var FILE_CHILD = "files";
var showPanelFile = (file) => {
  const open = openFiles();
  if (!open.some((f) => sameFile(f, file)))
    setOpenFiles([...open, file]);
  setShownFile(file);
  run("layout.select", { stack: RIGHT_STACK, child: FILE_CHILD });
};
var closePanelFile = (file, showing) => {
  const open = openFiles();
  const at = open.findIndex((f) => sameFile(f, file));
  const rest = open.filter((f) => !sameFile(f, file));
  setOpenFiles(rest);
  if (!showing)
    return;
  const next = rest[Math.min(Math.max(at, 0), rest.length - 1)];
  if (next)
    return showPanelFile(next);
  setShownFile(null);
  showPanelTab("files");
};
var closeActivePanelTab = () => {
  const root = liveLayout();
  const panel = findNode(root, RIGHT_PANEL);
  if (!panel || panel.hidden === true)
    return false;
  const child = findNode(root, RIGHT_STACK)?.active;
  const file = shownFile();
  if (child === FILE_CHILD && file !== null) {
    closePanelFile(file, true);
    return true;
  }
  const open = openPanelTabs();
  if (open.length > 1) {
    const shown = shownPanelTab(child);
    const { open: rest, next } = closeTab(open, shown);
    setOpenPanelTabs(rest);
    if (next !== null)
      showPanelTab(next);
  }
  return true;
};
var noBadges = { agents: 0, issues: 0, attention: 0 };
var panelBadges = () => {
  const raw = String(shared2(BADGES) ?? "");
  if (raw === "")
    return noBadges;
  const badges = JSON.parse(raw);
  return badges;
};

// src/shared/project-tabs-store.ts
import { focused, setShared as setShared3, shared as shared3, spaces } from "herdr";

// src/shared/turn-replies.ts
var TURN_ENDED = new Set([
  "session.execution.completed",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.execution.unresolved"
]);
var DAY = 24 * 60 * 60000;

// src/shared/feed-view.ts
var FEED_READ = "vibest.environment.feed-read";
var parseReadStore = (raw) => {
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
};
var readStore = (() => {
  let known = { raw: "{}", store: {} };
  return () => {
    const raw = localStorage.getItem(FEED_READ) ?? "{}";
    if (raw !== known.raw)
      known = { raw, store: parseReadStore(raw) };
    return known.store;
  };
})();

// src/shared/project-tabs-store.ts
var SYNC_KEY = SIGNAL.projectTabsSync;

// src/shared/session-ui.ts
import { div } from "gpui-kit";
import { hc, notify, openOverlay, panes, run as run2, setShared as setShared6, shared as shared6, spaces as spaces2 } from "herdr";

// src/shared/panel-focus.ts
import { setShared as setShared4, shared as shared4 } from "herdr";

// src/shared/panel-focus-state.ts
var parsePanelFocus = (raw) => {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{"))
    return {};
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || Array.isArray(parsed))
      return {};
    const out = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (value === true)
        out[key] = true;
    }
    return out;
  } catch {
    return {};
  }
};
var updatePanelFocus = (current, mod, focused) => {
  const prev = current[mod] === true;
  if (prev === focused)
    return { next: current, changed: false };
  const next = {};
  for (const [key, value] of Object.entries(current)) {
    if (key !== mod && value === true)
      next[key] = true;
  }
  if (focused)
    next[mod] = true;
  return { next, changed: true };
};
var anyPanelFocused = (map) => Object.values(map).some(Boolean);

// src/shared/panel-focus.ts
var FOCUS_KEY = SIGNAL.panelFocus;
var CLOSED_AT_KEY = SIGNAL.panelClosedAt;
var readFocusMap = () => parsePanelFocus(String(shared4(FOCUS_KEY) ?? ""));
var setPanelFocus = (mod, focused) => {
  const current = readFocusMap();
  const { next, changed } = updatePanelFocus(current, mod, focused);
  if (!changed)
    return;
  setShared4(FOCUS_KEY, anyPanelFocused(next) ? JSON.stringify(next) : "");
};
var markPanelClosedNow = () => {
  setShared4(CLOSED_AT_KEY, String(Date.now()));
};

// src/shared/text-size.ts
import { settings } from "herdr";
var TEXT = () => 14;
var SMALL = () => 12;

// src/shared/vibest-source.ts
import { appHome, home, readTextFile, setShared as setShared5, shared as shared5 } from "herdr";

// ../../packages/schema/src/headers.ts
var PROTOCOL_HEADER = "vibest-protocol";
var GENERATION_HEADER = "vibest-generation";
var SESSION_HEADER = "vibest-session-id";
var PROJECT_HEADER = "vibest-project-id";
var HARNESS_HEADER = "vibest-harness";
var APP_HEADER = "vibest-app";
var DIRECTORY_HEADER = "vibest-directory";
var ENVIRONMENT_ID_HEADER = "vibest-environment-id";
var AUTHORIZATION_HEADER = "authorization";
var USER_AGENT_HEADER = "user-agent";
var VIA_HEADER = "via";
var PREFER_HEADER = "prefer";
var MINIMAL_ANSWER = "return=minimal";
var HEADERS = [
  {
    name: PROTOCOL_HEADER,
    grammar: "integer",
    forwarded: false,
    tcp: true,
    description: "The PROTOCOL of the caller's vibest install; another is refused with ProtocolRejected. An environment sends vibest-generation and via instead"
  },
  {
    name: GENERATION_HEADER,
    grammar: "integer",
    forwarded: false,
    tcp: false,
    description: "The GENERATION of the calling environment's vibestd, sent with via; another is refused with ProtocolRejected"
  },
  {
    name: SESSION_HEADER,
    grammar: "item",
    forwarded: true,
    tcp: false,
    description: "The calling session's id (optional parameter process); without it the caller is the user"
  },
  {
    name: PROJECT_HEADER,
    grammar: "token",
    forwarded: true,
    tcp: true,
    description: "The project the call is about"
  },
  {
    name: HARNESS_HEADER,
    grammar: "item",
    forwarded: true,
    tcp: false,
    description: "The calling harness (optional parameter session: its harness session)"
  },
  {
    name: APP_HEADER,
    grammar: "item",
    forwarded: true,
    tcp: false,
    description: "The app the user acts through (optional parameter session)"
  },
  {
    name: DIRECTORY_HEADER,
    grammar: "path",
    forwarded: true,
    tcp: false,
    description: "The caller's folder as raw UTF-8 bytes, not percent-encoded"
  },
  {
    name: ENVIRONMENT_ID_HEADER,
    grammar: "uuid",
    forwarded: false,
    tcp: true,
    description: "The UUID of the destination environment; omit for a local call"
  },
  {
    name: AUTHORIZATION_HEADER,
    grammar: "bearer",
    forwarded: false,
    tcp: true,
    description: "Bearer token vibestd wrote at its start; required on the TCP listener, not used on the Unix socket"
  },
  {
    name: USER_AGENT_HEADER,
    grammar: "products",
    forwarded: true,
    tcp: true,
    description: "vibest-<harness>/<version> from a harness integration"
  },
  {
    name: VIA_HEADER,
    grammar: "via",
    forwarded: false,
    tcp: false,
    description: "1.1 <environmentId>: the environment a call between environments comes from"
  },
  {
    name: PREFER_HEADER,
    grammar: "preference",
    forwarded: false,
    tcp: true,
    description: `${MINIMAL_ANSWER} (RFC 7240), optional: a buffered JSON 200 over 20 KiB may be the Spilled schema instead of the success schema; otherwise the success schema comes back whole. Event streams and errors are unchanged`
  }
];

// src/shared/vibest-api.ts
var routes = (table) => table;
var ROUTES = routes({
  "attention.list": ["GET", "/api/attention"],
  "attention.resolve": ["POST", "/api/attention/resolve"],
  "experimental.attention.ui": ["GET", "/api/experimental/attention/:attentionId/ui"],
  "event.subscribe": ["GET", "/api/event"],
  "experimental.session.log": ["GET", "/api/experimental/session/:sessionId/log"],
  "harness.list": ["GET", "/api/harness"],
  "issue.list": ["GET", "/api/issue"],
  "environment.add": ["POST", "/api/environment"],
  "environment.list": ["GET", "/api/environment"],
  "project.add": ["POST", "/api/project/location"],
  "project.archive": ["POST", "/api/project/:projectId/archive"],
  "project.current": ["GET", "/api/project/current"],
  "project.list": ["GET", "/api/project"],
  "server.ping": ["GET", "/api/server/ping"],
  "session.launch": ["POST", "/api/session/launch"],
  "session.list": ["GET", "/api/session"],
  "session.send": ["POST", "/api/session/:sessionId/send"],
  "session.status": ["GET", "/api/session/status"]
});

// src/shared/watch-lease.ts
var LEASE_MS = 5000;
var STALE_MS = 2.5 * LEASE_MS;

// src/shared/vibest-source.ts
var LEASE = SIGNAL.watchLease;

// src/shared/session-ui.ts
var PENDING_LAUNCH_KEY = SIGNAL.pendingLaunch;
var START = SIGNAL.starting;
var STOPPED = SIGNAL.stoppedShown;

// src/shared/context-menu.ts
var CONTEXT_ACTION_KEY = SIGNAL.contextAction;
var FILES_ACTION_KEY = SIGNAL.filesAction;
var QUOTE_ACTION_KEY = SIGNAL.quoteAction;
var MENU_WIDTH = 210;
var openContextMenu = (items, at = null) => {
  if (items.length === 0)
    return;
  openOverlay2({
    mod: "vibest-context-menu",
    kind: "popup",
    width: MENU_WIDTH,
    height: contextMenuHeight(items),
    at: at ?? "pointer",
    props: { items }
  });
};
var openPanelTabContextMenu = (target) => {
  const openTabs = openPanelTabs();
  const files = openFiles();
  const totalOpenCount = openTabs.length + files.length;
  const canCloseSelf = target.kind === "file" || openTabs.length > 1;
  openContextMenu(panelTabContextItems({ target, totalOpenCount, canCloseSelf }));
};

// src/shared/file-badge.ts
import { h_flex } from "gpui-base";
import { svg as svg2 } from "gpui-kit";

// src/shared/file-meta.ts
var IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg"]);
var SHELL_NAMES = new Set([".zshrc", ".zprofile", ".zshenv", ".bashrc", ".bash_profile", ".profile"]);
var CONFIG_NAMES = new Set(["dockerfile", "makefile", ".env"]);
var EXT_VISUALS = new Map([
  ["ts", { kind: "badge", badge: "TS", color: "ansi4" }],
  ["tsx", { kind: "badge", badge: "TS", color: "ansi4" }],
  ["mts", { kind: "badge", badge: "TS", color: "ansi4" }],
  ["cts", { kind: "badge", badge: "TS", color: "ansi4" }],
  ["js", { kind: "badge", badge: "JS", color: "ansi3" }],
  ["jsx", { kind: "badge", badge: "JS", color: "ansi3" }],
  ["mjs", { kind: "badge", badge: "JS", color: "ansi3" }],
  ["cjs", { kind: "badge", badge: "JS", color: "ansi3" }],
  ["py", { kind: "badge", badge: "PY", color: "ansi4" }],
  ["pyi", { kind: "badge", badge: "PY", color: "ansi4" }],
  ["rs", { kind: "badge", badge: "RS", color: "ansi1" }],
  ["go", { kind: "badge", badge: "GO", color: "ansi6" }],
  ["json", { kind: "badge", badge: "{}", color: "ansi3" }],
  ["jsonc", { kind: "badge", badge: "{}", color: "ansi3" }],
  ["json5", { kind: "badge", badge: "{}", color: "ansi3" }],
  ["md", { kind: "badge", badge: "MD", color: "ansi5" }],
  ["markdown", { kind: "badge", badge: "MD", color: "ansi5" }],
  ["mdx", { kind: "badge", badge: "MD", color: "ansi5" }],
  ["sh", { kind: "badge", badge: "$_", color: "ansi2" }],
  ["zsh", { kind: "badge", badge: "$_", color: "ansi2" }],
  ["bash", { kind: "badge", badge: "$_", color: "ansi2" }],
  ["fish", { kind: "badge", badge: "$_", color: "ansi2" }],
  ["toml", { kind: "badge", badge: "CFG", color: "ansi6" }],
  ["yaml", { kind: "badge", badge: "CFG", color: "ansi6" }],
  ["yml", { kind: "badge", badge: "CFG", color: "ansi6" }],
  ["ini", { kind: "badge", badge: "CFG", color: "ansi6" }],
  ["conf", { kind: "badge", badge: "CFG", color: "ansi6" }],
  ["env", { kind: "badge", badge: "CFG", color: "ansi6" }],
  ["css", { kind: "badge", badge: "UI", color: "ansi5" }],
  ["scss", { kind: "badge", badge: "UI", color: "ansi5" }],
  ["sass", { kind: "badge", badge: "UI", color: "ansi5" }],
  ["less", { kind: "badge", badge: "UI", color: "ansi5" }],
  ["html", { kind: "badge", badge: "UI", color: "ansi5" }],
  ["htm", { kind: "badge", badge: "UI", color: "ansi5" }],
  ["vue", { kind: "badge", badge: "UI", color: "ansi5" }],
  ["svelte", { kind: "badge", badge: "UI", color: "ansi5" }]
]);
var IMAGE_VISUAL = { kind: "image", badge: null, color: "ansi5" };
var FALLBACK_VISUAL = { kind: "file", badge: null, color: "muted" };
var extensionOf = (nameOrPath) => {
  const base = (nameOrPath.split("/").pop() ?? nameOrPath).toLowerCase();
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1) : "";
};
var fileVisual = (nameOrPath) => {
  const base = (nameOrPath.split("/").pop() ?? nameOrPath).toLowerCase();
  if (SHELL_NAMES.has(base))
    return { kind: "badge", badge: "$_", color: "ansi2" };
  if (CONFIG_NAMES.has(base) || base.startsWith(".env."))
    return { kind: "badge", badge: "CFG", color: "ansi6" };
  const ext = extensionOf(base);
  if (IMAGE_EXTS.has(ext))
    return IMAGE_VISUAL;
  return EXT_VISUALS.get(ext) ?? FALLBACK_VISUAL;
};
var MARK_PRIORITY = new Map([
  ["U", 4],
  ["D", 3],
  ["M", 2],
  ["A", 1]
]);
var MUTED_ENTRIES = new Set(["node_modules", "dist", "build", "target", ".turbo", ".next", ".cache", ".DS_Store"]);

// src/shared/icon-button.ts
import { div as div2, svg } from "gpui-kit";

// src/shared/tokens.ts
var RADIUS = 8;
var RADIUS_SMALL = 4;
var cardTab = (t, el, on) => el.rounded(RADIUS).when(on, (s) => s.bg(t.border).text_color(t.foreground)).when(!on, (s) => s.text_color(t.muted).hover((h) => h.bg(t.hover).text_color(t.foreground)));

// src/shared/icon-button.ts
var BUTTON = 24;
var ICON = 16;
var SMALL_ICON = 14;
var icon = (name) => name.endsWith(".svg") ? name : `mods/workspace-chrome/${name}.svg`;
var iconButton = (t, id, name, action, { size = BUTTON, on = false } = {}) => div2().id(id).size(size).flex_none().flex().items_center().justify_center().rounded(RADIUS).when(on, (el) => el.bg(t.selected)).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => {
  cx.stop_propagation();
  action(cx);
}).child(svg(icon(name)).size(ICON));

// src/shared/file-badge.ts
var tint = (hex, alpha) => hex.length === 7 ? `${hex}${alpha}` : hex;
var fileBadge = (t, nameOrPath, compact = false) => {
  const visual = fileVisual(nameOrPath);
  const color = t[visual.color] ?? t.muted;
  if (visual.kind === "badge" && visual.badge !== null) {
    return h_flex().min_w(compact ? 26 : 28).h(compact ? 18 : 20).px(3).flex_none().items_center().justify_center().rounded(RADIUS_SMALL).bg(tint(color, "1f")).text_color(color).text_size(SMALL()).font_bold().child(visual.badge);
  }
  if (visual.kind === "image") {
    return h_flex().min_w(compact ? 26 : 28).h(compact ? 18 : 20).px(3).flex_none().items_center().justify_center().rounded(RADIUS_SMALL).bg(tint(color, "1f")).text_color(color).text_size(SMALL()).font_bold().child("IMG");
  }
  return h_flex().w(compact ? 26 : 28).h(compact ? 18 : 20).flex_none().items_center().justify_center().child(svg2("mods/files/file.svg").size(compact ? SMALL_ICON : 14).flex_none().text_color(color));
};

// src/shared/metrics.ts
var EDGE = 6;
var CARD_BORDER = 1;
var BAR_TOP = EDGE + CARD_BORDER + EDGE;
var PANE_INSET = 4;
var ROW_X = 8;
var ROW_Y = 4;
var PANE_TEXT_X = PANE_INSET + ROW_X;
var PANE_TEXT_Y = PANE_INSET + ROW_Y;
var LIGHTS_INSET = 76 - EDGE;

// src/shared/theme-colors.ts
import { theme } from "herdr";
var THEME_COLORS = [
  "background",
  "surface",
  "canvas",
  "chrome",
  "popover",
  "raised",
  "hover",
  "selected",
  "border",
  "input",
  "foreground",
  "muted",
  "dim",
  "accent",
  "accent_foreground",
  "solid",
  "solid_foreground",
  "selection",
  "working",
  "blocked",
  "done",
  "idle",
  "unknown",
  "ansi0",
  "ansi1",
  "ansi2",
  "ansi3",
  "ansi4",
  "ansi5",
  "ansi6",
  "ansi7",
  "ansi8",
  "ansi9",
  "ansi10",
  "ansi11",
  "ansi12",
  "ansi13",
  "ansi14",
  "ansi15"
];
var isTheme = (colors) => THEME_COLORS.every((key) => colors[key] !== undefined);
var isColor = (value) => value.startsWith("#");
var themeColors = () => {
  const colors = {};
  for (const [key, value] of Object.entries(theme())) {
    if (isColor(value))
      colors[key] = value;
  }
  for (const key of THEME_COLORS)
    colors[key] ??= colors["foreground"] ?? "#808080";
  if (!isTheme(colors))
    throw new Error("unreachable: every theme color was filled");
  return colors;
};

// src/mods/vibest-panel-tabs/index.ts
var CLOSE = 16;
var TAB_HEIGHT = 28;
var TAB_WIDTH = 128;
var GAP = 4;
var count = (tab, badges) => {
  if (tab === "agents")
    return badges.agents;
  return tab === "issues" ? badges.attention || badges.issues : 0;
};

class PanelTabs extends View {
  dragged = null;
  swapped = null;
  hovered = null;
  hoveredFile = null;
  handle;
  scroll;
  selectedKey = null;
  selectedIndex = -1;
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.selectedKey = null;
    this.selectedIndex = -1;
  }
  close() {
    setPanelFocus("panel-tabs", false);
    this.handle.release();
  }
  fileTab(t, file, on, index) {
    const id = `panel-file-${index}`;
    return h_flex2().id(id).h(TAB_HEIGHT).w(TAB_WIDTH).flex_none().pl(8).pr(4).gap(4).items_center().text_size(TEXT()).map((el) => cardTab(t, el, on)).cursor_pointer().tooltip(file.path).on_hover((hovered, cx) => {
      this.hoveredFile = hovered ? id : this.hoveredFile === id ? null : this.hoveredFile;
      cx.notify();
    }).on_mouse_down("left", (_e, cx) => {
      this.handle.focus();
      setPanelFocus("panel-tabs", true);
      cx.stop_propagation();
    }).on_mouse_down("right", (_e, cx) => {
      cx.stop_propagation();
      openPanelTabContextMenu({ kind: "file", file });
    }).on_click(() => showPanelFile(file)).child(fileBadge(t, file.path, true)).child(div3().flex_1().min_w(0).truncate().child(fileName(file.path))).child(on || this.hoveredFile === id ? div3().id(`${id}-x`).size(CLOSE).flex_none().flex().items_center().justify_center().rounded(RADIUS_SMALL).text_color(t.dim).hover((s) => s.bg(t.border).text_color(t.foreground)).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).cursor_pointer().on_click((_e, cx) => {
      cx.stop_propagation();
      closePanelFile(file, on);
      cx.notify();
    }).child(svg3(icon("x")).size(SMALL_ICON)) : div3().size(CLOSE).flex_none());
  }
  dragOver(tab, cx) {
    if (this.dragged === null)
      return;
    if (tab === this.dragged) {
      this.swapped = null;
      return;
    }
    if (tab === this.swapped)
      return;
    this.swapped = tab;
    setOpenPanelTabs(moveTab(openPanelTabs(), this.dragged, tab));
    cx.notify();
  }
  drop(cx) {
    if (this.dragged === null)
      return;
    this.dragged = null;
    this.swapped = null;
    cx.notify();
  }
  closeOpen(tab, shown, cx) {
    const { open, next } = closeTab(openPanelTabs(), tab);
    setOpenPanelTabs(open);
    if (tab === shown && next !== null)
      showPanelTab(next);
    cx.notify();
  }
  closeSlot(t, tab, shown, closable) {
    if (!closable)
      return div3().size(CLOSE).flex_none();
    if (this.hovered !== tab || this.dragged !== null)
      return div3().size(CLOSE).flex_none();
    return div3().id(`panel-tab-x-${tab}`).size(CLOSE).flex_none().flex().items_center().justify_center().rounded(RADIUS_SMALL).text_color(t.dim).hover((s) => s.bg(t.border).text_color(t.foreground)).cursor_pointer().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => {
      cx.stop_propagation();
      this.closeOpen(tab, shown, cx);
    }).child(svg3(icon("x")).size(SMALL_ICON));
  }
  tab(t, tab, shown, badges, closable) {
    const on = tab === shown;
    const n = count(tab, badges);
    const urgent = tab === "issues" && badges.attention > 0;
    return h_flex2().id(`panel-tab-${tab}`).h(TAB_HEIGHT).w(TAB_WIDTH).flex_none().pl(8).pr(4).gap(4).items_center().text_size(TEXT()).map((el) => cardTab(t, el, on)).when(this.dragged === tab, (el) => el.opacity(0.6)).cursor_pointer().on_hover((hovered, cx) => {
      if (hovered)
        this.hovered = tab;
      else if (this.hovered === tab)
        this.hovered = null;
      cx.notify();
    }).on_mouse_down("left", (_e, cx) => {
      this.handle.focus();
      setPanelFocus("panel-tabs", true);
      cx.stop_propagation();
      this.dragged = tab;
      this.swapped = null;
    }).on_mouse_down("right", (_e, cx) => {
      cx.stop_propagation();
      openPanelTabContextMenu({ kind: "tab", tab });
    }).on_mouse_move((_e, cx) => this.dragOver(tab, cx)).on_mouse_up("left", (_e, cx) => this.drop(cx)).on_click(() => showPanelTab(tab)).child(svg3(icon(PANEL_ICONS[tab])).size(SMALL_ICON).flex_none().text_color(on ? t.muted : t.dim)).child(div3().flex_1().min_w(0).truncate().child(PANEL_LABELS[tab])).when(n > 0, (el) => el.child(div3().text_size(SMALL()).text_color(urgent ? t.blocked : t.dim).child(String(n)))).child(this.closeSlot(t, tab, shown, closable));
  }
  render() {
    const t = themeColors();
    const child = findNode(liveLayout(), RIGHT_STACK)?.active;
    const file = child === FILE_CHILD ? shownFile() : null;
    const files = openFiles();
    const shown = shownPanelTab(child);
    const badges = panelBadges();
    const saved = openPanelTabs();
    const open = saved.includes(shown) || file !== null ? saved : [...saved, shown];
    const closed = ALL_TABS.filter((tab) => !open.includes(tab));
    const active = activePanelTab(open, files, file === null ? shown : null, file);
    if (active.key !== this.selectedKey || active.index !== this.selectedIndex) {
      this.selectedKey = active.key;
      this.selectedIndex = active.index;
      if (active.index >= 0)
        this.scroll.scroll_to_item(active.index);
    }
    if (!checking())
      setPanelFocus("panel-tabs", this.handle.is_focused());
    return h_flex2().size_full().min_w(0).pl(EDGE).pr(EDGE).pt(BAR_TOP - EDGE - CARD_BORDER).gap(GAP).items_center().overflow_hidden().bg(t.background).id("panel-tabs").track_focus(this.handle).on_mouse_down("left", (_e, cx) => {
      this.handle.focus();
      setPanelFocus("panel-tabs", true);
      cx.notify();
    }).on_key_down((e, cx) => {
      if (e.keystroke !== "cmd-w")
        return;
      cx.stop_propagation();
      if (closeActivePanelTab()) {
        markPanelClosedNow();
        this.handle.focus();
        cx.notify();
      }
    }).on_mouse_up("left", (_e, cx) => this.drop(cx)).on_hover((hovered, cx) => {
      if (!hovered)
        this.drop(cx);
    }).child(h_flex2().flex_initial().min_w(0).h(TAB_HEIGHT).gap(4).items_center().id("panel-tab-strip").overflow_x_scroll().track_scroll(this.scroll).on_size_change((_size, cx) => {
      if (this.selectedIndex >= 0) {
        this.scroll.scroll_to_item(this.selectedIndex);
        cx.notify();
      }
    }).children(open.map((tab) => this.tab(t, tab, file === null ? shown : null, badges, open.length > 1 && tab !== PINNED_TAB))).children(files.map((f, i) => this.fileTab(t, f, sameFile(f, file), i)))).when(closed.length > 0, (el) => el.child(iconButton(t, "panel-tab-add", "plus", () => openOverlay3({
      mod: "vibest-panel-menu",
      kind: "popup",
      width: 160,
      height: 136,
      props: { tabs: closed }
    }), { size: TAB_HEIGHT }))).child(div3().flex_1().min_w(0)).child(h_flex2().flex_none().gap(4).items_center().child(iconButton(t, "panel-right", "panel-right", () => run4("layout.hide", { id: RIGHT_PANEL }), {
      size: TAB_HEIGHT,
      on: true
    })));
  }
}
export {
  PanelTabs as default
};
