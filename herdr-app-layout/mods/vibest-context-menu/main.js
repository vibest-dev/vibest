// src/mods/vibest-context-menu/index.ts
import { h_flex, v_flex } from "gpui-base";
import { div as div3, svg as svg2, View } from "gpui-kit";
import { closeOverlay, panes as panes2, props, terminals } from "herdr";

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
var firstActionIndex = (items) => {
  const index = items.findIndex((item) => item.kind === "action");
  return index >= 0 ? index : null;
};
var nextContextIndex = (items, current, direction) => {
  const actions = items.flatMap((item, index) => item.kind === "action" ? [index] : []);
  if (actions.length === 0)
    return null;
  const at = current === null ? -1 : actions.indexOf(current);
  if (at === -1)
    return direction === "down" ? actions[0] ?? null : actions.at(-1) ?? null;
  const next = (at + (direction === "down" ? 1 : actions.length - 1)) % actions.length;
  return actions[next] ?? null;
};
var terminalContextItems = (input) => {
  const { terminal, toProgram, parentName, spaceTabId } = input;
  const items = [
    toProgram ? {
      kind: "action",
      id: "terminal-right-click-menu",
      label: "Use this menu again",
      icon: "terminal",
      action: { kind: "terminal-right-click", terminal, to: "menu" }
    } : {
      kind: "action",
      id: "terminal-right-click-program",
      label: "Send right-clicks to app",
      icon: "terminal",
      action: { kind: "terminal-right-click", terminal, to: "program" }
    }
  ];
  if (parentName !== null) {
    items.push({
      kind: "action",
      id: "terminal-park",
      label: `Send back to ${parentName}`,
      icon: "terminal",
      action: { kind: "park-terminal", terminal }
    });
  }
  if (spaceTabId === null)
    return items;
  return [
    ...items,
    { kind: "separator" },
    {
      kind: "action",
      id: "terminal-close-tab",
      label: "Close tab",
      icon: "x",
      action: { kind: "close-space-tab", tabId: spaceTabId }
    }
  ];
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
var anyPanelFocused = (map) => Object.values(map).some(Boolean);

// src/shared/panel-focus.ts
var FOCUS_KEY = SIGNAL.panelFocus;
var CLOSED_AT_KEY = SIGNAL.panelClosedAt;
var readFocusMap = () => parsePanelFocus(String(shared4(FOCUS_KEY) ?? ""));
var isPanelFocused = () => anyPanelFocused(readFocusMap());
var clearPanelFocus = () => {
  if (!isPanelFocused())
    return;
  setShared4(FOCUS_KEY, "");
};

// src/shared/project-space.ts
var TAB_PREFIX = "vibest-";
var local = (id) => id.slice(id.indexOf("/") + 1);
var isProjectTab = (tab) => local(tab ?? "").startsWith(TAB_PREFIX);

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
var MAIN = "main";
var setStart = (request) => setShared6(START, request ? JSON.stringify(request) : null);
var STOPPED = SIGNAL.stoppedShown;
var setStopped = (ref) => {
  if (ref !== null || shared6(STOPPED))
    setShared6(STOPPED, ref ? JSON.stringify(ref) : null);
};
var showStart = (request) => {
  setStopped(null);
  setStart(request);
  run2("layout.select", { stack: MAIN, child: request ? "start" : "terminals" });
};
var showTabs = () => {
  clearPanelFocus();
  showStart(null);
};

// src/shared/context-menu.ts
var CONTEXT_ACTION_KEY = SIGNAL.contextAction;
var FILES_ACTION_KEY = SIGNAL.filesAction;
var QUOTE_ACTION_KEY = SIGNAL.quoteAction;
var queueContextAction = (action) => {
  setShared7(CONTEXT_ACTION_KEY, JSON.stringify(action));
};
var executeContextAction = (action) => {
  switch (action.kind) {
    case "open-space":
      showTabs();
      run3("space.new", { folder: action.directory, machine: action.machine });
      return;
    case "open-new-menu":
    case "copy-text":
    case "open-finder":
    case "close-project-tab":
    case "close-other-project-tabs":
      queueContextAction(action);
      return;
    case "terminal-right-click":
      run3("terminal.right_click", { terminal: action.terminal, to: action.to });
      return;
    case "park-terminal":
      run3("terminal.park", { terminal: action.terminal });
      return;
    case "rename-tab":
      run3("tab.rename", { id: action.tabId });
      return;
    case "close-space-tab":
      run3("tab.close", { id: action.tabId });
      return;
    case "close-other-space-tabs": {
      const space = spaces3().find((s) => s.id === action.spaceId);
      if (!space)
        return;
      for (const tab of space.tabs) {
        if (tab.id !== action.keepTabId)
          run3("tab.close", { id: tab.id });
      }
      return;
    }
    case "close-start-tab":
      showTabs();
      return;
    case "close-panel-tab": {
      const child = findNode(liveLayout(), RIGHT_STACK)?.active;
      const shown = child === FILE_CHILD && shownFile() !== null ? null : shownPanelTab(child);
      const { open, next } = closeTab(openPanelTabs(), action.tab);
      setOpenPanelTabs(open);
      if (action.tab === shown && next !== null)
        showPanelTab(next);
      return;
    }
    case "close-other-panel-tabs":
      setOpenPanelTabs([action.keepTab]);
      setOpenFiles([]);
      setShownFile(null);
      showPanelTab(action.keepTab);
      return;
    case "close-panel-file": {
      const child = findNode(liveLayout(), RIGHT_STACK)?.active;
      const showing = child === FILE_CHILD && sameFile(action.file, shownFile());
      closePanelFile(action.file, showing);
      return;
    }
    case "close-other-panel-files": {
      const first = openPanelTabs()[0] ?? "agents";
      setOpenPanelTabs([first]);
      setOpenFiles([action.keepFile]);
      showPanelFile(action.keepFile);
      return;
    }
    case "open-file":
      showPanelFile(action.file);
      return;
    case "show-panel-tab":
      showPanelTab(action.tab);
      return;
    case "files-toggle-md":
    case "files-toggle-wrap":
      setShared7(FILES_ACTION_KEY, action.kind);
      return;
    case "quote-reply":
      setShared7(QUOTE_ACTION_KEY, action.text);
      return;
    case "archive-project":
      run3(`vibest-sidebar.archive:${action.projectKey}`);
      return;
    case "hide-right-panel":
      run3("layout.hide", { id: RIGHT_PANEL });
  }
};

// src/shared/icon-button.ts
import { div as div2, svg } from "gpui-kit";

// src/shared/tokens.ts
var RADIUS = 8;

// src/shared/icon-button.ts
var SMALL_ICON = 14;
var icon = (name) => name.endsWith(".svg") ? name : `mods/workspace-chrome/${name}.svg`;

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
// src/mods/vibest-context-menu/index.ts
var terminalMenu = (target) => {
  const all = terminals();
  const term = all.find((t) => t.address === target?.terminal);
  if (!term)
    return [];
  const parent = term.parent ? all.find((t) => t.address === term.parent) : undefined;
  const tab = panes2().find((p) => p.pane === target?.pane)?.tab ?? null;
  return terminalContextItems({
    terminal: term.address,
    toProgram: term.labels?.["herdr.right-click"] === "program",
    parentName: parent ? parent.name || parent.address : null,
    spaceTabId: tab !== null && !isProjectTab(tab) ? tab : null
  });
};
var menuItems = (p) => p.items ?? (p.tab === "pane" ? terminalMenu(p.target) : []);

class VibestContextMenu extends View {
  handle;
  at = null;
  init(_props, cx) {
    this.at = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }
  menuProps() {
    const raw = props();
    return raw ?? {};
  }
  close() {
    const overlay = this.menuProps().overlay;
    if (overlay)
      closeOverlay(overlay);
  }
  runItem(item) {
    if (!item || item.kind !== "action")
      return;
    this.close();
    executeContextAction(item.action);
  }
  row(t, item, index) {
    const active = this.at === index;
    const hoverBg = t.border.length === 7 ? `${t.border}cc` : t.border;
    return h_flex().id(`context-menu-${item.id}`).h(CONTEXT_ROW_H).px(8).gap(8).rounded(RADIUS).items_center().flex_none().text_color(t.foreground).cursor_pointer().when(active, (el) => el.bg(hoverBg)).hover((s) => s.bg(hoverBg)).on_hover((on, cx) => {
      if (on) {
        if (this.at === index)
          return;
        this.at = index;
        cx.notify();
        return;
      }
      if (this.at !== index)
        return;
      this.at = null;
      cx.notify();
    }).on_click(() => this.runItem(item)).when(Boolean(item.icon), (el) => el.child(svg2(icon(item.icon)).size(SMALL_ICON).flex_none().text_color(active ? t.foreground : t.muted))).child(div3().flex_1().min_w(0).truncate().child(item.label)).when(Boolean(item.shortcut), (el) => el.child(div3().flex_none().text_size(SMALL()).text_color(t.dim).child(item.shortcut)));
  }
  render() {
    const t = themeColors();
    const items = menuItems(this.menuProps());
    return v_flex().id("vibest-context-menu").w_full().h(contextMenuHeight(items)).bg(t.popover).p(5).text_size(TEXT()).track_focus(this.handle).on_key_down((e, cx) => {
      if (e.key === "escape")
        return this.close();
      if (e.key === "enter") {
        const index = this.at ?? firstActionIndex(items);
        if (index !== null)
          this.runItem(items[index]);
        return;
      }
      if (e.key !== "down" && e.key !== "up")
        return;
      this.at = nextContextIndex(items, this.at, e.key);
      cx.notify();
    }).children(items.map((item, idx) => item.kind === "separator" ? div3().id(`context-sep-${idx}`).h(1).mx(4).my(4).flex_none().bg(t.border) : this.row(t, item, idx)));
  }
}
export {
  VibestContextMenu as default
};
