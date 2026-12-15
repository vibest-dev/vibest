// src/mods/vibest-agents/index.ts
import { InputState as InputState2 } from "gpui-base";
import { View } from "gpui-kit";
import { checking, nextCommand, panes as panes2 } from "herdr";

// src/shared/panel-focus.ts
import { setShared, shared } from "herdr";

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
var sameSession = (a, b) => a.environmentId === b.environmentId && a.sessionId === b.sessionId;
var NOT_CONNECTED = "Not connected to vibest";
var MODS_OUTDATED = "The vibest mods need updating to match vibest";
var REFUSED = "vibest refused the connection";
var CANNOT_WATCH = new Set([NOT_CONNECTED, MODS_OUTDATED, REFUSED]);
var shownStatus = (s) => s.status === "unknown" && s.session.state === "running" ? "working" : s.status;
var runningInHc = (s) => s.session.terminal?.runtime === "hc";
var loginCommand = (environmentId) => `vibest environment login ${environmentId}`;
var hcMachine = (environment) => environment.here?.find((item) => item.runtime === "hc")?.as;
var environmentPlace = (state, environmentId) => {
  if (environmentId === state.localEnvironmentId)
    return { environmentId, label: null, machine: null };
  const environment = state.environments.find((each) => each.environmentId === environmentId);
  if (!environment)
    return { environmentId, label: environmentId, machine: undefined };
  const duplicate = state.environments.some((each) => each.environmentId !== environmentId && each.name === environment.name);
  return {
    environmentId,
    label: duplicate ? `${environment.name} (${environmentId})` : environment.name,
    machine: hcMachine(environment)
  };
};
var RANK = { blocked: 5, error: 4, working: 3, done: 2, idle: 1, unknown: 0 };
var loudest = (statuses) => statuses.reduce((best, status) => status !== "unknown" && RANK[status] > RANK[best] ? status : best, "idle");
var STATUS_TONE = {
  idle: "idle",
  working: "working",
  blocked: "blocked",
  done: "done",
  error: "blocked",
  unknown: "unknown"
};
var BUSY = {
  idle: false,
  working: true,
  blocked: true,
  done: false,
  error: false,
  unknown: false
};
var isBusy = (status) => BUSY[status];

// src/shared/project-tabs.ts
var PROJECT_TABS_MAX = 12;
var EMPTY_PROJECT_TAB_LIST = { entries: [], activeKey: null, mru: [] };
var EMPTY_PROJECT_TABS = { byProject: {} };
var sessionTabKey = (ref) => `session:${sessionKey(ref)}`;
var entryTabKey = (entry) => sessionTabKey(entry);
var isClosableEntry = (entry) => !(entry.topLevel && entry.running);
var projectTabList = (state, projectKey) => state.byProject[projectKey] ?? EMPTY_PROJECT_TAB_LIST;
var sameEntry = (a, b) => sameSession(a, b) && a.title === b.title && a.topLevel === b.topLevel && a.running === b.running;
var sameList = (a, b) => {
  if (a.activeKey !== b.activeKey || a.entries.length !== b.entries.length || a.mru.length !== b.mru.length) {
    return false;
  }
  for (let i = 0;i < a.entries.length; i += 1) {
    const left = a.entries[i];
    const right = b.entries[i];
    if (!left || !right || !sameEntry(left, right))
      return false;
  }
  for (let i = 0;i < a.mru.length; i += 1) {
    if (a.mru[i] !== b.mru[i])
      return false;
  }
  return true;
};
var projectTabsEqual = (a, b) => {
  const keysA = Object.keys(a.byProject);
  const keysB = Object.keys(b.byProject);
  if (keysA.length !== keysB.length)
    return false;
  for (const key of keysA) {
    const left = a.byProject[key];
    const right = b.byProject[key];
    if (!left || !right || !sameList(left, right))
      return false;
  }
  return true;
};
var bumpMru = (mru, key, valid) => [
  key,
  ...mru.filter((k) => k !== key && valid.has(k))
];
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
var mergeEntry = (prev, next) => ({
  kind: "session",
  environmentId: prev.environmentId,
  sessionId: prev.sessionId,
  title: next.title || prev.title,
  topLevel: next.topLevel,
  running: next.running
});
var withProjectList = (state, projectKey, list) => {
  if (list.entries.length === 0) {
    const { [projectKey]: _removed, ...rest } = state.byProject;
    return { byProject: rest };
  }
  return { byProject: { ...state.byProject, [projectKey]: list } };
};
var activateProjectTab = (state, projectKey, entry, max = PROJECT_TABS_MAX) => {
  if (!projectKey)
    return state;
  const list = projectTabList(state, projectKey);
  const key = entryTabKey(entry);
  const existing = list.entries.findIndex((item) => entryTabKey(item) === key);
  const updated = orderTopsFirst(existing === -1 ? [...list.entries, entry] : list.entries.map((item, i) => i === existing ? mergeEntry(item, entry) : item));
  const valid = new Set(updated.map(entryTabKey));
  const mru = bumpMru(list.mru, key, valid);
  const capped = capEntries(updated, mru, key, max);
  return withProjectList(state, projectKey, { entries: capped.entries, activeKey: key, mru: capped.mru });
};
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

// src/shared/panel-focus.ts
var FOCUS_KEY = SIGNAL.panelFocus;
var CLOSED_AT_KEY = SIGNAL.panelClosedAt;
var readFocusMap = () => parsePanelFocus(String(shared(FOCUS_KEY) ?? ""));
var setPanelFocus = (mod, focused) => {
  const current = readFocusMap();
  const { next, changed } = updatePanelFocus(current, mod, focused);
  if (!changed)
    return;
  setShared(FOCUS_KEY, anyPanelFocused(next) ? JSON.stringify(next) : "");
};
var isPanelFocused = () => anyPanelFocused(readFocusMap());
var clearPanelFocus = () => {
  if (!isPanelFocused())
    return;
  setShared(FOCUS_KEY, "");
};
var markPanelClosedNow = () => {
  setShared(CLOSED_AT_KEY, String(Date.now()));
};

// src/shared/panel-tabs.ts
import { run, setShared as setShared3, shared as shared3 } from "herdr";

// src/shared/view-state.ts
import { setShared as setShared2, shared as shared2 } from "herdr";
var storedAt = (key) => {
  const value = shared2(key);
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
      setShared2(slot.key, slot.serialize(value));
    },
    setIfChanged: (value) => {
      const next = slot.serialize(value);
      if (next !== storedAt(slot.key))
        setShared2(slot.key, next);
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
var publishBadges = (badges) => {
  const raw = JSON.stringify(badges);
  if (raw !== String(shared3(BADGES) ?? ""))
    setShared3(BADGES, raw);
};

// src/shared/project-groups.ts
var physicalKey = (p) => `environment:${p.environmentId}:${p.project.directory}`;
var groupKey = (p) => {
  const identities = p.project.repositories.flatMap((r) => r.identity === null ? [] : [r.identity]);
  if (identities.length === 0 || identities.length < p.project.repositories.length)
    return physicalKey(p);
  return [...new Set(identities)].sort().join("+");
};
var lastSegment = (path) => path.split("/").filter(Boolean).at(-1) ?? path;
var singleIdentity = (key, p) => {
  const single = p.project.repositories.length === 1 ? p.project.repositories[0]?.identity ?? null : null;
  return single === key ? single : null;
};
var labelOf = (key, p) => {
  const single = singleIdentity(key, p);
  const folder = lastSegment(p.project.directory);
  if (!single)
    return folder;
  const name = lastSegment(single);
  return folder.toLowerCase() === name.toLowerCase() ? folder : name;
};
var ownerAndName = (key, p) => {
  const single = singleIdentity(key, p);
  return single ? single.split("/").filter(Boolean).slice(-2).join("/") : p.project.directory;
};
var distinct = (groups) => {
  const count = new Map;
  for (const g of groups)
    count.set(g.label, (count.get(g.label) ?? 0) + 1);
  return groups.map((g) => (count.get(g.label) ?? 0) > 1 ? { ...g, label: ownerAndName(g.key, g.members[0].project) } : g);
};
var sessionOrder = (a, b) => Number(b.local) - Number(a.local) || a.session.environmentId.localeCompare(b.session.environmentId);
var recent = (a, b) => (b.session.activeAt ?? 0) - (a.session.activeAt ?? 0);
var shown = (s) => s.address === null ? 0 : 1;
var mainSession = (sessions) => sessions.filter((s) => s.parent === null).sort((a, b) => shown(b) - shown(a) || sessionOrder(a, b) || recent(a, b))[0] ?? null;
var steady = (a, b) => sessionOrder(a, b) || a.session.title.localeCompare(b.session.title) || a.session.sessionId.localeCompare(b.session.sessionId);
var projectGroups = (state) => {
  const sessionsOf = new Map;
  for (const s of state.sessions) {
    const key = `${s.session.environmentId}:${s.session.projectId}`;
    const list = sessionsOf.get(key);
    if (list)
      list.push(s);
    else
      sessionsOf.set(key, [s]);
  }
  const groups = new Map;
  for (const project of state.projects) {
    const key = groupKey(project);
    const group = groups.get(key) ?? { members: [], sessions: [] };
    group.members.push({ ...environmentPlace(state, project.environmentId), project });
    group.sessions.push(...sessionsOf.get(`${project.environmentId}:${project.project.projectId}`) ?? []);
    groups.set(key, group);
  }
  return distinct([...groups].map(([key, { members, sessions }]) => {
    const sorted = members.sort((a, b) => Number(b.environmentId === state.localEnvironmentId) - Number(a.environmentId === state.localEnvironmentId) || a.environmentId.localeCompare(b.environmentId));
    return {
      key,
      label: labelOf(key, sorted[0].project),
      members: sorted,
      tops: sessions.filter((s) => s.parent === null && runningInHc(s)).sort(steady),
      sessions: sessions.sort(recent),
      activity: loudest(sessions.map(shownStatus))
    };
  }));
};
var MAX_DEPTH = 3;
var agentTree = (sessions, parent, depth = 0) => sessions.filter((s) => s.session.environmentId === parent.environmentId && s.parent === parent.sessionId).flatMap((s) => [{ session: s, depth: Math.min(depth, MAX_DEPTH) }, ...agentTree(sessions, s.session, depth + 1)]);
var groupAgents = (group, top) => top ? agentTree(group.sessions, top.session) : [];

// src/shared/project-tabs-store.ts
import { focused, setShared as setShared4, shared as shared4, spaces } from "herdr";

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

// src/shared/focus-target.ts
var resolveActiveFocus = (focus, allSpaces) => {
  if (!focus)
    return null;
  const activeSpace = allSpaces.find((s) => s.active);
  if (activeSpace && focus.space && focus.space !== activeSpace.id)
    return null;
  return focus;
};
var groupLookup = (groups) => {
  const map = new Map;
  for (const group of groups) {
    for (const session of group.sessions)
      map.set(sessionKey(session.session), group);
  }
  return map;
};
var resolveFocusedVibestSession = (groups, sessions, allPanes, focus) => {
  if (!focus)
    return null;
  const byTerminal = new Map;
  for (const session of sessions) {
    if (session.address !== null)
      byTerminal.set(session.address, session);
  }
  const bySession = groupLookup(groups);
  const direct = [focus.terminal, focus.shown].filter((t) => t !== null);
  for (const terminal of direct) {
    const match = byTerminal.get(terminal);
    if (!match)
      continue;
    const group = bySession.get(sessionKey(match.session));
    if (group)
      return { kind: "session", group, session: match };
  }
  for (const pane of allPanes) {
    if (pane.tab !== focus.tab || pane.terminal === null)
      continue;
    const match = byTerminal.get(pane.terminal);
    if (!match)
      continue;
    const group = bySession.get(sessionKey(match.session));
    if (group)
      return { kind: "session", group, session: match };
  }
  return null;
};
var rootTop = (group, session) => {
  const byId = new Map(group.sessions.map((s) => [sessionKey(s.session), s]));
  let current = session;
  const seen = new Set;
  while (current && current.parent !== null) {
    const key = sessionKey(current.session);
    if (seen.has(key))
      break;
    seen.add(key);
    current = byId.get(sessionKey({ environmentId: current.session.environmentId, sessionId: current.parent }));
  }
  return current && group.tops.includes(current) ? current : null;
};
var resolveSelection = (groups, stopped, drawn) => {
  if (stopped) {
    const group = groups.find((g) => g.key === stopped.projectKey);
    const top = group?.sessions.find((s) => sameSession(s.session, stopped));
    if (group && top)
      return { group, top };
  }
  for (const group of groups) {
    const top = group.tops.find((s) => s.address !== null && drawn.has(s.address));
    if (top)
      return { group, top };
  }
  for (const group of groups) {
    const child = group.sessions.find((s) => s.address !== null && drawn.has(s.address));
    if (child)
      return { group, top: rootTop(group, child) };
  }
  return null;
};

// src/shared/project-tabs-store.ts
var SYNC_KEY = SIGNAL.projectTabsSync;
var PENDING_MS = 1000;
var fullKeyOf = (projectKey, tabKey) => `${projectKey}\x00${tabKey}`;
var writeSyncState = (next) => {
  const raw = JSON.stringify(next);
  if (String(shared4(SYNC_KEY) ?? "") !== raw)
    setShared4(SYNC_KEY, raw);
};
var readProjectTabs = () => viewState.projectTabs.get();
var writeProjectTabs = (next) => {
  viewState.projectTabs.setIfChanged(next);
};
var sessionTabEntryFrom = (session) => ({
  kind: "session",
  environmentId: session.session.environmentId,
  sessionId: session.session.sessionId,
  title: session.session.title,
  topLevel: session.parent === null,
  running: runningInHc(session)
});
var recordActivatedProjectTab = (projectKey, entry) => {
  if (!projectKey || !entry.topLevel)
    return readProjectTabs();
  const before = readProjectTabs();
  const next = activateProjectTab(before, projectKey, entry);
  const fullKey = fullKeyOf(projectKey, entryTabKey(entry));
  if (!projectTabsEqual(before, next))
    writeProjectTabs(next);
  writeSyncState({ pendingFullKey: fullKey, pendingUntil: Date.now() + PENDING_MS, observedFullKey: fullKey });
  return next;
};
var activeFocus = () => resolveActiveFocus(focused(), spaces());
var focusedVibestSession = (groups, sessions, allPanes) => resolveFocusedVibestSession(groups, sessions, allPanes, activeFocus());

// src/shared/session-ui.ts
import { div } from "gpui-kit";
import { hc, notify, openOverlay, panes, run as run2, setShared as setShared6, shared as shared6, spaces as spaces2 } from "herdr";

// src/shared/project-space.ts
var TAB_PREFIX = "vibest-";
var local = (id) => id.slice(id.indexOf("/") + 1);
var projectSpace = (projectId) => `${TAB_PREFIX}${projectId}`;
var opensByPeek = (pane, spaceId, s) => pane === undefined || s.parent !== null && local(spaceId ?? "") === projectSpace(s.projectId) && local(pane.tab) === `${TAB_PREFIX}${s.sessionId}`;

// src/shared/text-size.ts
import { settings } from "herdr";
var TEXT = () => 14;
var SMALL = () => 12;

// ../../packages/schema/src/project-folder.ts
var ProjectFolder = {
  projects: "projects",
  notes: "notes.md",
  preferences: "preferences.md",
  memory: "memory",
  memoryIndex: "MEMORY.md",
  artifacts: "artifacts",
  sessions: "sessions",
  codemode: "codemode"
};
var projectNotesPath = (directory) => `${directory.endsWith("/") ? directory.slice(0, -1) : directory}/${ProjectFolder.notes}`;

// src/shared/vibest-source.ts
import { appHome, home, readTextFile, setShared as setShared5, shared as shared5 } from "herdr";

// src/shared/refusal.ts
class VibestdError extends Error {
  tag;
  reason;
  action;
  actionBy;
  constructor(tag, message, reason, action, actionBy) {
    super(message);
    this.tag = tag;
    this.reason = reason;
    this.action = action;
    this.actionBy = actionBy;
  }
}
var refusalFrom = (status, body) => new VibestdError(body?._tag ?? "", body?.message ?? `vibestd answered ${status}`, body?.reason, body?.action, body?.actionBy);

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
var bearer = (token) => `Bearer ${token}`;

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
var queryText = (query) => {
  const pairs = Object.entries(query).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`);
  return pairs.length === 0 ? "" : `?${pairs.join("&")}`;
};
var target = (id, ...[request]) => {
  const params = request?.params ?? {};
  const path = ROUTES[id][1].replace(/:(\w+)/g, (_, name) => encodeURIComponent(params[name]));
  return `${path}${queryText(request?.query ?? {})}`;
};
var requestFor = (auth, id, ...[request]) => {
  const { environmentId, projectId } = request ?? {};
  const headers = {
    ...auth,
    ...projectId !== undefined && { [PROJECT_HEADER]: projectId },
    ...environmentId !== undefined && { [ENVIRONMENT_ID_HEADER]: environmentId }
  };
  const method = ROUTES[id][0];
  const init = request?.payload === undefined ? { method, headers } : { method, headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(request.payload) };
  return { path: target(id, request), init };
};

// ../../packages/schema/src/version.ts
var PROTOCOL = 66;

// src/shared/watch-state.ts
var emptyState = (note) => ({
  projects: [],
  sessions: [],
  localEnvironmentId: null,
  environments: [],
  localKind: null,
  harnesses: [],
  issues: [],
  replies: [],
  note
});
var viewOf = (raw, note) => raw === "" ? emptyState(note) : JSON.parse(raw);
var harnessListsOf = (raw) => raw === "" ? [] : JSON.parse(raw);
var issuesOf = (raw) => raw === "" ? [] : JSON.parse(raw);
var repliesOf = (raw) => raw === "" ? [] : JSON.parse(raw);

// src/shared/vibest-feed.ts
var STATE = "vibest.environment.state";
var HARNESSES = "vibest.environment.harnesses";
var ISSUES = "vibest.environment.issues";
var REPLIES = "vibest.environment.replies";
var CONNECTING = "Connecting…";
var auth = (d) => ({
  [AUTHORIZATION_HEADER]: bearer(d.token),
  [PROTOCOL_HEADER]: String(PROTOCOL)
});

// src/shared/watch-lease.ts
var LEASE_MS = 5000;
var STALE_MS = 2.5 * LEASE_MS;
var parseLease = (raw) => {
  if (raw === "")
    return null;
  const lease = JSON.parse(raw);
  return lease.owner !== undefined && lease.at !== undefined ? { owner: lease.owner, at: lease.at } : null;
};
var leaseHeld = (lease, now) => lease !== null && now - lease.at <= STALE_MS;
var leaseRenewedSince = (lease, since, now) => lease !== null && lease.at >= since && leaseHeld(lease, now);

// src/shared/vibest-source.ts
var vibestHome = async () => {
  const text = await readTextFile(`${appHome()}/vibest.json`);
  const config = text === null ? {} : JSON.parse(text);
  return config.home ?? `${home()}/.vibest`;
};
var server = async () => {
  const home = await vibestHome();
  const text = await readTextFile(`${home}/vibestd.json`);
  return text === null || text.trim() === "" ? null : JSON.parse(text).http ?? null;
};
var call = async (id, ...args) => {
  const d = await server();
  if (!d)
    throw new Error("vibestd is not running");
  const { path, init } = requestFor(auth(d), id, ...args);
  const response = await fetch(`${d.url}${path}`, init);
  const text = await response.text();
  if (!response.ok)
    throw refusalFrom(response.status, text.startsWith("{") ? JSON.parse(text) : text === "" ? null : { message: text });
  const reply = text === "" ? null : JSON.parse(text);
  return reply;
};
var replyAttention = async (projectId, environmentId, attentionId, message) => {
  await call("attention.resolve", { payload: { attentionId, message }, projectId, environmentId });
};
var attentionUi = async (projectId, environmentId, attentionId) => call("experimental.attention.ui", { params: { attentionId }, projectId, environmentId });
var resolveAttention = async (projectId, environmentId, attentionId) => {
  await call("attention.resolve", { payload: { attentionId }, projectId, environmentId });
};
var everyPage = async (page, cursor) => {
  const current = await page(cursor);
  const rest = current?.cursor.next === undefined ? [] : await everyPage(page, current.cursor.next);
  return [...current?.data ?? [], ...rest];
};
var projectSnapshot = async (projectId, environmentId, machine) => {
  const [issues, attention, info] = await Promise.all([
    everyPage((cursor) => call("issue.list", { query: { limit: "500", cursor }, projectId, environmentId })),
    everyPage((cursor) => call("attention.list", { query: { limit: "500", cursor }, projectId, environmentId })),
    call("project.current", { projectId, environmentId })
  ]);
  const notes = info === null || machine === undefined ? null : await readTextFile(projectNotesPath(info.directory), { on: machine });
  return { issues, attention: attention.map((item) => ({ ...item, environmentId })), info, notes };
};
var LEASE = SIGNAL.watchLease;
class SharedVibestState {
  raw = "";
  value = viewOf("", CONNECTING);
  listsRaw = "";
  lists = [];
  issuesRaw = "";
  issueList = [];
  repliesRaw = "";
  replyList = [];
  get state() {
    const raw = String(shared5(STATE) ?? "");
    if (raw !== this.raw) {
      this.raw = raw;
      this.value = viewOf(raw, CONNECTING);
    }
    return this.value;
  }
  get harnesses() {
    const raw = String(shared5(HARNESSES) ?? "");
    if (raw !== this.listsRaw) {
      this.listsRaw = raw;
      this.lists = harnessListsOf(raw);
    }
    return this.lists;
  }
  get issues() {
    const raw = String(shared5(ISSUES) ?? "");
    if (raw !== this.issuesRaw) {
      this.issuesRaw = raw;
      this.issueList = issuesOf(raw);
    }
    return this.issueList;
  }
  get replies() {
    const raw = String(shared5(REPLIES) ?? "");
    if (raw !== this.repliesRaw) {
      this.repliesRaw = raw;
      this.replyList = repliesOf(raw);
    }
    return this.replyList;
  }
  get lease() {
    return parseLease(String(shared5(LEASE) ?? ""));
  }
}

// src/shared/session-ui.ts
var relativeTime = (at, now) => {
  if (at === null)
    return "";
  const minutes = Math.floor(Math.max(0, now - at) / 60000);
  if (minutes < 1)
    return "now";
  if (minutes < 60)
    return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
};
var LABEL = {
  idle: null,
  working: "Working",
  blocked: "Needs you",
  done: "Done",
  error: "Error",
  unknown: null
};
var statusLabel = (status) => LABEL[status] ?? "Idle";
var RECENT_KEEP = 8;
var PENDING_LAUNCH_KEY = SIGNAL.pendingLaunch;
var selected = (groups) => {
  const start = startRequest();
  if (start) {
    const group = groups.find((g) => g.key === start.key);
    return group ? { group, top: null } : null;
  }
  const f = activeFocus();
  const tab = f?.tab;
  const drawn = new Set([
    ...panes().flatMap((p) => p.tab === tab && p.terminal ? [p.terminal] : []),
    ...[f?.terminal, f?.shown].filter((t) => Boolean(t))
  ]);
  return resolveSelection(groups, stoppedRef(), drawn);
};
var showSession = (s, project) => {
  const terminal = s.address;
  if (terminal === null)
    return false;
  clearPanelFocus();
  showStart(null);
  if (project?.key) {
    remember(project.key);
    recordActivatedProjectTab(project.key, sessionTabEntryFrom(s));
  }
  const pane = paneOf(terminal);
  const peek = opensByPeek(pane, pane === undefined ? undefined : spaceOfTab(pane.tab)?.id, {
    sessionId: s.session.sessionId,
    projectId: s.session.projectId,
    parent: s.parent
  });
  run2(peek ? "terminal.peek" : "pane.focus", { terminal });
  return true;
};
var START = SIGNAL.starting;
var MAIN = "main";
var startRequest = () => {
  const value = shared6(START);
  if (!value)
    return null;
  const request = JSON.parse(String(value));
  return request;
};
var setStart = (request) => setShared6(START, request ? JSON.stringify(request) : null);
var STOPPED = SIGNAL.stoppedShown;
var stoppedRef = () => {
  const value = shared6(STOPPED);
  if (!value)
    return null;
  const ref = JSON.parse(String(value));
  return ref;
};
var setStopped = (ref) => {
  if (ref !== null || shared6(STOPPED))
    setShared6(STOPPED, ref ? JSON.stringify(ref) : null);
};
var showStart = (request) => {
  setStopped(null);
  setStart(request);
  run2("layout.select", { stack: MAIN, child: request ? "start" : "terminals" });
};
var paneOf = (terminal) => panes().find((p) => p.terminal === terminal);
var spaceOfTab = (tab) => spaces2().find((s) => s.tabs.some((t) => t.id === tab));
var rememberPlace = (key) => {
  const places = viewState.recentPlaces.get();
  if (places[0] !== key)
    viewState.recentPlaces.set([key, ...places.filter((k) => k !== key)].slice(0, RECENT_KEEP));
};
var remember = (key) => {
  viewState.recentProjects.set([key, ...viewState.recentProjects.get().filter((k) => k !== key)].slice(0, RECENT_KEEP));
  rememberPlace(key);
};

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

// src/mods/vibest-agents/attention-card.ts
import { h_flex as h_flex3, Input, InputState, Textarea, TextareaState, TextView, v_flex } from "gpui-base";
import { div as div5 } from "gpui-kit";

// src/shared/card.ts
import { h_flex } from "gpui-base";
import { div as div3, svg as svg2 } from "gpui-kit";

// src/shared/icon-button.ts
import { div as div2, svg } from "gpui-kit";

// src/shared/tokens.ts
var RADIUS = 8;
var RADIUS_SMALL = 4;
var CLEAR = "#00000000";
var PANEL_INSET = 6;
var CARD_INSET_X = 12;
var CARD_INSET_Y = 6;
var CONTROL_INSET_X = 8;
var TAG_INSET_X = 6;
var SECTION_GAP = 8;
var CARD_STACK_GAP = 4;
var CARD_PART_GAP = 4;
var INLINE_GAP = 8;
var INLINE_GAP_TIGHT = 4;
var ROW_HEIGHT = 24;
var HEADING_HEIGHT = 28;
var CARD_ROW_HEIGHT = 36;
var TAG_HEIGHT = 20;
var COLUMN_WIDTH = 280;
var hoverFill = (t) => `${t.border}80`;
var raisedSurface = (t, el) => el.rounded(RADIUS).border(1).border_color(t.border).bg(t.selected);
var quietSurface = (t, el) => el.rounded(RADIUS).border(1).border_color(CLEAR).bg(t.hover).hover((s) => s.bg(hoverFill(t)).border_color(t.border));

// src/shared/icon-button.ts
var BUTTON = 24;
var ICON = 16;
var SMALL_ICON = 14;
var icon = (name) => name.endsWith(".svg") ? name : `mods/workspace-chrome/${name}.svg`;
var iconButton = (t, id, name, action, { size = BUTTON, on = false } = {}) => div2().id(id).size(size).flex_none().flex().items_center().justify_center().rounded(RADIUS).when(on, (el) => el.bg(t.selected)).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => {
  cx.stop_propagation();
  action(cx);
}).child(svg(icon(name)).size(ICON));

// src/shared/card.ts
var card = (t, el, surface) => (surface === "raised" ? raisedSurface : quietSurface)(t, el.px(CARD_INSET_X).py(CARD_INSET_Y));
var chevron = (shown) => svg2(icon(shown ? "chevron-down" : "chevron-right")).size(SMALL_ICON).flex_none();
var sectionLabel = (text, color) => h_flex().px(CARD_INSET_X).h(ROW_HEIGHT).gap(INLINE_GAP).items_center().text_size(SMALL()).child(div3().font_medium().text_color(color).child(text));
var foldRow = (t, id, label, open, toggle) => quietSurface(t, h_flex().id(id).flex_none().h(CARD_ROW_HEIGHT).px(CARD_INSET_X)).gap(INLINE_GAP).items_center().text_size(TEXT()).text_color(t.muted).hover((s) => s.text_color(t.foreground)).cursor_pointer().on_click((_e, cx) => toggle(cx)).child(div3().flex_1().min_w(0).truncate().child(label)).child(chevron(open));
var actionPill = (t, id, label, primary, disabled, onClick) => h_flex().id(id).h(ROW_HEIGHT).px(CONTROL_INSET_X).items_center().justify_center().rounded(RADIUS).flex_none().border(1).border_color(primary ? t.accent : t.border).bg(primary ? t.accent : t.background).text_size(SMALL()).text_color(disabled ? t.dim : primary ? t.accent_foreground : t.foreground).when(!disabled, (el) => el.cursor_pointer().when(!primary, (s) => s.hover((h) => h.bg(t.selected))).on_click((_e, cx) => {
  cx.stop_propagation();
  onClick(cx);
})).child(label);

// ../../packages/a2ui/src/components.ts
var FUNCTIONS = ["formatString", "required", "and", "or", "not"];

// src/mods/vibest-agents/attention-ui.ts
var isText = (value) => typeof value === "string";
var isList = (value) => Array.isArray(value);
var isData = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var isScalar = (value) => value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean";
var FUNCTION_NAMES = new Set(FUNCTIONS);
var isFunction = (name) => FUNCTION_NAMES.has(name);
var isParsed = (item) => item !== null;
var allParsed = (items) => items.every(isParsed) ? items.filter(isParsed) : null;
var PATH_IN_TEXT = /\$\{(\/[^}]*)\}/g;
var NOTHING = { kind: "literal", value: null };
var dynamicOf = (value) => {
  if (value === undefined)
    return NOTHING;
  if (isScalar(value))
    return { kind: "literal", value };
  if (isList(value)) {
    const items = allParsed(value.map(dynamicOf));
    return items === null ? null : { kind: "list", items };
  }
  if (isText(value["@path"]))
    return { kind: "path", path: value["@path"] };
  const name = value["@call"];
  const args = value.args;
  if (!isText(name) || !isFunction(name) || !isData(args))
    return null;
  const parsed = allParsed(Object.entries(args).map(([key, arg]) => {
    const each = dynamicOf(arg);
    return each === null ? null : [key, each];
  }));
  return parsed === null ? null : { kind: "call", name, args: new Map(parsed) };
};
var textOr = (value, fallback) => isText(value) ? value : fallback;
var replyOf = (action) => {
  if (action === undefined)
    return null;
  const event = isData(action) && Object.keys(action).length === 1 ? action.event : undefined;
  return isData(event) && event.name === "reply" && event.userMessage !== undefined ? dynamicOf(event.userMessage) ?? "refused" : "refused";
};
var checkOf = (check) => {
  const condition = isData(check) ? dynamicOf(check.condition) : null;
  return condition === null || !isData(check) ? null : { condition, message: textOr(check.message, "") };
};
var checksOf = (raw) => isList(raw["@checks"]) ? allParsed(raw["@checks"].map(checkOf)) : raw["@checks"] === undefined ? [] : null;
var optionOf = (option) => {
  const label = isData(option) && isText(option.value) ? dynamicOf(option.label) : null;
  return label === null || !isData(option) || !isText(option.value) ? null : { label, value: option.value };
};
var componentOf = (raw) => {
  if (!isData(raw) || !isText(raw.id))
    return null;
  const laid = { id: raw.id, grow: raw.weight !== undefined };
  switch (raw.component) {
    case "Column":
    case "Row": {
      const children = isList(raw.children) ? allParsed(raw.children.map((child) => textOr(child, null))) : null;
      return children === null ? null : {
        ...laid,
        type: raw.component,
        children,
        align: textOr(raw.align, null),
        justify: textOr(raw.justify, null)
      };
    }
    case "Card":
      return isText(raw.child) ? { ...laid, type: "Card", child: raw.child } : null;
    case "Divider":
      return { ...laid, type: "Divider" };
    case "Text": {
      const text = dynamicOf(raw.text);
      return text === null ? null : { ...laid, type: "Text", text, caption: raw.variant === "caption" };
    }
    case "Button": {
      const reply = replyOf(raw.action);
      const checks = checksOf(raw);
      return reply === "refused" || checks === null || !isText(raw.child) ? null : { ...laid, type: "Button", child: raw.child, primary: raw.variant === "primary", reply, checks };
    }
    case "TextField": {
      const label = dynamicOf(raw.label);
      const value = dynamicOf(raw.value);
      const placeholder = dynamicOf(raw.placeholder);
      const checks = checksOf(raw);
      return label === null || value === null || placeholder === null || checks === null ? null : { ...laid, type: "TextField", label, value, placeholder, long: raw.variant === "longText", checks };
    }
    case "CheckBox": {
      const label = dynamicOf(raw.label);
      const value = dynamicOf(raw.value);
      const checks = checksOf(raw);
      return label === null || value === null || checks === null ? null : { ...laid, type: "CheckBox", label, value, checks };
    }
    case "ChoicePicker": {
      const label = dynamicOf(raw.label);
      const value = dynamicOf(raw.value);
      const options = isList(raw.options) ? allParsed(raw.options.map(optionOf)) : null;
      const checks = checksOf(raw);
      return label === null || value === null || options === null || checks === null ? null : {
        ...laid,
        type: "ChoicePicker",
        label,
        value,
        many: raw.variant === "multipleSelection",
        chips: raw.displayStyle === "chips",
        options,
        checks
      };
    }
    default:
      return null;
  }
};
var MARKDOWN_IMAGE = "![";
var childIds = (component) => ("children" in component) ? component.children : ("child" in component) ? [component.child] : [];
var isTree = (components) => {
  const seen = new Set;
  const visit = (id) => {
    const component = components.get(id);
    if (component === undefined || seen.has(id))
      return false;
    seen.add(id);
    return childIds(component).every(visit);
  };
  return visit("root");
};
var SURFACE_MESSAGE_KEYS = new Set(["version", "createSurface"]);
var surfaceOf = (messages) => {
  const [message, ...rest] = messages;
  if (rest.length > 0 || !isData(message) || !Object.keys(message).every((key) => SURFACE_MESSAGE_KEYS.has(key)))
    return null;
  const surface = message.createSurface;
  const model = isData(surface) ? surface.dataModel ?? {} : null;
  const parts = isData(surface) && isList(surface.components) ? allParsed(surface.components.map(componentOf)) : null;
  if (parts === null || !isData(model))
    return null;
  const data = copyData(model);
  const components = new Map(parts.map((component) => [component.id, component]));
  const drawable = { components, data };
  return components.size === parts.length && isTree(components) && layout2(drawable, data) !== null ? drawable : null;
};
var keysOf = (path) => path.split("/").slice(1).filter((key) => key !== "").map((key) => key.replaceAll("~1", "/").replaceAll("~0", "~"));
var emptyTable = () => Object.create(null);
var tableOf = (value) => {
  if (isList(value))
    return value.map(tableOf);
  if (!isData(value))
    return value;
  const table = emptyTable();
  for (const [key, each] of Object.entries(value))
    table[key] = tableOf(each);
  return table;
};
var copyData = (data) => {
  const table = emptyTable();
  for (const [key, each] of Object.entries(data))
    table[key] = tableOf(each);
  return table;
};
var ownAt = (at, key) => !(isData(at) || isList(at)) || !Object.hasOwn(at, key) ? null : isList(at) ? at[Number(key)] : at[key];
var valueAt = (data, path) => keysOf(path).reduce(ownAt, data);
var setAt = (data, path, value) => {
  const keys = keysOf(path);
  const last = keys.pop();
  if (last === undefined)
    return;
  const parent = keys.reduce((at, key) => {
    const next = ownAt(at, key);
    if (isData(next))
      return next;
    const made = emptyTable();
    at[key] = made;
    return made;
  }, data);
  parent[last] = value;
};
var shown2 = (value) => value === null ? "" : isList(value) ? value.map(shown2).join(", ") : isData(value) ? JSON.stringify(value) : String(value);
var filled = (value) => value !== null && value !== "" && !(isList(value) && value.length === 0);
var resolve = (value, data) => {
  switch (value.kind) {
    case "literal":
      return value.value;
    case "path":
      return valueAt(data, value.path);
    case "list":
      return value.items.map((each) => resolve(each, data));
    case "call":
      return called(value.name, value.args, data);
  }
};
var called = (name, given, data) => {
  const arg = (key) => {
    const each = given.get(key);
    return each === undefined ? null : resolve(each, data);
  };
  const values = arg("values");
  const all = isList(values) ? values : [];
  switch (name) {
    case "formatString":
      return shown2(arg("value")).replace(PATH_IN_TEXT, (_all, path) => shown2(valueAt(data, path)));
    case "required":
      return filled(arg("value"));
    case "and":
      return all.every(Boolean);
    case "or":
      return all.some(Boolean);
    case "not":
      return !arg("value");
  }
};
var unmet = (checks, data) => checks.find((check) => !resolve(check.condition, data))?.message ?? null;
var textOf = (value, data) => shown2(resolve(value, data));
var pathOf = (value) => value.kind === "path" ? value.path : null;
var showsImage = (node) => node.kind === "text" ? node.text.includes(MARKDOWN_IMAGE) : node.kind === "card" ? showsImage(node.child) : node.kind === "column" || node.kind === "row" ? node.children.some(showsImage) : false;
var layout2 = (surface, data) => {
  const draw = (id) => {
    const c = surface.components.get(id);
    switch (c.type) {
      case "Column":
      case "Row":
        return {
          kind: c.type === "Column" ? "column" : "row",
          grow: c.grow,
          align: c.align,
          justify: c.justify,
          children: c.children.map(draw)
        };
      case "Card":
        return { kind: "card", grow: c.grow, child: draw(c.child) };
      case "Divider":
        return { kind: "divider" };
      case "Text":
        return { kind: "text", id, grow: c.grow, caption: c.caption, text: textOf(c.text, data) };
      case "Button": {
        const child = surface.components.get(c.child);
        return {
          kind: "button",
          id,
          label: child.type === "Text" ? textOf(child.text, data) : "",
          primary: c.primary,
          blocked: unmet(c.checks, data),
          reply: c.reply === null ? null : textOf(c.reply, data)
        };
      }
      case "TextField":
        return {
          kind: "field",
          id,
          grow: c.grow,
          label: textOf(c.label, data),
          long: c.long,
          value: textOf(c.value, data),
          placeholder: textOf(c.placeholder, data),
          path: pathOf(c.value),
          error: unmet(c.checks, data)
        };
      case "CheckBox":
        return {
          kind: "check",
          id,
          label: textOf(c.label, data),
          on: resolve(c.value, data) === true,
          path: pathOf(c.value),
          error: unmet(c.checks, data)
        };
      case "ChoicePicker": {
        const picked = [resolve(c.value, data)].flat().map(shown2);
        return {
          kind: "choice",
          id,
          grow: c.grow,
          label: textOf(c.label, data),
          many: c.many,
          chips: c.chips,
          path: pathOf(c.value),
          options: c.options.map((option) => ({
            label: textOf(option.label, data),
            value: option.value,
            on: picked.includes(option.value)
          })),
          error: unmet(c.checks, data)
        };
      }
    }
  };
  const root = draw("root");
  return showsImage(root) ? null : root;
};
var fieldsOf = (node) => node === null ? [] : node.kind === "field" ? [node] : node.kind === "card" ? fieldsOf(node.child) : node.kind === "column" || node.kind === "row" ? node.children.flatMap(fieldsOf) : [];
var chosen = (choice, value) => {
  const on = choice.options.filter((option) => option.on).map((option) => option.value);
  return !choice.many ? [value] : on.includes(value) ? on.filter((each) => each !== value) : [...on, value];
};

// src/mods/vibest-agents/panel-data.ts
var loadedBundle = (bundle, snap, now) => ({
  ...bundle,
  loading: false,
  issues: snap.issues,
  attention: snap.attention,
  info: snap.info,
  notes: snap.notes,
  failure: null,
  loadedAt: now
});
var withIssueUpdates = (bundle, updates) => {
  const newer = updates.filter((update) => bundle.issues.every((own) => own.issueId !== update.issueId || own.updatedAt < update.updatedAt));
  return newer.length === 0 ? bundle : {
    ...bundle,
    issues: [...bundle.issues.filter((own) => !newer.some((update) => update.issueId === own.issueId)), ...newer]
  };
};
var withFeedIssues = (bundle, projectId, updates) => bundle === null || projectId === undefined ? bundle : withIssueUpdates(bundle, updates.filter((issue) => issue.projectId === projectId && issue.environmentId === bundle.environmentId));
var artifactFile = (artifacts, rel, machine) => ({
  path: `${artifacts}/${rel}`,
  on: machine
});
var failedBundle = (bundle, failure) => ({
  ...bundle,
  loading: false,
  failure
});
var isListed = (state, member) => state.projects.some((p) => p.project.projectId === member.project.project.projectId && p.environmentId === member.environmentId);
var mayRead = (state, lease, member, since, now) => state.note === "" && leaseRenewedSince(lease, since, now) && isListed(state, member);
var NO_PROJECT = "No vibest project selected.";
var LOADING = "Loading…";
var ISSUES_NOT_LOADED = "Couldn't load issues";
var overviewUnknown = (member, bundle) => {
  if (member === null)
    return NO_PROJECT;
  if (bundle?.failure === "load")
    return ISSUES_NOT_LOADED;
  return bundle === null || bundle.loadedAt === 0 ? LOADING : "";
};
var activeProjectMember = (group, selectedSession, fallbackEnvironmentId) => {
  if (!group || group.members.length === 0)
    return null;
  if (selectedSession) {
    const matched = group.members.find((m) => m.environmentId === selectedSession.session.environmentId && m.project.project.projectId === selectedSession.session.projectId);
    if (matched)
      return matched;
  }
  if (fallbackEnvironmentId) {
    const matched = group.members.find((m) => m.environmentId === fallbackEnvironmentId);
    if (matched)
      return matched;
  }
  return group.members[0] ?? null;
};
var ISSUE_ORDER = [
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "blocked",
  "done",
  "canceled"
];
var ISSUE_LABELS = {
  backlog: "Backlog",
  todo: "Todo",
  in_progress: "In progress",
  in_review: "In review",
  blocked: "Blocked",
  done: "Done",
  canceled: "Canceled"
};
var issueTone = (status) => `issue_${status}`;
var issueLabel = (status) => ISSUE_LABELS[status];
var isClosedIssue = (status) => status === "done" || status === "canceled";
var groupIssues = (issues) => ISSUE_ORDER.flatMap((status) => {
  const inStatus = issues.filter((issue) => issue.status === status).sort((a, b) => a.number - b.number);
  return inStatus.length > 0 ? [{ status, issues: inStatus }] : [];
});
var issueBoard = (issues) => {
  const columns = groupIssues(issues);
  const filled = new Set(columns.map((column) => column.status));
  return { columns, empty: ISSUE_ORDER.filter((status) => !filled.has(status)) };
};
var openIssueCount = (issues) => issues.filter((issue) => !isClosedIssue(issue.status)).length;
var isHttpUrl = (ref) => /^https?:\/\//i.test(ref.trim());
var artifactRelPath = (ref) => {
  const trimmed = ref.trim();
  if (trimmed === "" || isHttpUrl(trimmed))
    return null;
  const normalized = trimmed.replace(/^\.\//, "");
  const artifacts = `${ProjectFolder.artifacts}/`;
  if (!normalized.startsWith(artifacts))
    return null;
  const rel = normalized.slice(artifacts.length);
  return rel === "" ? null : rel;
};
var sessionChipInfo = (ref, sessions) => {
  const match = sessions.find((s) => sameSession(s.session, ref)) ?? null;
  return {
    session: match,
    label: match?.session.title || ref.sessionId.slice(0, 10)
  };
};
var URGENCY = {
  idle: 0,
  working: 1,
  blocked: 2,
  done: 0,
  error: 2,
  unknown: 0
};
var urgency = (card) => card.asks.length > 0 ? 2 : URGENCY[shownStatus(card.session)];
var byUrgencyThenRecent = (a, b) => urgency(b) - urgency(a) || (b.session.session.activeAt ?? 0) - (a.session.session.activeAt ?? 0);
var agentCards = (rows, issues, attention) => {
  const names = new Map(rows.map((row) => [sessionKey(row.session.session), row.session.session.title]));
  const cards = rows.map(({ session }) => ({
    session,
    startedBy: session.parent === null ? null : names.get(sessionKey({ environmentId: session.session.environmentId, sessionId: session.parent })) ?? null,
    role: session.session.agent === "" || session.session.agent.toLowerCase() === session.session.title.toLowerCase() ? null : session.session.agent,
    issues: issues.filter((issue) => issue.sessions.some((ref) => sameSession(ref, session.session))),
    asks: attention.filter((item) => item.resolvedAt === null && item.sessionId !== null && sameSession(item, session.session))
  }));
  const active = cards.filter((card) => card.asks.length > 0 || isBusy(shownStatus(card.session)));
  const finished = cards.filter((card) => !active.includes(card));
  return { active: active.sort(byUrgencyThenRecent), finished: finished.sort(byUrgencyThenRecent) };
};
var issueRef = (card) => card.issues.map((issue) => `I-${issue.number}`).join(" ");
var headlineOf = (needsYou, toReview, working) => {
  if (needsYou > 0)
    return `${needsYou} waiting for you`;
  if (toReview > 0)
    return `Nothing is waiting for you. ${toReview} to review`;
  return working > 0 ? `Nothing needs you. ${working} working` : "Nothing needs you";
};
var agentItem = (card, title) => ({
  id: sessionKey(card.session.session),
  title,
  detail: issueRef(card),
  session: card.session
});
var focusOfStatus = {
  idle: null,
  working: "working",
  blocked: "stuck",
  done: null,
  error: "stuck",
  unknown: null
};
var focusOf = (cards, issues, attention) => {
  const all = [...cards.active, ...cards.finished];
  const quiet = (card, kind) => focusOfStatus[shownStatus(card.session)] === kind && card.asks.length === 0;
  const asked = attention.flatMap((ask) => {
    const session = all.find((card) => card.asks.includes(ask))?.session ?? null;
    return ask.resolvedAt === null ? [{ id: ask.attentionId, title: ask.summary, detail: session?.session.title ?? "", session }] : [];
  });
  const stuck = all.flatMap((card) => quiet(card, "stuck") ? [agentItem(card, `${card.session.session.title} is waiting for you`)] : []);
  const inReview = issues.flatMap((issue) => issue.status === "in_review" ? [
    {
      id: issue.issueId,
      title: `I-${issue.number} ${issue.title}`,
      detail: "In review",
      session: all.find((card) => card.issues.includes(issue))?.session ?? null
    }
  ] : []);
  const working = all.flatMap((card) => quiet(card, "working") ? [agentItem(card, card.session.session.title)] : []);
  const needsYou = [...asked, ...stuck];
  const toReview = inReview;
  return { needsYou, toReview, working, headline: headlineOf(needsYou.length, toReview.length, working.length) };
};
var environmentNote = (m) => m.status === "needs_login" ? `${m.name} needs a login: run ${loginCommand(m.environmentId)}` : [m.name, m.status.replaceAll("_", " "), m.why ?? ""].filter((part) => part !== "").join(" · ");
var projectOfflineEnvironments = (group, environments) => {
  if (!group)
    return [];
  return environments.filter((m) => m.status !== "connected" && group.members.some((member) => member.environmentId === m.environmentId));
};

// src/mods/vibest-agents/panel-parts.ts
import { h_flex as h_flex2 } from "gpui-base";
import { div as div4, svg as svg3 } from "gpui-kit";
var CHIP_LABEL_WIDTH = 140;
var statusIcon = (t, status) => svg3(`mods/vibest-agents/status-${status}.svg`).size(ICON).flex_none().text_color(t[issueTone(status)] ?? t.muted);
var chipButton = (t, id, label, leadIcon, onClick) => h_flex2().id(id).h(TAG_HEIGHT).px(TAG_INSET_X).gap(INLINE_GAP_TIGHT).items_center().rounded(RADIUS).flex_none().border(1).border_color(t.border).bg(t.hover).text_size(SMALL()).text_color(onClick === null ? t.dim : t.muted).when(onClick !== null, (el) => el.cursor_pointer().hover((s) => s.bg(t.selected).text_color(t.foreground)).on_click((_e, cx) => {
  cx.stop_propagation();
  onClick(cx);
})).when(leadIcon !== null, (el) => el.child(svg3(icon(leadIcon)).size(SMALL_ICON).flex_none().text_color(t.dim))).child(div4().max_w(CHIP_LABEL_WIDTH).truncate().child(label));
var paneText = (t, text) => div4().p(PANEL_INSET).text_size(TEXT()).text_color(t.muted).child(text);
var noProject = (t) => paneText(t, NO_PROJECT);

// src/mods/vibest-agents/attention-card.ts
var REPLY_INPUT_HEIGHT = 26;
var UI_GAP = 8;
var UI_INSET = 12;
var MARK = 16;
var FIELD_HEIGHT = 32;
var LONG_FIELD_HEIGHT = 112;
var mountUi = (memberKey, surface) => {
  const data = copyData(surface.data);
  const fields = new Map(fieldsOf(layout2(surface, data)).map((drawn) => {
    const options = { value: drawn.value, placeholder: drawn.placeholder };
    const follow = (state) => {
      state.on("change", (_e, cx) => {
        if (drawn.path !== null)
          setAt(data, drawn.path, state.value());
        cx.notify();
      });
    };
    const field = drawn.long ? { area: TextareaState.new(options) } : { input: InputState.new(options) };
    follow("area" in field ? field.area : field.input);
    return [drawn.id, field];
  }));
  return { state: "drawn", memberKey, surface, data, fields, answered: false };
};
var releaseUi = (shown) => {
  if (shown.state === "drawn")
    for (const field of shown.fields.values())
      ("area" in field ? field.area : field.input).release();
};
var mark = (t, round, on) => h_flex3().size(MARK).flex_none().items_center().justify_center().rounded(round ? MARK / 2 : RADIUS_SMALL).border(1).border_color(on ? t.accent : t.input).bg(on ? t.accent : t.background).text_size(SMALL()).text_color(t.accent_foreground).child(on ? round ? "•" : "✓" : "");
var pressable = (el, onPress) => el.cursor_pointer().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => {
  cx.stop_propagation();
  onPress(cx);
});
var drawnUi = (t, item, shown, tree, ui) => {
  const at = (id) => `att-${item.attentionId}-${id}`;
  const small = (text) => div5().text_size(SMALL()).text_color(t.muted).child(text);
  const grown = (el, grow) => el.when(grow, (it) => it.flex_1().min_w(0));
  const put = (path, value, cx) => {
    if (path !== null)
      setAt(shown.data, path, value);
    cx.notify();
  };
  const node = (d) => {
    switch (d.kind) {
      case "column":
      case "row":
        return grown(d.kind === "column" ? v_flex() : h_flex3().flex_wrap(), d.grow).gap(UI_GAP).when(d.align === "start", (it) => it.items_start()).when(d.align === "center", (it) => it.items_center()).when(d.align === "end", (it) => it.items_end()).when(d.justify === "center", (it) => it.justify_center()).when(d.justify === "end", (it) => it.justify_end()).when(d.justify === "spaceBetween", (it) => it.justify_between()).children(d.children.map(node));
      case "card":
        return grown(v_flex(), d.grow).p(UI_INSET).rounded(RADIUS).border(1).border_color(t.border).bg(t.background).child(node(d.child));
      case "divider":
        return div5().h(1).flex_none().bg(t.border);
      case "text":
        return d.caption ? grown(small(d.text), d.grow) : grown(div5(), d.grow).text_size(TEXT()).text_color(t.foreground).child(TextView.markdown(at(d.id), d.text).raw_html(false).selectable(true).on_link_click((url, cx) => cx.open_url(url)));
      case "button": {
        const reply = d.reply;
        return h_flex3().gap(INLINE_GAP).items_center().child(actionPill(t, at(d.id), d.label, d.primary, d.blocked !== null || reply === null || ui.replySending || shown.answered, (cx) => ui.answer(item.attentionId, reply, cx))).when(d.blocked !== null && d.blocked !== "", (it) => it.child(small(d.blocked)));
      }
      case "field": {
        const field = shown.fields.get(d.id);
        const frame = div5().px(CONTROL_INSET_X).rounded(RADIUS).border(1).border_color(t.input).bg(t.background).text_size(TEXT()).text_color(t.foreground).on_mouse_down("left", (_e, cx) => cx.stop_propagation());
        return grown(v_flex(), d.grow).gap(INLINE_GAP_TIGHT).when(d.label !== "", (it) => it.child(small(d.label))).child("area" in field ? frame.py(INLINE_GAP).h(LONG_FIELD_HEIGHT).child(Textarea.new(field.area).size_full()) : frame.h(FIELD_HEIGHT).flex().items_center().child(Input.new(field.input).h_full())).when(d.error !== null && d.error !== "", (it) => it.child(small(d.error)));
      }
      case "check":
        return v_flex().gap(INLINE_GAP_TIGHT).child(pressable(h_flex3().id(at(d.id)).gap(UI_GAP).items_center(), (cx) => put(d.path, !d.on, cx)).child(mark(t, false, d.on)).child(div5().text_size(TEXT()).child(d.label))).when(d.error !== null && d.error !== "", (it) => it.child(small(d.error)));
      case "choice": {
        const option = (each, i) => d.chips ? actionPill(t, at(`${d.id}-${i}`), each.label, each.on, false, (cx) => put(d.path, chosen(d, each.value), cx)) : pressable(h_flex3().id(at(`${d.id}-${i}`)).gap(UI_GAP).items_center(), (cx) => put(d.path, chosen(d, each.value), cx)).child(mark(t, !d.many, each.on)).child(div5().flex_1().min_w(0).text_size(TEXT()).child(each.label));
        return grown(v_flex(), d.grow).gap(UI_GAP).when(d.label !== "", (it) => it.child(small(d.label))).child((d.chips ? h_flex3().flex_wrap() : v_flex()).gap(UI_GAP).children(d.options.map(option))).when(d.error !== null && d.error !== "", (it) => it.child(small(d.error)));
      }
    }
  };
  return node(tree);
};
var attentionCard = (t, item, issuesById, group, ui) => {
  const linkedIssue = item.issueId ? issuesById.get(item.issueId) ?? null : null;
  const linkedSession = item.sessionId ? sessionChipInfo({ environmentId: item.environmentId, sessionId: item.sessionId }, group?.sessions ?? []) : null;
  const replying = ui.replyingId === item.attentionId;
  const shown = ui.uiOf(item);
  const drawn = shown?.state === "drawn" ? shown : null;
  const tree = drawn === null ? null : layout2(drawn.surface, drawn.data);
  return card(t, v_flex().id(`attention-${item.attentionId}`).flex_none(), "raised").gap(CARD_PART_GAP).child(div5().text_size(TEXT()).text_color(t.foreground).child(item.summary)).when(tree !== null, (el) => el.child(drawnUi(t, item, drawn, tree, ui))).when(linkedIssue !== null || linkedSession !== null, (el) => el.child(h_flex3().gap(INLINE_GAP_TIGHT).flex_wrap().items_center().when(linkedIssue !== null, (row) => row.child(h_flex3().h(TAG_HEIGHT).px(TAG_INSET_X).items_center().rounded(RADIUS).bg(t.hover).border(1).border_color(t.border).text_size(SMALL()).text_color(t.muted).child(`I-${linkedIssue.number}`))).when(linkedSession !== null, (row) => row.child(chipButton(t, `att-ses-${item.attentionId}`, linkedSession.label, "terminal", linkedSession.session?.address ? () => showSession(linkedSession.session, group) : null))))).child(h_flex3().gap(INLINE_GAP).items_center().child(actionPill(t, `att-reply-${item.attentionId}`, replying ? "Cancel" : "Reply", false, ui.replySending, (cx) => ui.toggleReply(item.attentionId, cx))).child(actionPill(t, `att-dismiss-${item.attentionId}`, "Dismiss", false, ui.replySending, (cx) => ui.dismissAttention(item.attentionId, cx)))).when(replying, (el) => el.child(h_flex3().gap(INLINE_GAP).items_center().child(div5().flex_1().min_w(0).h(REPLY_INPUT_HEIGHT).px(CONTROL_INSET_X).flex().items_center().rounded(RADIUS).bg(t.background).border(1).border_color(t.border).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(ui.replyInput).h_full().text_size(SMALL()).text_color(t.foreground))).child(actionPill(t, `att-send-${item.attentionId}`, ui.replySending ? "Sending…" : "Send", true, ui.replySending, (cx) => ui.submitReply(item.attentionId, cx)))));
};
var attentionSection = (t, attention, issuesById, group, ui) => v_flex().gap(CARD_STACK_GAP).flex_none().child(sectionLabel("Needs attention", t.blocked).child(div5().px(TAG_INSET_X).rounded(RADIUS_SMALL).bg(`${t.blocked}26`).text_color(t.blocked).child(String(attention.length)))).children(attention.map((item) => attentionCard(t, item, issuesById, group, ui)));

// src/mods/vibest-agents/view.ts
import { v_flex as v_flex7 } from "gpui-base";
import { div as div10 } from "gpui-kit";

// src/mods/vibest-agents/agents-panel.ts
import { h_flex as h_flex4, v_flex as v_flex2 } from "gpui-base";
import { div as div6, image, svg as svg4 } from "gpui-kit";

// src/shared/harness-visual.ts
var STATIC_HARNESS_ICONS = new Map([
  ["agy", { icon: "icons/antigravity.svg", tint: false, label: "Antigravity" }],
  ["antigravity", { icon: "icons/antigravity.svg", tint: false, label: "Antigravity" }],
  ["claude", { icon: "icons/claude.svg", tint: false, label: "Claude Code" }],
  ["codex", { icon: "icons/codex.svg", tint: true, label: "Codex" }],
  ["pi", { icon: "icons/pi.svg", tint: true, label: "Pi" }],
  ["opencode", { icon: "icons/opencode.svg", tint: true, label: "OpenCode" }],
  ["gemini", { icon: "icons/gemini.svg", tint: false, label: "Gemini" }],
  ["amp", { icon: "icons/amp.svg", tint: false, label: "Amp" }],
  ["goose", { icon: "icons/goose.svg", tint: true, label: "Goose" }],
  ["kimi", { icon: "icons/kimi.svg", tint: true, label: "Kimi" }]
]);
var FALLBACK_VISUAL = { icon: "icons/agent.svg", tint: true, label: "" };
var harnessVisual = (harness, known) => {
  const key = harness.trim().toLowerCase();
  const matched = known.find((p) => p.key.toLowerCase() === key || p.name.toLowerCase() === key);
  if (matched?.icon) {
    return { icon: matched.icon, tint: matched.tint, label: matched.name || harness };
  }
  const preset = STATIC_HARNESS_ICONS.get(key);
  if (preset)
    return preset;
  return { ...FALLBACK_VISUAL, label: harness };
};

// src/mods/vibest-agents/agents-panel.ts
var FINISHED = "agents-finished";
var firstBranch = (branch) => {
  const [first = "", ...rest] = branch.split(",").map((b) => b.trim());
  return rest.length > 0 ? `${first} +${rest.length}` : first;
};
var statusText = (t, status) => div6().flex_none().text_size(SMALL()).text_color(t[STATUS_TONE[status]]).child(statusLabel(status));
var agentIcon = (t, harness) => {
  const visual = harnessVisual(harness, []);
  return visual.tint ? svg4(visual.icon).size(ICON).flex_none().text_color(t.muted) : image(visual.icon).size(ICON).flex_none();
};
var cardAttribute = (t, text) => div6().flex_initial().min_w(0).truncate().text_size(SMALL()).text_color(t.dim).child(text);
var issueTag = (t, issue) => h_flex4().id(`agent-issue-${issue.issueId}`).flex_none().h(TAG_HEIGHT).px(TAG_INSET_X).gap(INLINE_GAP_TIGHT).items_center().rounded(RADIUS_SMALL).bg(t.hover).text_size(SMALL()).cursor_pointer().hover((el) => el.bg(hoverFill(t))).on_click((_e, cx) => {
  cx.stop_propagation();
  showPanelTab("issues");
}).child(statusIcon(t, issue.status)).child(div6().text_color(t.muted).child(`I-${issue.number}`));
var agentCard = (t, item, quiet, now, group) => {
  const s = item.session;
  const placed = item.issues.length > 0 || s.branch !== "" || item.startedBy !== null || !s.local;
  return card(t, v_flex2().id(`agent-${s.session.environmentId}-${s.session.sessionId}`).flex_none(), "raised").gap(CARD_PART_GAP).hover((el) => el.bg(t.hover)).cursor_pointer().on_click(() => showSession(s, group)).child(h_flex4().gap(INLINE_GAP).items_center().child(agentIcon(t, s.session.harness)).child(div6().flex_initial().min_w(0).truncate().text_size(TEXT()).font_medium().text_color(quiet ? t.muted : t.foreground).child(s.session.title)).when(item.role !== null, (el) => el.child(cardAttribute(t, item.role ?? ""))).child(div6().flex_1()).child(statusText(t, item.asks.length > 0 ? "blocked" : shownStatus(s))).child(div6().flex_none().text_size(SMALL()).text_color(t.dim).child(relativeTime(s.session.activeAt, now)))).children(item.asks.map((ask) => div6().text_size(TEXT()).text_color(t.foreground).child(ask.summary))).when(placed, (el) => el.child(h_flex4().gap(INLINE_GAP).items_center().children(item.issues.map((issue) => issueTag(t, issue))).when(s.branch !== "", (row) => row.child(cardAttribute(t, firstBranch(s.branch)))).when(item.startedBy !== null, (row) => row.child(cardAttribute(t, `from ${item.startedBy}`))).when(!s.local, (row) => row.child(div6().flex_none().px(TAG_INSET_X).rounded(RADIUS_SMALL).bg(t.hover).text_size(SMALL()).text_color(t.muted).child(group?.members.find((m) => m.environmentId === s.session.environmentId)?.label ?? s.session.environmentId)))));
};
var agentsBody = (t, shown, bundle, state, now, ui) => {
  const group = shown?.group;
  const rows = shown ? groupAgents(shown.group, shown.top) : [];
  const cards = agentCards(rows, bundle?.issues ?? [], bundle?.attention ?? []);
  const offline = projectOfflineEnvironments(group, state.environments);
  const folding = cards.active.length > 0 && cards.finished.length > 1;
  const finishedShown = !folding || ui.flipped.has(FINISHED);
  return v_flex2().id("agents-list").flex_1().min_h(0).p(PANEL_INSET).gap(CARD_STACK_GAP).overflow_y_scrollbar().when(rows.length === 0, (el) => el.child(div6().text_size(TEXT()).text_color(t.muted).child(group ? "No agents under this conversation." : "No vibest projects yet."))).children(cards.active.map((item) => agentCard(t, item, false, now, group))).when(folding, (el) => el.child(foldRow(t, FINISHED, `${cards.finished.length} finished`, finishedShown, (cx) => ui.toggleGroup(FINISHED, cx)))).when(finishedShown, (el) => el.children(cards.finished.map((item) => agentCard(t, item, true, now, group)))).children(offline.map((m) => div6().id(`offline-${m.environmentId}`).px(CARD_INSET_X).text_size(SMALL()).text_color(t.dim).truncate().child(environmentNote(m))));
};

// src/mods/vibest-agents/issues-panel.ts
import { h_flex as h_flex5, v_flex as v_flex3 } from "gpui-base";
import { div as div7 } from "gpui-kit";
var TEXT_INDENT = ICON + INLINE_GAP;
var FAILURES = {
  load: ISSUES_NOT_LOADED,
  reply: "Couldn't send the reply",
  dismiss: "Couldn't dismiss the item"
};
var COLUMN_MIN_HEIGHT = 120;
var issueCard = (t, issue, group, ui) => {
  const hasLinks = issue.sessions.length > 0 || issue.artifacts.length > 0;
  const closed = isClosedIssue(issue.status);
  return card(t, v_flex3().id(`issue-${issue.issueId}`).flex_none(), "raised").gap(CARD_PART_GAP).child(h_flex5().gap(INLINE_GAP).items_center().child(statusIcon(t, issue.status)).child(div7().flex_1().text_size(SMALL()).text_color(t.dim).child(`I-${issue.number}`)).child(div7().flex_none().text_size(SMALL()).text_color(t.dim).child(relativeTime(issue.updatedAt, ui.now)))).child(div7().pl(TEXT_INDENT).text_size(TEXT()).text_color(closed ? t.muted : t.foreground).when(closed, (el) => el.line_through()).child(issue.title)).when(hasLinks, (el) => el.child(h_flex5().pl(TEXT_INDENT).gap(INLINE_GAP_TIGHT).flex_wrap().items_center().children(issue.sessions.map((ref, idx) => {
    const info = sessionChipInfo(ref, group?.sessions ?? []);
    return chipButton(t, `issue-ses-${issue.issueId}-${idx}`, info.label, "terminal", info.session?.address ? () => showSession(info.session, group) : null);
  })).children(issue.artifacts.map((ref, idx) => {
    const rel = artifactRelPath(ref);
    return chipButton(t, `issue-art-${issue.issueId}-${idx}`, rel ?? ref, "file-text", rel === null ? null : () => ui.openArtifact(rel));
  }))));
};
var statusHeading = (t, status, count) => h_flex5().gap(INLINE_GAP).items_center().text_size(TEXT()).child(statusIcon(t, status)).child(div7().font_medium().text_color(t.foreground).child(issueLabel(status))).when(count !== null, (el) => el.child(div7().text_size(SMALL()).text_color(t.dim).child(String(count))));
var columnKey = (status) => `column-${status}`;
var boardColumn = (t, g, group, ui) => v_flex3().w(COLUMN_WIDTH).flex_none().min_h(COLUMN_MIN_HEIGHT).p(CARD_STACK_GAP).gap(CARD_STACK_GAP).rounded(RADIUS).bg(t.hover).child(div7().id(`issues-column-${g.status}`).px(CONTROL_INSET_X).h(HEADING_HEIGHT).flex().items_center().rounded(RADIUS).cursor_pointer().hover((el) => el.bg(hoverFill(t))).on_click((_e, cx) => ui.toggleGroup(columnKey(g.status), cx)).child(statusHeading(t, g.status, g.issues.length))).children(g.issues.map((issue) => issueCard(t, issue, group, ui)));
var foldedColumn = (t, g, ui) => div7().id(`issues-folded-${g.status}`).px(CARD_INSET_X).h(CARD_ROW_HEIGHT).flex().items_center().rounded(RADIUS).bg(t.hover).cursor_pointer().hover((el) => el.bg(hoverFill(t))).on_click((_e, cx) => ui.toggleGroup(columnKey(g.status), cx)).child(statusHeading(t, g.status, g.issues.length > 0 ? g.issues.length : null));
var issuesBoard = (t, board, group, ui) => {
  const all = [
    ...board.columns,
    ...board.empty.map((status) => ({ status, issues: [] }))
  ];
  const unfolded = all.filter((g) => g.issues.length > 0 !== ui.flipped.has(columnKey(g.status)));
  const folded = all.filter((g) => !unfolded.includes(g));
  return h_flex5().id("issues-board").flex_none().gap(SECTION_GAP).items_start().overflow_x_scrollbar().children(unfolded.map((g) => boardColumn(t, g, group, ui))).when(folded.length > 0, (el) => el.child(v_flex3().w(COLUMN_WIDTH).flex_none().gap(CARD_STACK_GAP).children(folded.map((g) => foldedColumn(t, g, ui)))));
};
var issueSection = (t, g, group, ui) => {
  const open = isClosedIssue(g.status) === ui.flipped.has(g.status);
  return v_flex3().flex_none().gap(CARD_STACK_GAP).child(h_flex5().id(`issues-${g.status}`).h(HEADING_HEIGHT).px(CARD_INSET_X).gap(INLINE_GAP).items_center().rounded(RADIUS).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => ui.toggleGroup(g.status, cx)).child(statusHeading(t, g.status, g.issues.length)).child(div7().flex_1()).child(chevron(open).text_color(t.dim))).when(open, (el) => el.children(g.issues.map((issue) => issueCard(t, issue, group, ui))));
};
var issuesToolbar = (t, open, ui) => h_flex5().flex_none().h(HEADING_HEIGHT).pl(CARD_INSET_X).gap(INLINE_GAP).items_center().child(div7().flex_1().text_size(SMALL()).text_color(t.dim).child(`${open} open`)).child(iconButton(t, "issues-view", ui.issuesView === "board" ? "layers" : "sidebar", (cx) => ui.toggleIssuesView(cx)));
var issuesBody = (t, group, member, bundle, ui) => {
  if (!group || !member)
    return noProject(t);
  const issues = bundle?.issues ?? [];
  const attention = bundle?.attention ?? [];
  const groups = groupIssues(issues);
  const issuesById = new Map(issues.map((issue) => [issue.issueId, issue]));
  const loading = bundle ? bundle.loading && bundle.loadedAt === 0 : true;
  const note = bundle?.failure ? FAILURES[bundle.failure] : "";
  return v_flex3().id("issues-list").flex_1().min_h(0).p(PANEL_INSET).gap(SECTION_GAP).overflow_y_scrollbar().when(attention.length > 0, (el) => el.child(attentionSection(t, attention, issuesById, group, ui))).when(note !== "", (el) => el.child(div7().text_size(SMALL()).text_color(t.dim).child(note))).when(loading, (el) => el.child(div7().text_size(TEXT()).text_color(t.dim).child("Loading issues…"))).when(!loading && note === "" && groups.length === 0 && attention.length === 0, (el) => el.child(div7().text_size(TEXT()).text_color(t.muted).child("No issues in this project yet."))).when(issues.length > 0, (el) => el.child(issuesToolbar(t, openIssueCount(issues), ui))).when(ui.issuesView === "board" && issues.length > 0, (el) => el.child(issuesBoard(t, issueBoard(issues), group, ui))).when(ui.issuesView === "list", (el) => el.children(groups.map((g) => issueSection(t, g, group, ui))));
};

// src/mods/vibest-agents/notes-panel.ts
import { v_flex as v_flex5 } from "gpui-base";
import { div as div8 } from "gpui-kit";
// src/shared/file-editor.ts
import { EditorState, TextView as TextView2, v_flex as v_flex4 } from "gpui-base";
import { theme as theme2 } from "herdr";
var markdownView = (id, text, color, size) => v_flex4().id(`${id}-scroll`).size_full().min_h(0).overflow_y_scrollbar().px(20).py(16).text_size(size).text_color(color).child(TextView2.markdown(id, text).selectable(true));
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

// src/mods/vibest-agents/notes-panel.ts
var LOAD_FAILED = "Couldn't load notes";
var notesBody = (t, member, bundle) => {
  if (!member)
    return noProject(t);
  const failed = bundle?.failure === "load";
  if (bundle?.notes) {
    return v_flex5().flex_1().min_h(0).when(failed, (el) => el.child(div8().px(PANEL_INSET).pt(PANEL_INSET).text_size(SMALL()).text_color(t.dim).child(LOAD_FAILED))).child(markdownView(`notes-${bundle.memberKey}`, bundle.notes, t.foreground, TEXT()));
  }
  if (failed)
    return paneText(t, LOAD_FAILED);
  if (!bundle || bundle.loadedAt === 0)
    return paneText(t, LOADING);
  return paneText(t, "No notes yet.");
};

// src/mods/vibest-agents/overview-panel.ts
import { h_flex as h_flex6, v_flex as v_flex6 } from "gpui-base";
import { div as div9 } from "gpui-kit";
var focusCard = (t, item, group, fallback) => card(t, v_flex6().id(`focus-${item.id}`).flex_none(), "raised").gap(CARD_PART_GAP).cursor_pointer().hover((el) => el.bg(t.hover)).on_click(() => {
  if (item.session === null || !showSession(item.session, group))
    showPanelTab(fallback);
}).child(div9().text_size(TEXT()).text_color(t.foreground).child(item.title)).when(item.detail !== "", (el) => el.child(div9().truncate().text_size(SMALL()).text_color(t.dim).child(item.detail)));
var focusSection = (t, title, color, items, group, fallback) => v_flex6().flex_none().gap(CARD_STACK_GAP).child(sectionLabel(title, color)).children(items.map((item) => focusCard(t, item, group, fallback)));
var workingRow = (t, item, group) => div9().px(CARD_INSET_X).child(h_flex6().id(`focus-working-${item.id}`).h(ROW_HEIGHT).gap(INLINE_GAP).items_center().text_size(TEXT()).text_color(t.muted).hover((el) => el.text_color(t.foreground)).cursor_pointer().on_click((_e, cx) => {
  cx.stop_propagation();
  if (item.session !== null)
    showSession(item.session, group);
}).child(div9().flex_1().min_w(0).truncate().child(item.title)).when(item.detail !== "", (el) => el.child(div9().flex_none().text_size(SMALL()).text_color(t.dim).child(item.detail))));
var overviewBody = (t, shown, member, bundle) => {
  const unknown = overviewUnknown(member, bundle);
  if (unknown !== "")
    return paneText(t, unknown);
  const group = shown?.group;
  const issues = bundle?.issues ?? [];
  const attention = bundle?.attention ?? [];
  const cards = agentCards(shown ? groupAgents(shown.group, shown.top) : [], issues, attention);
  const focus = focusOf(cards, issues, attention);
  return v_flex6().id("overview").flex_1().min_h(0).p(PANEL_INSET).gap(SECTION_GAP).overflow_y_scrollbar().child(div9().text_size(TEXT()).font_medium().text_color(focus.needsYou.length > 0 ? t.foreground : t.muted).child(focus.headline)).when(focus.needsYou.length > 0, (el) => el.child(focusSection(t, "Waiting for you", t.blocked, focus.needsYou, group, "issues"))).when(focus.toReview.length > 0, (el) => el.child(focusSection(t, "Ready to review", t.done, focus.toReview, group, "issues"))).when(focus.working.length > 0, (el) => el.child(v_flex6().flex_none().child(sectionLabel("Working", t.dim)).children(focus.working.map((item) => workingRow(t, item, group)))));
};

// src/mods/vibest-agents/view.ts
var shownGroup = (groups, chosen) => {
  const [first] = groups;
  return chosen ?? (first ? { group: first, top: mainSession(first.tops) } : null);
};
var inspectorBody = (t, shown, member, bundle, state, now, ui) => {
  switch (ui.tab) {
    case "overview":
      return overviewBody(t, shown, member, bundle);
    case "agents":
      return agentsBody(t, shown, bundle, state, now, ui);
    case "issues":
      return issuesBody(t, shown?.group, member, bundle, ui);
    case "notes":
      return notesBody(t, member, bundle);
  }
};
var panelNote = (t, note) => div10().h(ROW_HEIGHT).px(PANEL_INSET).flex_none().truncate().text_size(SMALL()).text_color(t.dim).child(note);
var inspectorView = (t, shown, member, bundle, state, now, ui) => {
  return v_flex7().id("agents").size_full().min_h(0).bg(t.background).overflow_hidden().track_focus(ui.handle).on_mouse_down("left", (_e, cx) => ui.focusPanel(cx)).on_key_down((e, cx) => ui.onKeyDown(e, cx)).child(inspectorBody(t, shown, member, bundle, state, now, ui)).when(ui.tab === "agents" && state.note !== "", (el) => el.child(panelNote(t, state.note)));
};
var inspectorBadges = (shown, bundle) => ({
  agents: shown ? groupAgents(shown.group, shown.top).length : 0,
  issues: bundle ? openIssueCount(bundle.issues) : 0,
  attention: bundle?.attention.length ?? 0
});

// src/mods/vibest-agents/index.ts
var CLOCK_MS = 30000;
var memberKeyOf = (member) => `${member.environmentId}:${member.project.project.projectId}`;
var emptyBundle = (member) => ({
  memberKey: memberKeyOf(member),
  directory: member.project.project.directory,
  environmentId: member.environmentId,
  loading: true,
  issues: [],
  failure: null,
  attention: [],
  info: null,
  notes: null,
  loadedAt: 0
});

class Agents extends View {
  now;
  startedAt;
  feed;
  cx;
  tab;
  flipped;
  issuesView;
  replyingId;
  replySending;
  replyInput;
  handle;
  inputFocused = false;
  bundles;
  inFlight;
  again;
  activeMember;
  seenChange;
  uis;
  init(_props, cx) {
    this.now = Date.now();
    this.startedAt = this.now;
    this.feed = new SharedVibestState;
    this.cx = cx;
    this.handle = cx.focus_handle();
    this.inputFocused = false;
    this.tab = inspectorTab();
    this.flipped = new Set;
    this.issuesView = viewState.issuesView.get();
    this.replyingId = null;
    this.replySending = false;
    this.bundles = new Map;
    this.inFlight = new Set;
    this.again = new Set;
    this.activeMember = null;
    this.seenChange = 0;
    this.uis = new Map;
    this.replyInput = InputState2.new({ placeholder: "Type reply and press Enter…" });
    this.replyInput.on("focus", (_e, focused) => {
      this.inputFocused = true;
      setPanelFocus("agents", true);
      focused.notify();
    });
    this.replyInput.on("blur", (_e, blurred) => {
      this.inputFocused = false;
      setPanelFocus("agents", this.handle.is_focused());
      blurred.notify();
    });
    this.replyInput.on("submit", (_e, submitted) => {
      if (this.replyingId !== null)
        this.submitReply(this.replyingId, submitted);
    });
    if (checking())
      return;
    cx.spawn(async () => {
      for (;; ) {
        if (await nextCommand() === "focus") {
          this.handle.focus();
          setPanelFocus("agents", true);
        }
      }
    });
    cx.timer.every(CLOCK_MS, (ticked) => {
      this.now = Date.now();
      ticked.notify();
    });
  }
  refreshMember(member) {
    const key = memberKeyOf(member);
    if (!mayRead(this.feed.state, this.feed.lease, member, this.startedAt, Date.now()))
      return;
    if (this.inFlight.has(key)) {
      this.again.add(key);
      return;
    }
    this.inFlight.add(key);
    const existing = this.bundles.get(key) ?? emptyBundle(member);
    this.bundles.set(key, { ...existing, loading: true });
    this.cx.spawn(async (task) => {
      const next = await projectSnapshot(member.project.project.projectId, member.environmentId, member.machine).then((snap) => loadedBundle(existing, snap, Date.now()), () => failedBundle(existing, "load"));
      this.bundles.set(key, next);
      this.forgetUis(key, next.attention);
      this.inFlight.delete(key);
      if (this.again.delete(key))
        this.refreshMember(member);
      task.notify();
    });
  }
  failed(member, failure) {
    const key = memberKeyOf(member);
    this.bundles.set(key, failedBundle(this.bundles.get(key) ?? emptyBundle(member), failure));
  }
  uiOf(item, memberKey) {
    if (item.ui?.type !== "a2ui" || checking())
      return null;
    const key = `${memberKey}:${item.attentionId}`;
    const known = this.uis.get(key);
    if (known)
      return known;
    const member = this.activeMember;
    const loading = { state: "loading", memberKey };
    this.uis.set(key, loading);
    this.cx.spawn(async (task) => {
      const surface = await attentionUi(member.project.project.projectId, member.environmentId, item.attentionId).then((answer) => answer === null ? null : surfaceOf(answer.messages), () => null);
      if (this.uis.get(key) !== loading)
        return;
      this.uis.set(key, surface === null ? { state: "summary", memberKey } : mountUi(memberKey, surface));
      task.notify();
    });
    return loading;
  }
  forgetUis(memberKey, open) {
    const kept = new Set(open.map((item) => `${memberKey}:${item.attentionId}`));
    for (const [id, shown] of this.uis) {
      if (shown.memberKey !== memberKey || kept.has(id))
        continue;
      releaseUi(shown);
      this.uis.delete(id);
    }
  }
  submitReply(id, cx) {
    const message = this.replyInput.value().trim();
    if (message !== "")
      this.answer(id, message, cx);
  }
  answer(id, message, cx) {
    const member = this.activeMember;
    if (!member || this.replySending)
      return;
    this.replySending = true;
    cx.notify();
    this.cx.spawn(async (task) => {
      await replyAttention(member.project.project.projectId, member.environmentId, id, message).then(() => {
        if (this.activeMember && memberKeyOf(this.activeMember) === memberKeyOf(member) && this.replyingId === id) {
          this.replyingId = null;
          this.replyInput.set_value("");
        }
        const key = `${memberKeyOf(member)}:${id}`;
        const shown = this.uis.get(key);
        if (shown?.state === "drawn")
          this.uis.set(key, { ...shown, answered: true });
        this.refreshMember(member);
      }, () => this.failed(member, "reply"));
      this.replySending = false;
      task.notify();
    });
  }
  dismissAttention(id, cx) {
    const member = this.activeMember;
    if (!member || this.replySending)
      return;
    this.replySending = true;
    cx.notify();
    this.cx.spawn(async (task) => {
      await resolveAttention(member.project.project.projectId, member.environmentId, id).then(() => {
        if (this.activeMember && memberKeyOf(this.activeMember) === memberKeyOf(member) && this.replyingId === id) {
          this.replyingId = null;
          this.replyInput.set_value("");
        }
        this.refreshMember(member);
      }, () => this.failed(member, "dismiss"));
      this.replySending = false;
      task.notify();
    });
  }
  close() {
    this.inputFocused = false;
    setPanelFocus("agents", false);
    this.replyInput.release();
    this.handle.release();
    for (const shown of this.uis.values())
      releaseUi(shown);
  }
  onKeyDown(e, cx) {
    if (e.keystroke !== "cmd-w")
      return;
    cx.stop_propagation();
    if (closeActivePanelTab()) {
      markPanelClosedNow();
      this.handle.focus();
      cx.notify();
    }
  }
  followTabs(member) {
    const tab = inspectorTab();
    const opened = tab !== this.tab;
    this.tab = tab;
    if (member !== null && !checking() && opened)
      this.refreshMember(member);
  }
  render() {
    const state = this.feed.state;
    const groups = projectGroups(state);
    const chosen = shownGroup(groups, selected(groups));
    const focusedTarget = checking() ? null : focusedVibestSession(groups, state.sessions, panes2());
    const fallbackEnvironmentId = startRequest()?.environmentId ?? focusedTarget?.session.session.environmentId ?? null;
    const member = activeProjectMember(chosen?.group, chosen?.top ?? null, fallbackEnvironmentId);
    const previousKey = this.activeMember ? memberKeyOf(this.activeMember) : null;
    const nextKey = member ? memberKeyOf(member) : null;
    this.activeMember = member;
    if (!checking() && member !== null && nextKey !== null) {
      const existing = this.bundles.get(nextKey);
      if (nextKey !== previousKey && this.replyingId !== null) {
        this.replyingId = null;
      }
      if (!existing || nextKey !== previousKey || member.project.changedAt !== this.seenChange) {
        this.refreshMember(member);
      }
      this.seenChange = member.project.changedAt;
    }
    this.followTabs(member);
    const loaded = nextKey ? this.bundles.get(nextKey) ?? null : null;
    const bundle = withFeedIssues(loaded, member?.project.project.projectId, this.feed.issues);
    if (!checking()) {
      setPanelFocus("agents", this.handle.is_focused() || this.inputFocused);
      publishBadges(inspectorBadges(chosen, bundle));
    }
    const ui = {
      tab: this.tab,
      now: this.now,
      flipped: this.flipped,
      issuesView: this.issuesView,
      toggleIssuesView: (cx) => {
        this.issuesView = this.issuesView === "board" ? "list" : "board";
        viewState.issuesView.set(this.issuesView);
        cx.notify();
      },
      replyingId: this.replyingId,
      replySending: this.replySending,
      replyInput: this.replyInput,
      handle: this.handle,
      focusPanel: (cx) => {
        this.handle.focus();
        setPanelFocus("agents", true);
        cx.notify();
      },
      onKeyDown: (e, cx) => this.onKeyDown(e, cx),
      toggleGroup: (status, cx) => {
        if (!this.flipped.delete(status))
          this.flipped.add(status);
        cx.notify();
      },
      toggleReply: (id, cx) => {
        this.replyingId = this.replyingId === id ? null : id;
        this.replyInput.set_value("");
        if (this.replyingId !== null)
          this.replyInput.focus();
        cx.notify();
      },
      submitReply: (id, cx) => this.submitReply(id, cx),
      dismissAttention: (id, cx) => this.dismissAttention(id, cx),
      uiOf: (item) => nextKey === null ? null : this.uiOf(item, nextKey),
      answer: (id, message, cx) => this.answer(id, message, cx),
      openArtifact: (rel) => {
        const folder = bundle?.info?.artifacts;
        if (folder && member && member.machine !== undefined)
          showPanelFile(artifactFile(folder, rel, member.machine));
      }
    };
    return inspectorView(themeColors(), chosen, member, bundle, state, this.now, ui);
  }
}
export {
  Agents as default
};
