// ../../packages/schema/src/text.ts
var MARK = "…";
var clusterStart = (text, index) => new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text.slice(0, index + 2)).containing(index)?.index ?? index;
var cut = (text, max, mark = MARK) => text.length <= max ? text : `${text.slice(0, clusterStart(text, Math.max(0, max - mark.length)))}${mark}`;
var cap = (items, max) => ({
  shown: items.slice(0, max),
  more: Math.max(0, items.length - max)
});

// src/mods/vibest-files/index.ts
import { Editor, h_flex as h_flex2, h_resizable, Input, InputState, resizable_panel, v_flex as v_flex2 } from "gpui-base";
import {
  div as div3,
  image,
  svg as svg3,
  View
} from "gpui-kit";
import { appHome as appHome2, checking, exec as exec3, nextCommand, readTextFile as readTextFile2 } from "herdr";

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
var fileTreeContextItems = (input) => {
  const { fullPath, relPath, on, isDir, isMac } = input;
  const items = [];
  if (!isDir) {
    items.push({
      kind: "action",
      id: "file-tree-open",
      label: "Open",
      icon: "file-text",
      action: { kind: "open-file", file: { path: fullPath, on } }
    }, { kind: "separator" });
  }
  items.push({
    kind: "action",
    id: "file-tree-copy-rel",
    label: "Copy relative path",
    icon: "files",
    action: { kind: "copy-text", text: relPath }
  }, {
    kind: "action",
    id: "file-tree-copy-full",
    label: "Copy full path",
    icon: "file-text",
    action: { kind: "copy-text", text: fullPath }
  });
  if (isMac && on === null) {
    items.push({
      kind: "action",
      id: "file-tree-reveal-finder",
      label: "Reveal in Finder",
      icon: "folder",
      action: { kind: "open-finder", path: fullPath, reveal: !isDir }
    });
  }
  return items;
};
var fileToolbarContextItems = (input) => {
  const { fullPath, relPath, on, isMarkdown, mdSource, hasEditor, softWrap, isMac } = input;
  const top = [];
  if (isMarkdown) {
    top.push({
      kind: "action",
      id: "file-toolbar-toggle-md",
      label: mdSource ? "Preview Markdown" : "View source",
      icon: "file-text",
      action: { kind: "files-toggle-md" }
    });
  }
  if (hasEditor) {
    top.push({
      kind: "action",
      id: "file-toolbar-toggle-wrap",
      label: softWrap ? "Disable soft wrap" : "Enable soft wrap",
      icon: "layers",
      action: { kind: "files-toggle-wrap" }
    });
  }
  top.push({
    kind: "action",
    id: "file-toolbar-show-changes",
    label: "Show changes",
    icon: "git-compare",
    action: { kind: "show-panel-tab", tab: "changes" }
  });
  const bottom = [];
  if (relPath !== null && relPath !== "") {
    bottom.push({
      kind: "action",
      id: "file-toolbar-copy-rel",
      label: "Copy relative path",
      icon: "files",
      action: { kind: "copy-text", text: relPath }
    });
  }
  bottom.push({
    kind: "action",
    id: "file-toolbar-copy-path",
    label: "Copy path",
    icon: "file-text",
    action: { kind: "copy-text", text: fullPath }
  });
  if (isMac && on === null) {
    bottom.push({
      kind: "action",
      id: "file-toolbar-reveal-finder",
      label: "Reveal in Finder",
      icon: "folder",
      action: { kind: "open-finder", path: fullPath, reveal: true }
    });
  }
  return [...top, { kind: "separator" }, ...bottom];
};

// src/shared/view-state.ts
import { setShared, shared } from "herdr";

// src/shared/panel-tab-list.ts
var PINNED_TAB = "overview";
var ALL_TABS = ["overview", "agents", "issues", "notes", "files", "changes"];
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
var closeTab = (open, tab) => {
  const at = open.indexOf(tab);
  if (at < 0 || open.length < 2 || tab === PINNED_TAB)
    return { open, next: null };
  const rest = open.filter((other) => other !== tab);
  return { open: rest, next: rest[Math.min(at, rest.length - 1)] ?? null };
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
var panelShows = (child) => {
  const root = liveLayout();
  return findNode(root, RIGHT_PANEL)?.hidden !== true && findNode(root, RIGHT_STACK)?.active === child;
};
var showPanelFile = (file) => {
  const open = openFiles();
  if (!open.some((f) => sameFile(f, file)))
    setOpenFiles([...open, file]);
  setShownFile(file);
  run("layout.select", { stack: RIGHT_STACK, child: FILE_CHILD });
};
var replaceFilesTab = (file) => {
  const rest = openPanelTabs().filter((tab) => tab !== "files");
  if (rest.length > 0)
    setOpenPanelTabs(rest);
  showPanelFile(file);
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
var HERDR_TERMINAL_SIZE = 14;
var terminalFont = () => String(settings().font ?? "");
var terminalFontSize = () => Number(settings().font_size ?? HERDR_TERMINAL_SIZE);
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
var startRequest = () => {
  const value = shared6(START);
  if (!value)
    return null;
  const request = JSON.parse(String(value));
  return request;
};
var startPlace = (request) => request.places.find((p) => p.environmentId === request.environmentId);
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
var openFileTreeContextMenu = (input) => {
  const isMac = window2()?.platform === "macos";
  openContextMenu(fileTreeContextItems({ ...input, isMac }));
};
var openFileToolbarContextMenu = (input) => {
  const isMac = window2()?.platform === "macos";
  openContextMenu(fileToolbarContextItems({ ...input, isMac }));
};
var consumeFilesAction = () => {
  const raw = shared7(FILES_ACTION_KEY);
  if (raw !== "files-toggle-md" && raw !== "files-toggle-wrap")
    return null;
  setShared7(FILES_ACTION_KEY, null);
  return raw;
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
var isImageFile = (path) => IMAGE_EXTS.has(extensionOf(path));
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
var trimTrailingSlash = (value) => value.length > 1 ? value.replace(/\/+$/, "") : value;
var fileBreadcrumb = (filePath, rootCwd) => {
  const cleanFile = trimTrailingSlash(filePath);
  if (!cleanFile)
    return [];
  const cleanRoot = rootCwd ? trimTrailingSlash(rootCwd) : "";
  if (cleanRoot && (cleanFile === cleanRoot || cleanFile.startsWith(`${cleanRoot}/`))) {
    const rootLabel = cleanRoot.split("/").filter(Boolean).pop() ?? cleanRoot;
    const rel = cleanFile === cleanRoot ? "" : cleanFile.slice(cleanRoot.length + 1);
    const parts = rel ? rel.split("/").filter(Boolean) : [];
    const segments = [{ label: rootLabel, relPath: "", isFile: false }];
    for (let i = 0;i < parts.length; i++) {
      segments.push({
        label: parts[i] ?? "",
        relPath: parts.slice(0, i + 1).join("/"),
        isFile: i === parts.length - 1
      });
    }
    return segments;
  }
  const parts = cleanFile.split("/").filter(Boolean);
  const shown = parts.length > 3 ? parts.slice(-3) : parts;
  return shown.map((label, i) => ({
    label,
    relPath: "",
    isFile: i === shown.length - 1
  }));
};
var MARK_PRIORITY = new Map([
  ["U", 4],
  ["D", 3],
  ["M", 2],
  ["A", 1]
]);
var markRank = (mark) => mark ? MARK_PRIORITY.get(mark) ?? 0 : 0;
var dirtyFolderMarks = (marks, rootCwd) => {
  const out = {};
  if (!rootCwd)
    return out;
  const cleanRoot = trimTrailingSlash(rootCwd);
  const prefix = `${cleanRoot}/`;
  for (const [fullPath, mark] of Object.entries(marks)) {
    if (!fullPath.startsWith(prefix))
      continue;
    const parts = fullPath.slice(prefix.length).split("/").filter(Boolean);
    for (let i = 1;i < parts.length; i++) {
      const folder = parts.slice(0, i).join("/");
      if (markRank(mark) > markRank(out[folder]))
        out[folder] = mark;
    }
  }
  return out;
};
var MUTED_ENTRIES = new Set(["node_modules", "dist", "build", "target", ".turbo", ".next", ".cache", ".DS_Store"]);
var isMutedTreeEntry = (name) => MUTED_ENTRIES.has(name);
var subsequenceSpan = (haystack, needle) => {
  let first = -1;
  let cursor = 0;
  for (let i = 0;i < needle.length; i++) {
    const found = haystack.indexOf(needle[i] ?? "", cursor);
    if (found < 0)
      return -1;
    if (first < 0)
      first = found;
    cursor = found + 1;
  }
  return cursor - first;
};
var filterRepoFiles = (paths, query, limit = 80) => {
  const q = query.trim().toLowerCase();
  if (q === "")
    return paths.slice(0, limit);
  const ranked = [];
  for (const path of paths) {
    const lower = path.toLowerCase();
    const slash = lower.lastIndexOf("/");
    const name = slash >= 0 ? lower.slice(slash + 1) : lower;
    if (name.startsWith(q)) {
      ranked.push({ path, tier: 0, secondary: name.length, tie: path.length });
      continue;
    }
    const nameAt = name.indexOf(q);
    if (nameAt >= 0) {
      ranked.push({ path, tier: 1, secondary: nameAt, tie: name.length });
      continue;
    }
    const pathAt = lower.indexOf(q);
    if (pathAt >= 0) {
      ranked.push({ path, tier: 2, secondary: pathAt, tie: path.length });
      continue;
    }
    const span = subsequenceSpan(lower, q);
    if (span >= 0) {
      ranked.push({ path, tier: 3, secondary: span, tie: path.length });
    }
  }
  ranked.sort((a, b) => a.tier - b.tier || a.secondary - b.secondary || a.tie - b.tie || a.path.length - b.path.length || a.path.localeCompare(b.path));
  return ranked.slice(0, limit).map((item) => item.path);
};

// src/shared/icon-button.ts
import { div as div2, svg } from "gpui-kit";

// src/shared/tokens.ts
var RADIUS = 8;
var RADIUS_SMALL = 4;

// src/shared/icon-button.ts
var ICON = 16;
var SMALL_ICON = 14;
var icon = (name) => name.endsWith(".svg") ? name : `mods/workspace-chrome/${name}.svg`;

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

// src/shared/file-editor.ts
import { EditorState, TextView, v_flex } from "gpui-base";
import { theme } from "herdr";
var markdownView = (id, text, color, size) => v_flex().id(`${id}-scroll`).size_full().min_h(0).overflow_y_scrollbar().px(20).py(16).text_size(size).text_color(color).child(TextView.markdown(id, text).selectable(true));
var isMarkdown = (path) => /\.(md|markdown|mdx)$/i.test(path);
var LANG = new Map([
  ["ts", "js"],
  ["tsx", "js"],
  ["mts", "js"],
  ["cts", "js"],
  ["jsx", "js"],
  ["mjs", "js"],
  ["cjs", "js"],
  ["toml", "yaml"],
  ["yml", "yaml"],
  ["jsonc", "json"],
  ["svelte", "html"],
  ["vue", "html"],
  ["md", "markdown"],
  ["markdown", "markdown"],
  ["mdx", "markdown"],
  ["zsh", "bash"],
  ["sh", "bash"]
]);
var MAX_CHARS = 400000;
var editorState = (path, text, options) => {
  const t = theme();
  const ext = (path.includes(".") ? path.split(".").pop() ?? "txt" : "txt").toLowerCase();
  const language = options?.languageOverride ?? LANG.get(ext) ?? ext;
  return EditorState.new({
    language,
    readonly: true,
    font_family: terminalFont(),
    font_size: terminalFontSize(),
    value: cut(text, MAX_CHARS, `
… (file truncated)`),
    soft_wrap: options?.softWrap ?? true,
    syntax: {
      keyword: t.ansi5,
      string: t.ansi2,
      comment: t.dim,
      function: t.ansi4,
      type: t.ansi3,
      number: t.ansi1,
      constant: t.ansi6,
      variable: t.foreground,
      operator: t.ansi6,
      punctuation: t.muted,
      boolean: t.ansi1,
      "string.escape": t.ansi6,
      heading: t.ansi4,
      strong: t.foreground,
      emphasis: t.ansi5,
      code: t.ansi2,
      quote: t.muted,
      list: t.ansi6,
      link: t.accent ?? t.ansi4
    }
  });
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
import { theme as theme2 } from "herdr";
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
  for (const [key, value] of Object.entries(theme2())) {
    if (isColor(value))
      colors[key] = value;
  }
  for (const key of THEME_COLORS)
    colors[key] ??= colors["foreground"] ?? "#808080";
  if (!isTheme(colors))
    throw new Error("unreachable: every theme color was filled");
  return colors;
};

// src/mods/vibest-files/folder.ts
import { focused as focused2, panes as panes2, spaces as spaces4, watchFolder } from "herdr";

// src/mods/vibest-files/tree.ts
import { exec as exec2 } from "herdr";
var PER_FOLDER = 500;
var TOTAL = 5000;
var REPO_FILES_LIMIT = 4000;
var LIST = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
var FIND_FILES = 'find . \\( -name .git -o -name node_modules -o -name dist -o -name build -o -name target -o -name .turbo -o -name .next -o -name .cache \\) -prune -o -type f -print | sed "s|^\\./||" | head -n 4001';
var directory = async (path, on) => {
  const r = await exec2("sh", ["-c", LIST, "files", path], { on });
  if (r.code !== 0)
    throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\x00");
  const out = [];
  for (let i = 0;i + 1 < fields.length; i += 2)
    out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
};
var gitMarks = async (cwd, on) => {
  const marks = {};
  const top = await exec2("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
  if (top?.code !== 0)
    return { marks, more: 0 };
  const status = await exec2("git", [
    "--no-optional-locks",
    "-c",
    "core.fsmonitor=false",
    "status",
    "--porcelain=v1",
    "-z",
    "--no-renames",
    "--untracked-files=all"
  ], { cwd, on }).catch(() => null);
  if (status?.code !== 0)
    return { marks, more: 0 };
  const { shown, more } = cap(status.stdout.split("\x00").filter(Boolean), TOTAL);
  for (const entry of shown) {
    const xy = entry.slice(0, 2);
    marks[`${top.stdout.trim()}/${entry.slice(3)}`] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
  }
  return { marks, more };
};
var listed = (files) => {
  const { shown, more } = cap(files, REPO_FILES_LIMIT);
  return { files: shown, more };
};
var repoFiles = async (cwd, on) => {
  const git = await exec2("git", [
    "--no-optional-locks",
    "-c",
    "core.fsmonitor=false",
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z"
  ], { cwd, on }).catch(() => null);
  if (git?.code === 0) {
    return listed(git.stdout.split("\x00").filter(Boolean));
  }
  const found = await exec2("sh", ["-c", FIND_FILES, "files"], { cwd, on }).catch(() => null);
  if (found?.code !== 0)
    return { files: [], more: 0 };
  return listed(found.stdout.split(`
`).map((line) => line.trim()).filter(Boolean));
};

// src/mods/vibest-files/folder.ts
var WATCH_MS = 2000;

class Folder {
  where = { key: "", cwd: null, on: null };
  saved = new Map;
  entries = new Map;
  open = new Set;
  pending = new Set;
  marks = {};
  marksMore = 0;
  allFiles = [];
  allFilesMore = 0;
  allFilesLoaded = false;
  allFilesLoading = false;
  watched = null;
  loading = false;
  limited = false;
  error = null;
  at = 0;
  locate() {
    const start = startRequest();
    const place = start ? startPlace(start) : undefined;
    if (place) {
      const on = place.machine;
      return {
        key: JSON.stringify([place.environmentId, place.directory, on, place.projectId]),
        cwd: on === undefined ? null : place.directory || null,
        on: on ?? null
      };
    }
    const f = focused2();
    const pane = f?.pane ? panes2().find((p) => p.pane === f.pane) : null;
    if (pane?.mod)
      return this.where;
    const space = spaces4().find((s) => s.active);
    const on = space?.machine ?? null;
    const cwd = pane?.cwd || f?.cwd || space?.folder || null;
    return { key: JSON.stringify([cwd, on, space?.id]), cwd, on };
  }
  stale(ms) {
    return Date.now() - this.at > ms;
  }
  moved() {
    return this.locate().key !== this.where.key;
  }
  current(where) {
    return this.where === where && this.locate().key === where.key;
  }
  async loadFolder(path, where) {
    const entries = await directory(path ? `${where.cwd}/${path}` : where.cwd, where.on);
    if (!this.current(where) || path && !this.open.has(path))
      return;
    const used = [...this.entries].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL)
      this.limited = true;
  }
  watch(where, cx) {
    if (where.on || this.watched === where.cwd)
      return;
    this.watched = where.cwd;
    cx.spawn(async (spawned) => {
      try {
        while (this.where === where) {
          await watchFolder(where.cwd);
          if (this.current(where) && this.stale(WATCH_MS) && panelShows(FILE_CHILD))
            this.refresh(spawned);
        }
      } catch {
        if (this.where === where)
          this.watched = null;
      }
    });
  }
  refresh(cx) {
    const next = this.locate();
    if (next.key !== this.where.key) {
      if (this.where.key)
        this.saved.set(this.where.key, this.open);
      this.where = next;
      this.entries = new Map;
      this.open = new Set(this.saved.get(next.key));
      this.pending = new Set;
      this.marks = {};
      this.marksMore = 0;
      this.allFiles = [];
      this.allFilesMore = 0;
      this.allFilesLoaded = false;
      this.allFilesLoading = false;
      this.watched = null;
      this.error = null;
      this.limited = false;
      this.loading = false;
    }
    const where = this.where;
    if (!where.cwd || this.loading)
      return;
    this.at = Date.now();
    this.loading = true;
    this.limited = false;
    const reloadIndex = this.allFilesLoaded;
    cx.spawn(async (spawned) => {
      try {
        for (const path of ["", ...this.open]) {
          if (!this.current(where))
            return;
          await this.loadFolder(path, where);
        }
        const { marks, more } = await gitMarks(where.cwd, where.on);
        if (!this.current(where))
          return;
        this.marks = marks;
        this.marksMore = more;
        if (reloadIndex) {
          const { files, more: filesMore } = await repoFiles(where.cwd, where.on);
          if (!this.current(where))
            return;
          this.allFiles = files;
          this.allFilesMore = filesMore;
          this.allFilesLoaded = true;
        }
        this.error = null;
        this.watch(where, spawned);
      } catch {
        if (this.current(where))
          this.error = "Can't read this folder";
      } finally {
        if (this.where === where)
          this.loading = false;
        spawned.notify();
      }
    });
  }
  ensureAllFiles(cx) {
    const where = this.where;
    if (!where.cwd || this.allFilesLoaded || this.allFilesLoading)
      return;
    this.allFilesLoading = true;
    cx.spawn(async (spawned) => {
      try {
        const { files, more } = await repoFiles(where.cwd, where.on);
        if (!this.current(where))
          return;
        this.allFiles = files;
        this.allFilesMore = more;
        this.allFilesLoaded = true;
      } finally {
        if (this.where === where)
          this.allFilesLoading = false;
        spawned.notify();
      }
    });
  }
  revealFolder(relFolder, cx) {
    const where = this.where;
    if (!where.cwd || !relFolder)
      return;
    const parts = relFolder.split("/").filter(Boolean);
    const missing = [];
    for (let i = 1;i <= parts.length; i++) {
      const folder = parts.slice(0, i).join("/");
      this.open.add(folder);
      if (!this.entries.has(folder) && !this.pending.has(folder))
        missing.push(folder);
    }
    if (missing.length === 0) {
      cx.notify();
      return;
    }
    for (const folder of missing)
      this.pending.add(folder);
    cx.spawn(async (spawned) => {
      try {
        for (const folder of missing) {
          if (!this.current(where))
            return;
          await this.loadFolder(folder, where);
        }
      } catch {
        if (this.current(where))
          this.error = "Can't read this folder";
      } finally {
        if (this.where === where) {
          for (const folder of missing)
            this.pending.delete(folder);
        }
        spawned.notify();
      }
    });
    cx.notify();
  }
  reveal(filePath, cx) {
    const cwd = this.where.cwd;
    if (!cwd)
      return;
    const root = cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd;
    if (!filePath.startsWith(`${root}/`))
      return;
    const parts = filePath.slice(root.length + 1).split("/").filter(Boolean);
    if (parts.length < 2)
      return;
    this.revealFolder(parts.slice(0, -1).join("/"), cx);
  }
  collapseAll(cx) {
    for (const folder of this.open)
      this.entries.delete(folder);
    this.open.clear();
    cx.notify();
  }
  toggle(path, cx) {
    if (this.open.has(path)) {
      for (const folder of this.open)
        if (folder === path || folder.startsWith(`${path}/`)) {
          this.open.delete(folder);
          this.entries.delete(folder);
        }
    } else {
      this.open.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const where = this.where;
        this.pending.add(path);
        cx.spawn(async (spawned) => {
          try {
            await this.loadFolder(path, where);
          } catch {
            if (this.current(where))
              this.error = "Can't read this folder";
          } finally {
            if (this.where === where)
              this.pending.delete(path);
            spawned.notify();
          }
        });
      }
    }
    cx.notify();
  }
}

// src/mods/vibest-files/index.ts
var REFRESH_MS = 1e4;
var TOOLBAR_H = 36;
var TREE_ROW_H = 26;
var TREE_INDENT = 14;
var FILTER_LIMIT = 80;
var CHANGED_LIMIT = 60;
var PREVIEW_DIR = "cache/vibest-file-preview";
var COPY_PREVIEW = 'src=$1; dst=$2; [ -f "$src" ] || exit 1; mkdir -p "${dst%/*}"; cmp -s "$src" "$dst" || cp "$src" "$dst"';
var emptyLoaded = (message = "") => ({
  state: null,
  markdown: null,
  rawText: null,
  imagePath: null,
  message
});
var dirOf = (relPath) => {
  const slash = relPath.lastIndexOf("/");
  return slash > 0 ? relPath.slice(0, slash) : "";
};
var relativeToRoot = (filePath, cwd) => {
  if (!cwd)
    return null;
  const root = cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd;
  return filePath.startsWith(`${root}/`) ? filePath.slice(root.length + 1) : null;
};
var rootLabelOf = (cwd) => {
  if (!cwd)
    return "Files";
  const clean = cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd;
  return clean.split("/").filter(Boolean).pop() ?? clean;
};
var markColor = (t, mark) => mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.ansi3 ?? t.blocked;
var previewCachePath = (filePath) => {
  const ext = (filePath.split(".").pop() ?? "img").toLowerCase().replace(/[^a-z0-9]/g, "");
  const safe = filePath.replaceAll(/[^A-Za-z0-9]+/g, "_").slice(-80);
  return `${PREVIEW_DIR}/${safe}.${ext || "img"}`;
};
var toolbarIconButton = (t, id, iconPath, tip, options) => {
  const accent = Boolean(options.accent);
  const accentColor = t.accent ?? t.ansi4;
  return h_flex2().id(id).size(26).flex_none().items_center().justify_center().rounded(RADIUS).cursor_pointer().tooltip(tip).when(accent, (el) => el.bg(tint(accentColor, "1f")).text_color(accentColor).hover((s) => s.bg(tint(accentColor, "33")))).when(!accent, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))).on_click((_e, cx) => options.onClick(cx)).child(svg3(iconPath).size(ICON).flex_none());
};
var treeToolButton = (t, id, iconPath, tip, onClick) => h_flex2().id(id).size(26).flex_none().items_center().justify_center().rounded(RADIUS).border(1).border_color(t.border).bg(t.hover).text_color(t.muted).hover((s) => s.bg(t.selected).text_color(t.foreground)).cursor_pointer().tooltip(tip).on_click((_e, cx) => onClick(cx)).child(svg3(iconPath).size(SMALL_ICON).flex_none());

class Files extends View {
  folder;
  handle;
  filterInput;
  inputFocused = false;
  editorFocused = false;
  filter = "";
  treeOpen = true;
  mdSource = false;
  softWrap = true;
  key = "";
  loaded = emptyLoaded();
  init(_props, cx) {
    this.folder = new Folder;
    this.handle = cx.focus_handle();
    this.inputFocused = false;
    this.editorFocused = false;
    this.filter = "";
    this.treeOpen = viewState.filesTreeOpen.get();
    this.mdSource = false;
    this.softWrap = true;
    this.key = "";
    this.loaded = emptyLoaded();
    this.filterInput = InputState.new({ placeholder: "Filter files…" });
    this.filterInput.on("focus", (_e, focused) => {
      this.inputFocused = true;
      setPanelFocus("files", true);
      focused.notify();
    });
    this.filterInput.on("blur", (_e, blurred) => {
      this.inputFocused = false;
      setPanelFocus("files", this.handle.is_focused() || this.editorFocused);
      blurred.notify();
    });
    this.filterInput.on("change", (_e, changed) => {
      this.filter = this.filterInput.value();
      if (this.filter.trim() !== "")
        this.folder.ensureAllFiles(changed);
      changed.notify();
    });
    this.filterInput.on("submit", (_e, submitted) => {
      const cwd = this.folder.where.cwd;
      if (!cwd || this.filter.trim() === "")
        return;
      const first = filterRepoFiles(this.folder.allFiles, this.filter, 1)[0];
      if (!first)
        return;
      const root = cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd;
      this.open(`${root}/${first}`, this.folder.where.on, submitted);
    });
    if (checking())
      return;
    cx.spawn(async () => {
      for (;; ) {
        if (await nextCommand() === "focus") {
          this.handle.focus();
          setPanelFocus("files", true);
        }
      }
    });
    cx.timer.every(REFRESH_MS, (ticked) => {
      if (panelShows(FILE_CHILD))
        this.folder.refresh(ticked);
    });
  }
  close() {
    this.inputFocused = false;
    this.editorFocused = false;
    setPanelFocus("files", false);
    this.loaded.state?.release();
    this.filterInput.release();
    this.handle.release();
  }
  attachEditor(state) {
    state.on("focus", (_e, focused) => {
      this.editorFocused = true;
      setPanelFocus("files", true);
      focused.notify();
    });
    state.on("blur", (_e, blurred) => {
      this.editorFocused = false;
      setPanelFocus("files", this.handle.is_focused() || this.inputFocused);
      blurred.notify();
    });
    return state;
  }
  setTreeOpen(open, cx) {
    this.treeOpen = open;
    viewState.filesTreeOpen.set(open);
    cx.notify();
  }
  open(path, on, cx) {
    if (shownFile() === null)
      replaceFilesTab({ path, on });
    else
      showPanelFile({ path, on });
    this.folder.reveal(path, cx);
  }
  toggleMarkdownMode(file, cx) {
    this.mdSource = !this.mdSource;
    if (this.mdSource && this.loaded.state === null && this.loaded.rawText !== null) {
      this.loaded.state = this.attachEditor(editorState(file.path, this.loaded.rawText, {
        softWrap: this.softWrap,
        languageOverride: "markdown"
      }));
    }
    cx.notify();
  }
  toggleSoftWrap(cx) {
    this.softWrap = !this.softWrap;
    this.loaded.state?.set_soft_wrap(this.softWrap);
    cx.notify();
  }
  follow(file, cx) {
    const key = file ? `${file.on ?? ""}:${file.path}` : "";
    if (key === this.key || checking())
      return;
    this.key = key;
    this.editorFocused = false;
    this.loaded.state?.release();
    if (file === null) {
      this.loaded = emptyLoaded();
      return;
    }
    this.folder.reveal(file.path, cx);
    if (isImageFile(file.path)) {
      if (file.on !== null) {
        this.loaded = emptyLoaded("Remote image preview is not available");
        return;
      }
      const loaded = emptyLoaded("Loading image…");
      this.loaded = loaded;
      const relCache = previewCachePath(file.path);
      const dest = `${appHome2()}/${relCache}`;
      cx.spawn(async (spawned) => {
        try {
          const result = await exec3("sh", ["-c", COPY_PREVIEW, "preview", file.path, dest]);
          if (this.loaded !== loaded)
            return;
          if (result.code === 0) {
            loaded.imagePath = relCache;
            loaded.message = "";
          } else {
            loaded.message = "Unable to load image preview";
          }
        } catch {
          if (this.loaded === loaded)
            loaded.message = "Unable to load image preview";
        } finally {
          spawned.notify();
        }
      });
      return;
    }
    const loaded = emptyLoaded("Loading file…");
    this.loaded = loaded;
    cx.spawn(async (spawned) => {
      try {
        const text = await readTextFile2(file.path, { on: file.on });
        if (this.loaded !== loaded)
          return;
        if (text === null) {
          loaded.message = "This file is no longer available";
        } else if (text.includes("\x00")) {
          loaded.message = "Binary file · no text preview";
        } else if (isMarkdown(file.path)) {
          loaded.rawText = text;
          loaded.markdown = text;
          loaded.message = "";
          if (this.mdSource) {
            loaded.state = this.attachEditor(editorState(file.path, text, {
              softWrap: this.softWrap,
              languageOverride: "markdown"
            }));
          }
        } else {
          loaded.rawText = text;
          loaded.message = "";
          loaded.state = this.attachEditor(editorState(file.path, text, { softWrap: this.softWrap }));
        }
      } catch {
        if (this.loaded === loaded)
          loaded.message = "Cannot preview this file (binary, too large, or unreadable)";
      } finally {
        spawned.notify();
      }
    });
  }
  toolbar(file, treeVisible, t) {
    const folder = this.folder;
    const isMd = file !== null && isMarkdown(file.path) && this.loaded.rawText !== null;
    const hasEditor = this.loaded.state !== null && (!isMd || this.mdSource);
    const segments = file !== null ? fileBreadcrumb(file.path, folder.where.cwd) : [];
    const remoteMachine = file ? file.on : folder.where.on;
    return h_flex2().id("files-toolbar").h(TOOLBAR_H).w_full().flex_none().px(10).gap(6).items_center().bg(t.background).border_b(1).border_color(t.border).child(h_flex2().flex_1().min_w(0).gap(4).items_center().overflow_hidden().when(file !== null, (el) => el.children(segments.flatMap((seg, idx) => {
      const items = [];
      if (idx > 0) {
        items.push(div3().flex_none().text_size(SMALL()).text_color(t.dim).child("/"));
      }
      if (seg.isFile) {
        items.push(div3().flex_initial().min_w(0).truncate().font_semibold().text_size(TEXT()).text_color(t.foreground).tooltip(file?.path ?? "").child(seg.label));
      } else {
        const canReveal = seg.relPath !== "" || idx === 0;
        items.push(div3().id(`crumb-${idx}`).flex_none().text_size(SMALL()).text_color(t.muted).when(canReveal, (node) => node.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => {
          this.setTreeOpen(true, cx);
          if (seg.relPath)
            folder.revealFolder(seg.relPath, cx);
        })).child(seg.label));
      }
      return items;
    }))).when(file === null, (el) => el.child(svg3("mods/files/folder.svg").size(ICON).flex_none().text_color(t.muted)).child(div3().flex_initial().min_w(0).truncate().font_semibold().text_size(TEXT()).text_color(t.foreground).child(rootLabelOf(folder.where.cwd)))).when(remoteMachine !== null, (el) => el.child(div3().flex_none().px(6).py(1).rounded(RADIUS_SMALL).bg(t.hover).border(1).border_color(t.border).text_size(SMALL()).text_color(t.muted).child(remoteMachine ?? "")))).child(h_flex2().flex_none().gap(4).items_center().when(file !== null, (el) => el.child(toolbarIconButton(t, "files-more-actions", "mods/vibest-files/ellipsis.svg", "File actions", {
      onClick: () => {
        if (!file)
          return;
        openFileToolbarContextMenu({
          fullPath: file.path,
          relPath: relativeToRoot(file.path, folder.where.cwd),
          on: file.on,
          isMarkdown: isMd,
          mdSource: this.mdSource,
          hasEditor,
          softWrap: this.softWrap
        });
      }
    }))).when(file === null, (el) => el.child(toolbarIconButton(t, "files-show-changes", icon("git-compare"), "Show changes", {
      onClick: () => showPanelTab("changes")
    }))).child(toolbarIconButton(t, "files-toggle-tree", icon("sidebar"), treeVisible ? "Hide files" : "Show files", {
      accent: treeVisible,
      onClick: (cx) => this.setTreeOpen(!treeVisible, cx)
    })));
  }
  indentGuides(depth, t) {
    const guides = [];
    const lineColor = tint(t.border, "99");
    for (let i = 0;i < depth; i++) {
      guides.push(div3().w(TREE_INDENT).h_full().flex_none().pl(6).child(div3().w(1).h_full().bg(lineColor)));
    }
    return guides;
  }
  rows(prefix, depth, out, t, shown, folderMarks) {
    if (out.length >= TOTAL || depth > 40)
      return out;
    const folder = this.folder;
    const cwd = folder.where.cwd ?? "";
    const root = cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd;
    for (const entry of folder.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL)
        break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      const open = folder.open.has(path);
      const full = `${root}/${path}`;
      const mark = folder.marks[full];
      const dirMark = entry.dir ? folderMarks[path] : undefined;
      const on = !entry.dir && shown?.path === full && shown.on === folder.where.on;
      const muted = !on && isMutedTreeEntry(entry.name);
      out.push(h_flex2().id(`file-${path}`).h(TREE_ROW_H).flex_none().pl(ROW_X).pr(ROW_X).gap(4).items_center().rounded(RADIUS).cursor_pointer().when(on, (el) => el.bg(t.selected).text_color(t.foreground)).when(!on, (el) => el.text_color(muted ? t.dim : t.foreground).hover((s) => s.bg(t.hover))).on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openFileTreeContextMenu({ fullPath: full, relPath: path, on: folder.where.on, isDir: entry.dir });
      }).on_click((_e, cx) => entry.dir ? folder.toggle(path, cx) : this.open(full, folder.where.on, cx)).children(this.indentGuides(depth, t)).when(entry.dir, (el) => el.child(h_flex2().size(ICON).flex_none().items_center().justify_center().child(svg3(`mods/files/chevron-${open ? "down" : "right"}.svg`).size(SMALL_ICON).text_color(t.dim))).child(svg3("mods/files/folder.svg").size(ICON).flex_none().text_color(muted ? t.dim : t.muted))).when(!entry.dir, (el) => el.child(fileBadge(t, entry.name))).child(div3().flex_1().min_w(0).truncate().child(entry.name)).when(Boolean(mark), (el) => el.child(div3().flex_none().text_size(SMALL()).font_semibold().text_color(markColor(t, mark ?? "")).child(mark ?? ""))).when(!mark && Boolean(dirMark), (el) => el.child(div3().size(6).flex_none().rounded_full().bg(markColor(t, dirMark ?? "")))));
      if (entry.dir && open)
        this.rows(path, depth + 1, out, t, shown, folderMarks);
    }
    return out;
  }
  filteredRows(t, shown) {
    const folder = this.folder;
    const cwd = folder.where.cwd ?? "";
    const root = cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd;
    const { shown: matches, more } = cap(filterRepoFiles(folder.allFiles, this.filter, FILTER_LIMIT + 1), FILTER_LIMIT);
    const notes = [
      ...more > 0 ? [`Showing the first ${FILTER_LIMIT} matches; type more to narrow them`] : [],
      ...folder.allFilesMore > 0 ? [`Search covers the first ${REPO_FILES_LIMIT.toLocaleString("en-US")} files of this folder`] : []
    ].map((note) => div3().px(ROW_X).py(ROW_Y).text_size(SMALL()).text_color(t.dim).child(note));
    if (folder.allFilesLoading && folder.allFiles.length === 0) {
      return [div3().px(ROW_X).py(ROW_Y).text_size(SMALL()).text_color(t.dim).child("Indexing files…")];
    }
    if (matches.length === 0) {
      return [div3().px(ROW_X).py(ROW_Y).text_size(SMALL()).text_color(t.dim).child("No matching files"), ...notes];
    }
    const rows = matches.map((relPath) => {
      const full = `${root}/${relPath}`;
      const parent = dirOf(relPath);
      const mark = folder.marks[full];
      const on = shown?.path === full && shown.on === folder.where.on;
      return h_flex2().id(`filter-${relPath}`).h(TREE_ROW_H).flex_none().px(ROW_X).gap(6).items_center().rounded(RADIUS).cursor_pointer().tooltip(relPath).when(on, (el) => el.bg(t.selected).text_color(t.foreground)).when(!on, (el) => el.text_color(t.foreground).hover((s) => s.bg(t.hover))).on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openFileTreeContextMenu({ fullPath: full, relPath, on: folder.where.on, isDir: false });
      }).on_click((_e, cx) => this.open(full, folder.where.on, cx)).child(fileBadge(t, relPath)).child(div3().flex_none().child(fileName(relPath))).when(parent !== "", (el) => el.child(div3().flex_1().min_w(0).truncate().text_size(SMALL()).text_color(t.dim).child(parent))).when(parent === "", (el) => el.child(div3().flex_1().min_w(0))).when(Boolean(mark), (el) => el.child(div3().flex_none().text_size(SMALL()).font_semibold().text_color(markColor(t, mark ?? "")).child(mark ?? "")));
    });
    return [...rows, ...notes];
  }
  treePanel(t, file) {
    const folder = this.folder;
    const filtering = this.filter.trim() !== "";
    const folderMarks = filtering ? {} : dirtyFolderMarks(folder.marks, folder.where.cwd);
    const empty = folder.error || (folder.loading ? "Loading files…" : folder.where.cwd ? "No files" : "No folder");
    const listChildren = filtering ? this.filteredRows(t, file) : this.rows("", 0, [], t, file, folderMarks);
    return v_flex2().size_full().min_h(0).border_l(1).border_color(t.border).child(h_flex2().p(6).gap(4).flex_none().items_center().border_b(1).border_color(t.border).child(h_flex2().flex_1().min_w(0).h(26).px(6).gap(4).items_center().rounded(RADIUS).bg(t.hover).border(1).border_color(t.border).on_mouse_down("left", (_e, clicked) => clicked.stop_propagation()).child(svg3(icon("search")).size(SMALL_ICON).flex_none().text_color(t.dim)).child(Input.new(this.filterInput).flex_1().min_w(0).h_full().text_size(SMALL()).text_color(t.foreground)).when(this.filter !== "", (el) => el.child(h_flex2().id("files-filter-clear").size(16).flex_none().items_center().justify_center().rounded(RADIUS_SMALL).text_color(t.dim).hover((s) => s.bg(t.border).text_color(t.foreground)).cursor_pointer().on_click((_e, cx) => {
      this.filterInput.set_value("");
      this.filter = "";
      cx.notify();
    }).child(svg3(icon("x")).size(SMALL_ICON))))).when(!filtering && folder.open.size > 0, (el) => el.child(treeToolButton(t, "files-collapse-all", icon("minus"), "Collapse all folders", (cx) => folder.collapseAll(cx)))).child(treeToolButton(t, "files-refresh", "mods/vibest-agents/refresh-cw.svg", "Refresh files", (cx) => folder.refresh(cx)))).child(v_flex2().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().p(PANE_INSET).children(listChildren).when(!filtering && (Boolean(folder.error) || !folder.entries.get("")?.length), (el) => el.child(div3().px(ROW_X).py(ROW_Y).text_size(TEXT()).text_color(t.dim).child(empty))).when(!filtering && folder.limited, (el) => el.child(div3().px(ROW_X).py(ROW_Y).text_size(SMALL()).text_color(t.dim).child(`File list limited to ${PER_FOLDER} entries per folder and ${TOTAL.toLocaleString("en-US")} total`))));
  }
  emptyViewer(t) {
    const folder = this.folder;
    const cwd = folder.where.cwd;
    const root = cwd ? cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd : "";
    const prefix = root ? `${root}/` : "";
    const { shown: changed, more } = cap(root ? Object.entries(folder.marks).filter(([full]) => full.startsWith(prefix)).map(([full, mark]) => ({ full, rel: full.slice(prefix.length), mark })).sort((a, b) => a.rel.localeCompare(b.rel)) : [], CHANGED_LIMIT);
    const total = changed.length + more;
    const counted = folder.marksMore > 0 ? `${total}+` : `${total}`;
    if (changed.length > 0) {
      return v_flex2().id("files-empty-changed").size_full().min_h(0).overflow_y_scrollbar().p(20).gap(10).child(h_flex2().items_center().justify_between().gap(8).child(h_flex2().gap(6).items_center().child(svg3(icon("git-compare")).size(ICON).flex_none().text_color(t.muted)).child(div3().font_semibold().text_size(TEXT()).text_color(t.foreground).child(`Changed files (${counted})`))).child(div3().id("files-empty-open-changes").text_size(SMALL()).text_color(t.accent ?? t.ansi4).hover((s) => s.text_color(t.foreground)).cursor_pointer().on_click(() => showPanelTab("changes")).child("Open diff →"))).child(v_flex2().gap(2).children(changed.map((item) => {
        const parent = dirOf(item.rel);
        return h_flex2().id(`changed-${item.rel}`).h(TREE_ROW_H).px(8).gap(6).items_center().rounded(RADIUS).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.open(item.full, folder.where.on, cx)).child(fileBadge(t, item.rel)).child(div3().flex_none().text_color(t.foreground).child(fileName(item.rel))).when(parent !== "", (el) => el.child(div3().flex_1().min_w(0).truncate().text_size(SMALL()).text_color(t.dim).child(parent))).when(parent === "", (el) => el.child(div3().flex_1().min_w(0))).child(div3().flex_none().text_size(SMALL()).font_semibold().text_color(markColor(t, item.mark)).child(item.mark));
      }))).when(more > 0 || folder.marksMore > 0, (el) => el.child(div3().px(8).text_size(SMALL()).text_color(t.dim).child(`Showing ${changed.length} of ${counted}; Open diff shows them all`)));
    }
    return v_flex2().size_full().gap(8).items_center().justify_center().px(20).text_color(t.dim).child(svg3("mods/files/folder.svg").size(20).text_color(t.muted)).child(div3().font_semibold().text_size(TEXT()).text_color(t.foreground).child(rootLabelOf(cwd))).child(div3().text_size(SMALL()).child("Pick or filter a file on the right"));
  }
  viewer(file, t) {
    if (file === null)
      return this.emptyViewer(t);
    if (this.loaded.imagePath !== null) {
      return v_flex2().id(`image-${this.key}`).size_full().min_h(0).overflow_y_scrollbar().p(20).gap(12).items_center().justify_center().child(div3().p(8).rounded(RADIUS).bg(t.hover).border(1).border_color(t.border).child(image(this.loaded.imagePath).max_w_full().max_h(480).rounded(RADIUS_SMALL))).child(v_flex2().gap(2).items_center().child(div3().font_semibold().text_size(TEXT()).text_color(t.foreground).child(fileName(file.path))).child(div3().text_size(SMALL()).text_color(t.dim).child(file.path)));
    }
    if (this.loaded.markdown !== null && !this.mdSource) {
      return markdownView(`file-${this.key}`, this.loaded.markdown, t.foreground, terminalFontSize());
    }
    if (this.loaded.state !== null) {
      return div3().size_full().on_mouse_down("left", (_e, clicked) => clicked.stop_propagation()).child(Editor.new(this.loaded.state).size_full());
    }
    return div3().size_full().px(PANE_TEXT_X).py(PANE_TEXT_Y).text_color(t.dim).child(this.loaded.message);
  }
  render(cx) {
    const folder = this.folder;
    if (!checking() && (folder.moved() || folder.stale(REFRESH_MS)) && panelShows(FILE_CHILD))
      folder.refresh(cx);
    const t = themeColors();
    const file = shownFile();
    this.follow(file, cx);
    if (!checking()) {
      setPanelFocus("files", this.handle.is_focused() || this.inputFocused || this.editorFocused);
      const action = consumeFilesAction();
      if (action === "files-toggle-md" && file !== null)
        this.toggleMarkdownMode(file, cx);
      else if (action === "files-toggle-wrap")
        this.toggleSoftWrap(cx);
    }
    const treeVisible = this.treeOpen || file === null;
    return v_flex2().id("files").size_full().min_h(0).rounded(RADIUS).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(TEXT()).track_focus(this.handle).on_mouse_down("left", (_e, clicked) => {
      this.handle.focus();
      setPanelFocus("files", true);
      clicked.notify();
    }).on_key_down((e, keyed) => {
      if (e.keystroke !== "cmd-w")
        return;
      keyed.stop_propagation();
      if (closeActivePanelTab()) {
        markPanelClosedNow();
        this.handle.focus();
        keyed.notify();
      }
    }).child(this.toolbar(file, treeVisible, t)).when(treeVisible, (el) => el.child(h_resizable("vibest-files-body").flex_1().min_h(0).child(resizable_panel().child(this.viewer(file, t))).child(resizable_panel().size(236).size_range(176, 420).child(this.treePanel(t, file))))).when(!treeVisible, (el) => el.child(div3().flex_1().min_h(0).size_full().child(this.viewer(file, t))));
  }
}
export {
  Files as default
};
