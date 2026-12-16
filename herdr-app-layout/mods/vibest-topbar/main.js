// src/mods/vibest-topbar/index.ts
import { ScrollHandle } from "gpui-base";
import { View } from "gpui-kit";
import { checking, nextCommand, panes as panes2, spaces as spaces4, window as window3 } from "herdr";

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
var topbarTabContextItems = (input) => {
  const { tab, spaceTabCount } = input;
  if (tab.kind === "start") {
    return [
      {
        kind: "action",
        id: "start-close-tab",
        label: "Close tab",
        icon: "x",
        action: { kind: "close-start-tab" }
      }
    ];
  }
  if (tab.kind === "space-tab") {
    const items = [
      {
        kind: "action",
        id: "space-rename-tab",
        label: "Rename tab…",
        icon: "square-pen",
        action: { kind: "rename-tab", tabId: tab.tabId }
      },
      { kind: "separator" },
      {
        kind: "action",
        id: "space-close-tab",
        label: "Close tab",
        icon: "x",
        action: { kind: "close-space-tab", tabId: tab.tabId }
      }
    ];
    if (spaceTabCount > 1) {
      items.push({
        kind: "action",
        id: "space-close-others",
        label: "Close other tabs",
        icon: "x",
        action: { kind: "close-other-space-tabs", spaceId: tab.spaceId, keepTabId: tab.tabId }
      });
    }
    return items;
  }
  const items = [
    {
      kind: "action",
      id: "ses-copy-id",
      label: "Copy session ID",
      icon: "files",
      action: { kind: "copy-text", text: tab.sessionId }
    }
  ];
  if (tab.closable) {
    items.push({
      kind: "action",
      id: "ses-close-tab",
      label: "Close tab",
      icon: "x",
      action: { kind: "close-project-tab", projectKey: tab.projectKey, tabKey: tab.key }
    });
  }
  return items;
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
var sameSession = (a, b) => a.environmentId === b.environmentId && a.sessionId === b.sessionId;
var NOT_CONNECTED = "Not connected to vibest";
var MODS_OUTDATED = "The vibest mods need updating to match vibest";
var REFUSED = "vibest refused the connection";
var CANNOT_WATCH = new Set([NOT_CONNECTED, MODS_OUTDATED, REFUSED]);
var refusalNote = (tag) => tag === "ProtocolRejected" ? MODS_OUTDATED : REFUSED;
var shownStatus = (s) => s.status === "unknown" && s.session.state === "running" ? "working" : s.status;
var runningInHc = (s) => s.session.terminal?.runtime === "hc";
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
var SHOWS_MARK = {
  idle: false,
  working: true,
  blocked: true,
  done: true,
  error: true,
  unknown: false
};
var isAgentStatus = (status) => (status in STATUS_TONE);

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
var closeProjectTab = (state, projectKey, key) => {
  const list = projectTabList(state, projectKey);
  const index = list.entries.findIndex((item) => entryTabKey(item) === key);
  const target = index === -1 ? undefined : list.entries[index];
  if (!target || !isClosableEntry(target))
    return { next: state, focus: null };
  const entries = list.entries.filter((_, i) => i !== index);
  const valid = new Set(entries.map(entryTabKey));
  const mru = list.mru.filter((k) => k !== key && valid.has(k));
  if (list.activeKey !== key) {
    return {
      next: withProjectList(state, projectKey, { entries, activeKey: list.activeKey, mru }),
      focus: null
    };
  }
  const neighbor = entries[Math.min(index, entries.length - 1)] ?? null;
  if (neighbor === null) {
    return { next: withProjectList(state, projectKey, EMPTY_PROJECT_TAB_LIST), focus: null };
  }
  const nextKey = entryTabKey(neighbor);
  return {
    next: withProjectList(state, projectKey, { entries, activeKey: nextKey, mru: bumpMru(mru, nextKey, valid) }),
    focus: neighbor
  };
};
var previousProjectTab = (state, projectKey) => {
  const list = projectTabList(state, projectKey);
  if (list.entries.length < 2)
    return null;
  const byKey = new Map(list.entries.map((entry) => [entryTabKey(entry), entry]));
  for (const key of list.mru) {
    if (key === list.activeKey)
      continue;
    const match = byKey.get(key);
    if (match)
      return match;
  }
  return list.entries.find((entry) => entryTabKey(entry) !== list.activeKey) ?? null;
};
var lastActiveProjectTab = (state, projectKey) => {
  const list = projectTabList(state, projectKey);
  if (list.entries.length === 0)
    return null;
  const byKey = new Map(list.entries.map((entry) => [entryTabKey(entry), entry]));
  if (list.activeKey !== null) {
    const active = byKey.get(list.activeKey);
    if (active)
      return active;
  }
  for (const key of list.mru) {
    const match = byKey.get(key);
    if (match)
      return match;
  }
  return list.entries[0] ?? null;
};
var projectTabAtIndex = (state, projectKey, oneBasedIndex) => {
  if (oneBasedIndex < 1)
    return null;
  return projectTabList(state, projectKey).entries[oneBasedIndex - 1] ?? null;
};
var findProjectForSession = (state, ref) => {
  for (const [projectKey, list] of Object.entries(state.byProject)) {
    if (list.entries.some((entry) => ref !== null && sameSession(entry, ref)))
      return projectKey;
  }
  return null;
};
var pruneProjectTabs = (state, live) => {
  const liveByKey = new Map(live.sessions.map((s) => [sessionTabKey(s), s]));
  const topsByProject = new Map;
  for (const session of live.sessions) {
    if (!session.isTop || !session.running)
      continue;
    const list = topsByProject.get(session.projectKey) ?? [];
    list.push(session);
    topsByProject.set(session.projectKey, list);
  }
  const allProjects = new Set([...Object.keys(state.byProject), ...topsByProject.keys()]);
  const nextByProject = {};
  for (const projectKey of allProjects) {
    const list = state.byProject[projectKey] ?? EMPTY_PROJECT_TAB_LIST;
    const topEntries = [];
    const extraEntries = [];
    const seen = new Set;
    let nestedUnder = null;
    for (const entry of list.entries) {
      const key = entryTabKey(entry);
      if (seen.has(key))
        continue;
      const match = liveByKey.get(key);
      if (match) {
        if (match.projectKey !== projectKey || !match.running && !match.isTop)
          continue;
        seen.add(key);
        const refreshed = {
          kind: "session",
          environmentId: entry.environmentId,
          sessionId: entry.sessionId,
          title: match.title || entry.title,
          topLevel: match.isTop,
          running: match.running
        };
        if (refreshed.topLevel)
          topEntries.push(refreshed);
        else if (entry.topLevel) {
          if (list.activeKey === key && match.parentId !== null) {
            nestedUnder = { environmentId: entry.environmentId, parentId: match.parentId };
          }
        } else
          extraEntries.push(refreshed);
      } else if (live.pendingEnvironments === null || live.pendingEnvironments.has(entry.environmentId)) {
        seen.add(key);
        if (entry.topLevel)
          topEntries.push(entry);
        else
          extraEntries.push(entry);
      }
    }
    for (const top of topsByProject.get(projectKey) ?? []) {
      const key = sessionTabKey(top);
      if (seen.has(key))
        continue;
      seen.add(key);
      topEntries.push({
        kind: "session",
        environmentId: top.environmentId,
        sessionId: top.sessionId,
        title: top.title,
        topLevel: true,
        running: true
      });
    }
    const entries = [...topEntries, ...extraEntries];
    if (entries.length === 0)
      continue;
    const valid = new Set(entries.map(entryTabKey));
    const mru = list.mru.filter((k) => valid.has(k));
    const parentKey = nestedUnder === null ? null : sessionTabKey({ environmentId: nestedUnder.environmentId, sessionId: nestedUnder.parentId });
    const activeKey = parentKey !== null && valid.has(parentKey) ? parentKey : list.activeKey !== null && valid.has(list.activeKey) ? list.activeKey : mru[0] ?? (entries[0] ? entryTabKey(entries[0]) : null);
    nextByProject[projectKey] = { entries, activeKey, mru };
  }
  return { byProject: nextByProject };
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
var WORKSPACE = "workspace";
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
var lightsShown = () => {
  const w = window();
  return w?.platform === "macos" && !w.fullscreen;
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

// src/shared/project-tabs-store.ts
import { focused, setShared as setShared3, shared as shared3, spaces } from "herdr";

// src/shared/turn-replies.ts
var TURN_ENDED = new Set([
  "session.execution.completed",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.execution.unresolved"
]);
var isTurnEnded = (event) => TURN_ENDED.has(event.type);
var turnReplyOf = (event) => {
  const reply = isTurnEnded(event) ? event.data.reply ?? "" : "";
  return reply.trim() === "" ? null : { id: event.eventId, created: event.createdAt, reply };
};
var liveSessionKeys = (keys, live, pendingEnvironments) => keys.filter((key) => live.has(key) || pendingEnvironments === null || pendingEnvironments.has(key.slice(0, key.lastIndexOf(":"))));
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
var pruneFeedSessions = (live, pendingEnvironments) => {
  const store = readStore();
  const marked = Object.keys(store);
  const stillMarked = liveSessionKeys(marked, live, pendingEnvironments);
  if (stillMarked.length !== marked.length) {
    localStorage.setItem(FEED_READ, JSON.stringify(Object.fromEntries(stillMarked.map((key) => [key, store[key]]))));
  }
};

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
var watchRoot = (watched, sessions, paneTerminals, focus) => {
  if (watched !== null) {
    const now = sessions.find((s) => sameSession(s.session, watched));
    if (now?.session.terminal === null)
      return { watched: null, exited: { projectKey: watched.projectKey, session: now } };
    if (now && (now.address === null || !paneTerminals.has(now.address)))
      return { watched, exited: null };
  }
  const next = focus !== null && focus.session.parent === null ? {
    projectKey: focus.group.key,
    environmentId: focus.session.session.environmentId,
    sessionId: focus.session.session.sessionId
  } : null;
  return { watched: next, exited: null };
};

// src/shared/project-tabs-store.ts
var SYNC_KEY = SIGNAL.projectTabsSync;
var PENDING_MS = 1000;
var EMPTY_SYNC = { pendingFullKey: null, pendingUntil: 0, observedFullKey: null };
var fullKeyOf = (projectKey, tabKey) => `${projectKey}\x00${tabKey}`;
var readSyncState = () => {
  const raw = String(shared3(SYNC_KEY) ?? "");
  if (raw === "")
    return EMPTY_SYNC;
  const parsed = JSON.parse(raw);
  return {
    pendingFullKey: parsed.pendingFullKey ? String(parsed.pendingFullKey) : null,
    pendingUntil: Number(parsed.pendingUntil ?? 0),
    observedFullKey: parsed.observedFullKey ? String(parsed.observedFullKey) : null
  };
};
var writeSyncState = (next) => {
  const raw = JSON.stringify(next);
  if (String(shared3(SYNC_KEY) ?? "") !== raw)
    setShared3(SYNC_KEY, raw);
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
var removeProjectTab = (projectKey, key) => {
  const before = readProjectTabs();
  const beforeList = projectTabList(before, projectKey);
  const result = closeProjectTab(before, projectKey, key);
  if (!projectTabsEqual(before, result.next))
    writeProjectTabs(result.next);
  if (result.focus !== null) {
    const focusFullKey = fullKeyOf(projectKey, entryTabKey(result.focus));
    writeSyncState({
      pendingFullKey: focusFullKey,
      pendingUntil: Date.now() + PENDING_MS,
      observedFullKey: focusFullKey
    });
  } else if (beforeList.activeKey === key) {
    writeSyncState({ pendingFullKey: null, pendingUntil: 0, observedFullKey: fullKeyOf(projectKey, key) });
  }
  return result;
};
var activeFocus = () => resolveActiveFocus(focused(), spaces());
var focusedVibestSession = (groups, sessions, allPanes) => resolveFocusedVibestSession(groups, sessions, allPanes, activeFocus());
var sameSync = (a, b) => a.pendingFullKey === b.pendingFullKey && a.pendingUntil === b.pendingUntil && a.observedFullKey === b.observedFullKey;
var syncProjectTabs = (input) => {
  const liveSessions = [];
  for (const group of input.groups) {
    for (const session of group.sessions) {
      liveSessions.push({
        projectKey: group.key,
        environmentId: session.session.environmentId,
        sessionId: session.session.sessionId,
        title: session.session.title,
        isTop: session.parent === null,
        running: runningInHc(session),
        parentId: session.parent
      });
    }
  }
  const { pendingEnvironments } = input;
  const now = Date.now();
  const before = readProjectTabs();
  let next = pruneProjectTabs(before, { sessions: liveSessions, pendingEnvironments });
  pruneFeedSessions(new Set(input.sessions.map((s) => sessionKey(s.session))), pendingEnvironments);
  const syncBefore = readSyncState();
  let syncNext = syncBefore;
  const liveFocus = focusedVibestSession(input.groups, input.sessions, input.panes);
  const ownedFocus = liveFocus !== null && liveFocus.session.parent !== null;
  if (!input.startActive && liveFocus !== null && !ownedFocus) {
    const projectKey = liveFocus.group.key;
    const entry = sessionTabEntryFrom(liveFocus.session);
    const tabKey = entryTabKey(entry);
    const liveFullKey = fullKeyOf(projectKey, tabKey);
    const currentList = projectTabList(next, projectKey);
    if (syncBefore.pendingFullKey !== null) {
      if (liveFullKey === syncBefore.pendingFullKey) {
        next = activateProjectTab(next, projectKey, entry);
        syncNext = { pendingFullKey: null, pendingUntil: 0, observedFullKey: liveFullKey };
      } else if (now >= syncBefore.pendingUntil) {
        if (liveFullKey !== syncBefore.observedFullKey) {
          next = activateProjectTab(next, projectKey, entry);
          syncNext = { pendingFullKey: null, pendingUntil: 0, observedFullKey: liveFullKey };
        } else {
          syncNext = { pendingFullKey: null, pendingUntil: 0, observedFullKey: syncBefore.observedFullKey };
        }
      }
    } else if (liveFullKey !== syncBefore.observedFullKey) {
      next = activateProjectTab(next, projectKey, entry);
      syncNext = { pendingFullKey: null, pendingUntil: 0, observedFullKey: liveFullKey };
    } else if (currentList.activeKey !== tabKey && currentList.entries.some((item) => entryTabKey(item) === tabKey)) {
      next = activateProjectTab(next, projectKey, entry);
    }
  }
  if (!projectTabsEqual(before, next))
    writeProjectTabs(next);
  if (!sameSync(syncBefore, syncNext))
    writeSyncState(syncNext);
  return { tabs: next, focused: liveFocus };
};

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
var isRecentClose = (closedAt, now, windowMs = 150) => closedAt > 0 && now >= closedAt && now - closedAt <= windowMs;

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
var markPanelClosedNow = () => {
  setShared4(CLOSED_AT_KEY, String(Date.now()));
};
var recentlyClosedPanel = (windowMs = 150) => {
  const raw = Number(shared4(CLOSED_AT_KEY) ?? 0);
  return Number.isFinite(raw) && isRecentClose(raw, Date.now(), windowMs);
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

// src/shared/project-space.ts
var TAB_PREFIX = "vibest-";
var local = (id) => id.slice(id.indexOf("/") + 1);
var projectSpace = (projectId) => `${TAB_PREFIX}${projectId}`;
var isProjectSpace = (id) => local(id).startsWith(TAB_PREFIX);
var isProjectTab = (tab) => local(tab ?? "").startsWith(TAB_PREFIX);
var opensByPeek = (pane, spaceId, s) => pane === undefined || s.parent !== null && local(spaceId ?? "") === projectSpace(s.projectId) && local(pane.tab) === `${TAB_PREFIX}${s.sessionId}`;
var tabSessionRef = (tab, groups) => {
  if (!isProjectTab(tab))
    return null;
  const name = local(tab);
  const machine = name === tab ? null : tab.slice(0, tab.length - name.length - 1);
  const owners = new Set(groups.flatMap((g) => g.members.filter((m) => m.machine === machine).map((m) => m.environmentId)));
  return owners.size === 1 ? { environmentId: [...owners][0], sessionId: name.slice(TAB_PREFIX.length) } : null;
};

// src/shared/text-size.ts
import { settings } from "herdr";
var TEXT = () => 14;

// src/shared/vibest-source.ts
import net from "net";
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

// src/shared/sse.ts
import { Buffer } from "buffer";
var HEAD_END = [13, 10, 13, 10];
var BLOCK_END = [10, 10];
var find = (bytes, needle) => {
  const [first = -1] = needle;
  for (let i = bytes.indexOf(first);i >= 0 && i + needle.length <= bytes.length; i = bytes.indexOf(first, i + 1)) {
    if (needle.every((b, j) => bytes[i + j] === b))
      return i;
  }
  return -1;
};
var text2 = (bytes) => Buffer.from(bytes.slice()).toString("utf8");
var blockOf = (text) => {
  let event = "message";
  const data = [];
  for (const line of text.replaceAll("\r", "").split(`
`)) {
    if (line.startsWith("event:"))
      event = line.slice(6).trim();
    else if (line.startsWith("data:"))
      data.push(line.slice(5).trimStart());
  }
  return data.length === 0 ? null : { event, body: data.join(`
`) };
};
var frame = ({ event, body }) => {
  if (event === "message")
    return { result: [JSON.parse(body)] };
  const error = (() => {
    try {
      return JSON.parse(body);
    } catch {
      return { message: body };
    }
  })();
  return { error: { ...error, _tag: error?._tag ?? event } };
};

class SseResponse {
  status = 0;
  pending = new Uint8Array(0);
  blocks(bytes) {
    const joined = new Uint8Array(this.pending.length + bytes.length);
    joined.set(this.pending);
    joined.set(bytes, this.pending.length);
    this.pending = joined;
    if (this.status === 0) {
      const end = find(this.pending, HEAD_END);
      if (end < 0)
        return [];
      this.status = Number(text2(this.pending.subarray(0, end)).split(" ")[1]) || -1;
      this.pending = this.pending.subarray(end + HEAD_END.length);
    }
    if (this.status !== 200)
      return [];
    const found = [];
    for (let end = find(this.pending, BLOCK_END);end >= 0; end = find(this.pending, BLOCK_END)) {
      const next = blockOf(text2(this.pending.subarray(0, end)));
      this.pending = this.pending.subarray(end + BLOCK_END.length);
      if (next)
        found.push(next);
    }
    return found;
  }
  push(bytes) {
    return this.blocks(bytes).map(frame);
  }
  messages(bytes) {
    return this.blocks(bytes).flatMap((block) => block.event === "message" ? [block.body] : []);
  }
  refusalTag() {
    try {
      return String(JSON.parse(text2(this.pending))._tag ?? "");
    } catch {
      return "";
    }
  }
}

// src/shared/harness-list.ts
var harnessOf = (info) => ({ id: info.harnessId, availability: info.status.type });
var upsert = (harnesses, next) => harnesses.some((h) => h.id === next.id) ? harnesses.map((h) => h.id === next.id ? next : h) : [...harnesses, next];
var withoutHarnessList = (state, environmentId) => ({
  ...state,
  harnesses: state.harnesses.filter((list) => list.environmentId !== environmentId)
});
var harnessesConnected = (state, environmentId, infos) => ({
  ...state,
  harnesses: [
    ...state.harnesses.filter((list) => list.environmentId !== environmentId),
    { environmentId, harnesses: infos.map(harnessOf) }
  ]
});
var harnessChanged = (state, environmentId, info) => ({
  ...state,
  harnesses: state.harnesses.map((list) => list.environmentId === environmentId ? { ...list, harnesses: upsert(list.harnesses, harnessOf(info)) } : list)
});

// src/shared/watch-state.ts
var RECONNECTING = "Reconnecting to vibest…";
var RECENT_ISSUES = 100;
var RECENT_REPLIES = 200;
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
var project = (p, environmentId, now) => ({
  project: p,
  environmentId,
  changedAt: now
});
var herdrAddress = (t) => t?.runtime === "hc" && t.environmentId === undefined ? t.target.address ?? null : null;
var branchOf = (git) => (git?.type === "known" ? git.branch : "").split(`
`).map((line) => line.split("=").at(-1) ?? "").filter((branch) => branch !== "").join(", ");
var UNOBSERVED = {
  status: "unknown",
  branch: ""
};
var session = (s, localEnvironmentId, before) => ({
  session: s,
  local: s.environmentId === localEnvironmentId,
  parent: s.parentSessionId,
  address: herdrAddress(s.terminal),
  status: before?.status ?? UNOBSERVED.status,
  branch: before?.branch ?? UNOBSERVED.branch
});
var observed = (s, status) => ({
  ...s,
  status: status.status,
  branch: branchOf(status.git)
});
var matching = (ref) => (s) => sameSession(s.session, ref);
var sameProject = (projectId, where) => (p) => p.project.projectId === projectId && p.environmentId === where;
var withStatus = (sessions, status) => sessions.map((s) => sameSession(s.session, status) ? observed(s, status) : s);
var upsert2 = (list, next, same) => list.some(same) ? list.map((item) => same(item) ? next : item) : [...list, next];
var upsertSession = (list, next) => upsert2(list, next, matching(next.session));
var upsertProject = (list, next) => upsert2(list, next, sameProject(next.project.projectId, next.environmentId));
var touched = (projects, projectId, where, now) => projects.map((p) => sameProject(projectId, where)(p) ? { ...p, changedAt: now } : p);
var withoutEnvironment = (state, where) => ({
  ...withoutHarnessList(state, where),
  projects: state.projects.filter((p) => p.environmentId !== where),
  sessions: state.sessions.filter((s) => s.session.environmentId !== where)
});
var upsertIssue = (issues, next) => [
  ...issues.filter((issue) => issue.environmentId !== next.environmentId || issue.issueId !== next.issueId),
  next
].slice(-RECENT_ISSUES);
var turnEnded = (state, event) => {
  if (!("durable" in event))
    return state;
  const reply = turnReplyOf(event);
  if (reply === null)
    return state;
  const next = { environmentId: event.environmentId, sessionId: event.durable.aggregateId, reply };
  return { ...state, replies: [...state.replies, next].slice(-RECENT_REPLIES) };
};
var pendingEnvironments = (state, lists) => {
  if (state.note !== "" || state.localEnvironmentId === null)
    return null;
  const pending = new Set([state.localEnvironmentId, ...state.environments.map((e) => e.environmentId)]);
  for (const list of lists)
    pending.delete(list.environmentId);
  return pending;
};
var withInventory = (state, inventory) => {
  const { environmentId: localEnvironmentId, data: environments } = inventory;
  if (state.localEnvironmentId !== null && state.localEnvironmentId !== localEnvironmentId) {
    return { ...emptyState(state.note), localEnvironmentId, environments };
  }
  const known = new Set([localEnvironmentId, ...environments.map((e) => e.environmentId)]);
  return {
    ...state,
    localEnvironmentId,
    environments,
    harnesses: [],
    sessions: state.sessions.filter((s) => known.has(s.session.environmentId)),
    projects: state.projects.filter((p) => known.has(p.environmentId)),
    replies: state.replies.filter((s) => known.has(s.environmentId)),
    issues: state.issues.filter((i) => known.has(i.environmentId))
  };
};
var applyLists = (state, where, lists, now) => {
  const kept = withoutEnvironment(state, where);
  const before = (s) => state.sessions.find(matching(s));
  const sessions = lists.sessions.reduce((all, s) => upsertSession(all, session(s, state.localEnvironmentId, before(s))), kept.sessions);
  return {
    ...harnessesConnected(kept, where, lists.harnesses),
    projects: lists.projects.reduce((all, p) => upsertProject(all, project(p, where, now)), kept.projects),
    sessions: lists.statuses.reduce(withStatus, sessions),
    ...lists.peer && {
      environments: state.environments.map((e) => e.environmentId === where ? { ...e, here: lists.peer.here } : e)
    },
    ...where === state.localEnvironmentId && { localKind: lists.localKind ?? null, note: "" }
  };
};
var apply = {
  "project.updated": (state, event, now) => ({
    ...state,
    projects: upsertProject(state.projects, project(event.data.project, event.environmentId, now))
  }),
  "session.updated": (state, event, now) => {
    const s = event.data.session;
    const where = s.environmentId;
    return {
      ...state,
      projects: touched(state.projects, s.projectId, where, now),
      sessions: upsertSession(state.sessions, session(s, state.localEnvironmentId, state.sessions.find(matching(s))))
    };
  },
  "session.status": (state, event) => ({ ...state, sessions: withStatus(state.sessions, event.data.status) }),
  "session.removed": (state, event, now) => ({
    ...state,
    projects: touched(state.projects, event.data.projectId, event.environmentId, now),
    sessions: state.sessions.filter((s) => !sameSession(s.session, { sessionId: event.data.sessionId, environmentId: event.environmentId }))
  }),
  "project.removed": (state, event) => {
    const where = event.environmentId;
    return {
      ...state,
      projects: state.projects.filter((p) => !sameProject(event.data.projectId, where)(p)),
      sessions: state.sessions.filter((s) => !(s.session.projectId === event.data.projectId && s.session.environmentId === where))
    };
  },
  "environment.updated": (state, event) => {
    const next = event.data.environment;
    const same = (e) => e.environmentId === next.environmentId;
    const before = state.environments.find(same);
    return {
      ...next.status === "connected" ? state : withoutHarnessList(state, next.environmentId),
      environments: upsert2(state.environments, { ...next, here: next.here ?? (before?.status === next.status ? before.here : undefined) }, same)
    };
  },
  "environment.removed": (state, event) => {
    const id = event.data.environmentId;
    return {
      ...withoutEnvironment(state, id),
      environments: state.environments.filter((e) => e.environmentId !== id),
      issues: state.issues.filter((issue) => issue.environmentId !== id),
      replies: state.replies.filter((reply) => reply.environmentId !== id)
    };
  },
  "harness.updated": (state, event) => harnessChanged(state, event.environmentId, event.data.harness),
  "issue.updated": (state, event) => ({
    ...state,
    issues: upsertIssue(state.issues, { ...event.data.issue, environmentId: event.environmentId })
  }),
  "session.execution.completed": turnEnded,
  "session.execution.failed": turnEnded,
  "session.execution.interrupted": turnEnded,
  "session.execution.unresolved": turnEnded
};
var dispatch = (state, type, event, now) => apply[type]?.(state, event, now) ?? state;
var applyEvent = (state, event, now) => dispatch(state, event.type, event, now);

class ListOrder {
  held = new Map;
  count = 0;
  arrive(event) {
    const where = event.environmentId;
    if (!where)
      throw new Error("Missing event source environment ID");
    if (event.type === "server.connected") {
      this.count += 1;
      this.held.set(where, { id: this.count, events: [] });
      return { apply: [], read: { environmentId: where, id: this.count } };
    }
    if (event.type === "environment.removed" || event.type === "environment.updated") {
      if (event.type === "environment.removed")
        this.held.delete(event.data.environmentId);
      else if (event.data.environment.status !== "connected")
        this.held.delete(event.data.environment.environmentId);
      return { apply: [event], read: null };
    }
    const held = this.held.get(where);
    if (held === undefined)
      return { apply: [event], read: null };
    held.events.push(event);
    return { apply: [], read: null };
  }
  current(read) {
    return this.held.get(read.environmentId)?.id === read.id;
  }
  settle(read) {
    const held = this.held.get(read.environmentId);
    if (held?.id !== read.id)
      return null;
    this.held.delete(read.environmentId);
    return held.events;
  }
}
var listsRead = (state, read, lists, held, now) => held.reduce((next, event) => applyEvent(next, event, now), applyLists(state, read.environmentId, lists, now));
var firstDelivery = (before, after) => before.note !== "" && after.note === "";
var NOTHING_PUBLISHED = { view: "", harnesses: "", kinds: "", issues: "", replies: "" };
var kindsOf = (state) => Object.fromEntries([
  ...state.localKind === null ? [] : [["local", state.localKind]],
  ...state.environments.flatMap((e) => {
    const machine = hcMachine(e);
    return e.kind === undefined ? [] : [[e.environmentId, e.kind], ...machine === undefined ? [] : [[machine, e.kind]]];
  })
]);
var leading = (sessions) => {
  const holding = new Set(sessions.flatMap((s) => runningInHc(s) ? [sessionKey(s.session)] : []));
  return sessions.map((s) => s.parent === null || holding.has(sessionKey({ environmentId: s.session.environmentId, sessionId: s.parent })) ? s : { ...s, parent: null });
};
var watchState = (state) => ({
  ...state,
  sessions: leading(state.sessions)
});
var published = (state) => {
  const { harnesses, issues, replies, ...view } = state;
  return {
    view: JSON.stringify(watchState(view)),
    harnesses: JSON.stringify(harnesses),
    kinds: JSON.stringify(kindsOf(state)),
    issues: JSON.stringify(issues),
    replies: JSON.stringify(replies)
  };
};
var viewOf = (raw, note) => raw === "" ? emptyState(note) : JSON.parse(raw);
var harnessListsOf = (raw) => raw === "" ? [] : JSON.parse(raw);
var issuesOf = (raw) => raw === "" ? [] : JSON.parse(raw);
var repliesOf = (raw) => raw === "" ? [] : JSON.parse(raw);

// src/shared/vibest-feed.ts
var RETRY_MS = 3000;
var STATE = "vibest.environment.state";
var HARNESSES = "vibest.environment.harnesses";
var ISSUES = "vibest.environment.issues";
var REPLIES = "vibest.environment.replies";
var CONNECTING = "Connecting…";
var auth = (d) => ({
  [AUTHORIZATION_HEADER]: bearer(d.token),
  [PROTOCOL_HEADER]: String(PROTOCOL)
});
var sharedWatched = (host) => ({
  ...viewOf(host.read(STATE), CONNECTING),
  harnesses: harnessListsOf(host.read(HARNESSES)),
  issues: issuesOf(host.read(ISSUES)),
  replies: repliesOf(host.read(REPLIES)),
  note: CONNECTING
});

class VibestFeed {
  host;
  delivered;
  state;
  written = NOTHING_PUBLISHED;
  run = 0;
  order = null;
  constructor(host, delivered) {
    this.host = host;
    this.delivered = delivered;
    this.state = sharedWatched(host);
  }
  start(cx) {
    this.run += 1;
    this.state = sharedWatched(this.host);
    this.written = NOTHING_PUBLISHED;
    this.set(cx, this.state, this.run);
    this.follow(cx, this.run);
  }
  stop() {
    this.run += 1;
  }
  follow(cx, run) {
    if (run !== this.run)
      return;
    cx.spawn(async (task) => {
      await this.watch(task, run).catch(() => this.set(task, { ...this.state, note: NOT_CONNECTED }, run));
      task.timer.after(RETRY_MS, (again) => this.follow(again, run));
    });
  }
  set(cx, state, run) {
    if (run !== this.run)
      return;
    const next = published(state);
    const first = firstDelivery(this.state, state);
    if (next.view !== this.written.view)
      this.host.write(STATE, next.view);
    if (next.harnesses !== this.written.harnesses)
      this.host.write(HARNESSES, next.harnesses);
    if (next.kinds !== this.written.kinds)
      this.host.write(VIEW.machineKinds.key, next.kinds);
    if (next.issues !== this.written.issues)
      this.host.write(ISSUES, next.issues);
    if (next.replies !== this.written.replies)
      this.host.write(REPLIES, next.replies);
    this.state = state;
    this.written = next;
    if (first)
      this.delivered();
    cx.notify();
  }
  read(cx, run, order, read) {
    if (run !== this.run || order !== this.order || !order.current(read))
      return;
    cx.spawn(async (task) => {
      const id = read.environmentId;
      const local = id === this.state.localEnvironmentId;
      const peer = this.state.environments.find((e) => e.environmentId === id);
      const lists = await Promise.all([
        this.host.lists(id, local),
        !local && (!peer?.here || peer.status !== "connected") ? this.host.inventory() : undefined
      ]).then(([rows, inventory]) => ({ ...rows, peer: inventory?.data.find((e) => e.environmentId === id) }), () => null);
      if (run !== this.run || order !== this.order || !order.current(read))
        return;
      if (lists === null) {
        task.timer.after(RETRY_MS, (again) => this.read(again, run, order, read));
        return;
      }
      const held = order.settle(read);
      if (held !== null)
        this.set(task, listsRead(this.state, read, lists, held, Date.now()), run);
    });
  }
  async watch(cx, run) {
    const d = await this.host.server();
    if (!d)
      return this.set(cx, { ...this.state, note: NOT_CONNECTED }, run);
    const socket = await this.host.connect(d.port);
    const sse = new SseResponse;
    const headers = Object.entries(auth(d)).map(([k, v]) => `${k}: ${v}\r
`);
    await socket.write(`GET ${target("event.subscribe")} HTTP/1.0\r
accept: text/event-stream\r
${headers.join("")}\r
`);
    const order = new ListOrder;
    this.order = order;
    let initialized = false;
    try {
      for (;; ) {
        const bytes = await socket.read();
        if (run !== this.run)
          return;
        if (bytes === null) {
          const note = sse.status === 200 ? RECONNECTING : refusalNote(sse.refusalTag());
          return this.set(cx, { ...this.state, note }, run);
        }
        const frames = sse.push(bytes);
        if (!initialized && sse.status === 200) {
          const inventory = await this.host.inventory();
          if (run !== this.run)
            return;
          this.set(cx, withInventory(this.state, inventory), run);
          initialized = true;
        }
        const now = Date.now();
        let state = this.state;
        for (const frame of frames) {
          if (frame.error)
            return this.set(cx, { ...state, note: RECONNECTING }, run);
          for (const item of frame.result ?? []) {
            const { apply, read } = order.arrive(item);
            state = apply.reduce((next, event) => applyEvent(next, event, now), state);
            if (read !== null)
              this.read(cx, run, order, read);
          }
        }
        if (state !== this.state)
          this.set(cx, state, run);
      }
    } finally {
      if (this.order === order)
        this.order = null;
      socket.close();
    }
  }
}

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
var leaseStep = (lease, self, owning, now) => {
  if (lease !== null && lease.owner === self)
    return "keep";
  if (!leaseHeld(lease, now))
    return "take";
  return owning ? "yield" : "wait";
};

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
var everyPage = async (page, cursor) => {
  const current = await page(cursor);
  const rest = current?.cursor.next === undefined ? [] : await everyPage(page, current.cursor.next);
  return [...current?.data ?? [], ...rest];
};
var LIMIT = "500";
var lists = async (environmentId, local) => {
  const [projects, sessions, statuses, harnesses, ping] = await Promise.all([
    everyPage((cursor) => call("project.list", { query: { limit: LIMIT, cursor }, environmentId })),
    everyPage((cursor) => call("session.list", { query: { allProjects: "true", limit: LIMIT, cursor }, environmentId })),
    call("session.status", { environmentId }),
    call("harness.list", { environmentId }),
    local ? call("server.ping") : undefined
  ]);
  return {
    projects,
    sessions,
    statuses: Object.values(statuses ?? {}),
    harnesses: harnesses?.data ?? [],
    ...ping !== undefined && { localKind: ping?.kind ?? null }
  };
};
var LEASE = SIGNAL.watchLease;
var host = {
  server,
  connect: (port) => net.connect("127.0.0.1", port),
  read: (key) => String(shared5(key) ?? ""),
  write: setShared5,
  inventory: async () => {
    const inventory = await call("environment.list");
    if (!inventory?.environmentId)
      throw new Error("Missing serving environment ID");
    return inventory;
  },
  lists
};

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

class WatchOwner {
  id = `${Date.now()}-${Math.random()}`;
  feed = new VibestFeed(host, () => this.renew());
  seen = new SharedVibestState;
  owning = false;
  get state() {
    return watchState(this.owning ? this.feed.state : this.seen.state);
  }
  get pendingEnvironments() {
    return this.owning ? pendingEnvironments(this.feed.state, this.feed.state.harnesses) : pendingEnvironments(this.seen.state, this.seen.harnesses);
  }
  start(cx) {
    this.step(cx);
    cx.timer.every(LEASE_MS, (tick) => this.step(tick));
  }
  release() {
    if (!this.owning)
      return;
    this.owning = false;
    this.feed.stop();
    setShared5(LEASE, "");
  }
  renew() {
    if (this.owning)
      setShared5(LEASE, JSON.stringify({ owner: this.id, at: Date.now() }));
  }
  step(cx) {
    const now = Date.now();
    const step = leaseStep(parseLease(String(shared5(LEASE) ?? "")), this.id, this.owning, now);
    if (step === "yield") {
      this.owning = false;
      this.feed.stop();
    }
    if (step === "take" || step === "keep")
      setShared5(LEASE, JSON.stringify({ owner: this.id, at: now }));
    if (step === "take" && !this.owning) {
      this.owning = true;
      this.feed.start(cx);
    }
  }
}

// src/shared/session-ui.ts
var RECENT_KEEP = 8;
var FOCUS_TRIES = 30;
var FOCUS_MS = 100;
var PENDING_LAUNCH_KEY = SIGNAL.pendingLaunch;
var sessionTab = (s) => `${TAB_PREFIX}${s.session.sessionId}`;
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
var recentProjects = (groups) => viewState.recentProjects.get().filter((key) => groups.some((group) => group.key === key));
var START = SIGNAL.starting;
var MAIN = "main";
var startRequest = () => {
  const value = shared6(START);
  if (!value)
    return null;
  const request = JSON.parse(String(value));
  return request;
};
var syncStartRequest = (allSpaces = spaces2()) => {
  const start = startRequest();
  if (!start || start.originSpace === undefined)
    return start;
  const activeSpace = allSpaces.find((s) => s.active);
  if (activeSpace && activeSpace.id !== start.originSpace && !isProjectSpace(activeSpace.id)) {
    showTabs();
    return null;
  }
  return start;
};
var VIEW_CHILD = { project: "project-view", space: "space-view" };
var viewMode = () => {
  if (startRequest() !== null)
    return "project";
  const active = spaces2().find((s) => s.active);
  return active !== undefined && isProjectSpace(active.id) ? "project" : "space";
};
var followView = () => {
  const child = VIEW_CHILD[viewMode()];
  if (findNode(liveLayout(), WORKSPACE)?.active === child)
    return false;
  run2("layout.select", { stack: WORKSPACE, child });
  return true;
};
var followMain = (child) => {
  if (findNode(liveLayout(), MAIN)?.active !== child)
    run2("layout.select", { stack: MAIN, child });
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
var showTabs = () => {
  clearPanelFocus();
  showStart(null);
};
var paneOf = (terminal) => panes().find((p) => p.terminal === terminal);
var spaceOfTab = (tab) => spaces2().find((s) => s.tabs.some((t) => t.id === tab));
var placed = (pane, s) => local(spaceOfTab(pane.tab)?.id ?? "") === projectSpace(s.session.projectId) && local(pane.tab) === sessionTab(s);
var place = (terminal, s) => {
  hc(["label", terminal, `herdr.space=${projectSpace(s.session.projectId)}`, `herdr.tab=${sessionTab(s)}`]).catch(() => {
    return;
  });
};
var moveIntoProject = (terminal, s, cx, tries = FOCUS_TRIES) => {
  const pane = paneOf(terminal);
  if (pane === undefined)
    return place(terminal, s);
  if (placed(pane, s))
    return;
  if (tries === FOCUS_TRIES)
    run2("terminal.park", { terminal });
  if (tries > 0)
    cx.timer.after(FOCUS_MS, (next) => moveIntoProject(terminal, s, next, tries - 1));
};
var focusWhenShown = (terminal, s, cx, tries = FOCUS_TRIES) => {
  const pane = paneOf(terminal);
  if (pane && placed(pane, s)) {
    run2("pane.focus", { terminal });
    return;
  }
  if (tries > 0)
    cx.timer.after(FOCUS_MS, (next) => focusWhenShown(terminal, s, next, tries - 1));
};
var showMain = (terminal, group, s, cx) => {
  showStart(null);
  recordActivatedProjectTab(group.key, sessionTabEntryFrom(s));
  moveIntoProject(terminal, s, cx);
  focusWhenShown(terminal, s, cx);
};
var rememberPlace = (key) => {
  const places = viewState.recentPlaces.get();
  if (places[0] !== key)
    viewState.recentPlaces.set([key, ...places.filter((k) => k !== key)].slice(0, RECENT_KEEP));
};
var remember = (key) => {
  viewState.recentProjects.set([key, ...viewState.recentProjects.get().filter((k) => k !== key)].slice(0, RECENT_KEEP));
  rememberPlace(key);
};
var showStopped = (projectKey, s) => {
  setStart(null);
  remember(projectKey);
  recordActivatedProjectTab(projectKey, sessionTabEntryFrom(s));
  setStopped({ projectKey, environmentId: s.session.environmentId, sessionId: s.session.sessionId });
  followMain("feed");
};
var followStopped = (groups, cx) => {
  const ref = stoppedRef();
  if (ref === null)
    return null;
  const group = groups.find((g) => g.key === ref.projectKey);
  const s = group?.sessions.find((x) => sameSession(x.session, ref));
  const key = sessionTabKey(ref);
  const tabbed = projectTabList(readProjectTabs(), ref.projectKey).entries.some((e) => entryTabKey(e) === key);
  if (!group || !s || !tabbed) {
    setStopped(null);
    return null;
  }
  if (s.address !== null) {
    showMain(s.address, group, s, cx);
    return null;
  }
  return ref;
};
var openTop = (group, top, cx) => {
  remember(group.key);
  if (top.address)
    showMain(top.address, group, top, cx);
};
var startPlaces = (group) => group.members.map(({ project, ...place }) => ({
  ...place,
  projectId: project.project.projectId,
  directory: project.project.directory
}));
var newTop = (group, fresh) => {
  remember(group.key);
  showStart({
    key: group.key,
    label: group.label,
    fresh,
    places: startPlaces(group),
    environmentId: group.members[0].environmentId,
    launched: null,
    originSpace: spaces2().find((s) => s.active)?.id ?? null
  });
};
var openProjectNewMenu = (group, defaultEnvironmentId, at = "pointer") => {
  const places = startPlaces(group);
  const environmentId = places.find((p) => p.environmentId === defaultEnvironmentId)?.environmentId ?? places[0].environmentId;
  openOverlay({
    mod: "vibest-new-menu",
    kind: "popup",
    width: 260,
    height: 560,
    at,
    props: {
      projectKey: group.key,
      label: group.label,
      places,
      environmentId
    }
  });
};
var openSpaceNewMenu = (at = "pointer") => {
  openOverlay({
    mod: "vibest-new-menu",
    kind: "popup",
    width: 260,
    height: 560,
    at,
    props: {
      mode: "space"
    }
  });
};
var pendingLaunch = () => {
  const raw = shared6(PENDING_LAUNCH_KEY);
  if (!raw)
    return null;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed?.projectKey && parsed?.environmentId && parsed?.sessionId ? parsed : null;
  } catch {
    return null;
  }
};
var followPendingLaunch = (groups, cx) => {
  const pending = pendingLaunch();
  if (!pending)
    return;
  if (Date.now() > pending.until) {
    setShared6(PENDING_LAUNCH_KEY, null);
    return;
  }
  const group = groups.find((g) => g.key === pending.projectKey);
  const wanted = group?.tops.find((s) => sameSession(s.session, pending));
  if (group && wanted?.address) {
    setShared6(PENDING_LAUNCH_KEY, null);
    showMain(wanted.address, group, wanted, cx);
  }
};
var focusProjectTab = (projectKey, entry, groups, sessions, cx) => {
  clearPanelFocus();
  const live = sessions.find((s) => sameSession(s.session, entry));
  const group = groups.find((g) => g.key === projectKey) ?? groups.find((g) => g.sessions.some((s) => sameSession(s.session, entry)));
  if (!live)
    return false;
  if (live.address === null) {
    if (live.parent !== null || live.session.terminal !== null)
      return false;
    showStopped(group?.key ?? projectKey, live);
    return true;
  }
  if (live.parent === null && group && group.tops.includes(live)) {
    openTop(group, live, cx);
    return true;
  }
  return showSession(live, group ?? { key: projectKey });
};
var openProject = (group, cx) => {
  clearPanelFocus();
  const saved = lastActiveProjectTab(readProjectTabs(), group.key);
  const restored = saved ? group.sessions.find((s) => sameSession(s.session, saved) && s.address !== null) : undefined;
  if (restored) {
    if (restored.parent === null && group.tops.includes(restored)) {
      openTop(group, restored, cx);
      return;
    }
    showSession(restored, group);
    return;
  }
  const top = mainSession(group.tops);
  if (top)
    openTop(group, top, cx);
  else
    newTop(group, false);
};
var closeCurrentProjectTab = (projectKey, key, groups, sessions, cx) => {
  const { next, focus } = removeProjectTab(projectKey, key);
  if (focus !== null) {
    focusProjectTab(projectKey, focus, groups, sessions, cx);
    return;
  }
  const group = groups.find((g) => g.key === projectKey);
  if (group && projectTabList(next, projectKey).entries.length === 0)
    newTop(group, true);
};
var followWatched = (watched, groups, sessions) => {
  if (startRequest() !== null || stoppedRef() !== null || viewMode() !== "project")
    return null;
  const allPanes = panes();
  const terminals = new Set(allPanes.flatMap((p) => p.terminal ? [p.terminal] : []));
  const step = watchRoot(watched, sessions, terminals, focusedVibestSession(groups, sessions, allPanes));
  if (step.exited)
    showStopped(step.exited.projectKey, step.exited.session);
  return step.watched;
};
var activeProjectKey = (groups, sessions) => {
  const start = startRequest();
  if (start)
    return start.key;
  const stopped = stoppedRef();
  if (stopped)
    return stopped.projectKey;
  if (viewMode() === "space")
    return null;
  const tabs = readProjectTabs();
  const target = focusedVibestSession(groups, sessions, panes());
  if (target !== null)
    return target.group.key;
  const tab = activeFocus()?.tab;
  return findProjectForSession(tabs, tabSessionRef(tab ?? "", groups));
};
var switchRecentTab = (groups, sessions, cx) => {
  const projectKey = activeProjectKey(groups, sessions);
  if (projectKey !== null) {
    const prev = previousProjectTab(readProjectTabs(), projectKey);
    if (prev !== null) {
      focusProjectTab(projectKey, prev, groups, sessions, cx);
      return;
    }
  }
  const key = recentProjects(groups)[viewMode() === "space" ? 0 : 1];
  const g = groups.find((group) => group.key === key);
  if (g)
    openProject(g, cx);
};
var selectTabIndex = (index, groups, sessions, cx) => {
  const projectKey = activeProjectKey(groups, sessions);
  if (projectKey !== null) {
    const entry = projectTabAtIndex(readProjectTabs(), projectKey, index);
    if (entry !== null)
      focusProjectTab(projectKey, entry, groups, sessions, cx);
    return;
  }
  const space = spaces2().find((s) => s.active && !isProjectSpace(s.id));
  const tab = space?.tabs[index - 1];
  if (tab) {
    showTabs();
    run2("tab.select", { id: tab.id });
  }
};
var closeActiveTab = (groups, sessions, cx) => {
  if (viewMode() === "space") {
    run2("tab.close");
    return;
  }
  if (recentlyClosedPanel())
    return;
  if (isPanelFocused() && closeActivePanelTab()) {
    markPanelClosedNow();
    return;
  }
  if (startRequest() !== null) {
    showTabs();
    return;
  }
  const stopped = stoppedRef();
  if (stopped !== null) {
    closeCurrentProjectTab(stopped.projectKey, sessionTabKey(stopped), groups, sessions, cx);
    return;
  }
  const tabs = readProjectTabs();
  const target = focusedVibestSession(groups, sessions, panes());
  if (target !== null) {
    const entry = sessionTabEntryFrom(target.session);
    if (entry.topLevel)
      return;
    const key = entryTabKey(entry);
    const list = projectTabList(tabs, target.group.key);
    if (list.entries.some((item) => entryTabKey(item) === key)) {
      closeCurrentProjectTab(target.group.key, key, groups, sessions, cx);
    }
    return;
  }
  const projectKey = activeProjectKey(groups, sessions);
  if (projectKey !== null) {
    const list = projectTabList(tabs, projectKey);
    if (list.activeKey !== null)
      closeCurrentProjectTab(projectKey, list.activeKey, groups, sessions, cx);
  }
};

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
var openTopbarTabContextMenu = (tab, spaceTabCount = 0) => {
  openContextMenu(topbarTabContextItems({ tab, spaceTabCount }));
};
var copyToClipboard = async (text) => {
  if (window2()?.platform === "macos") {
    await exec("sh", ["-c", 'printf %s "$1" | pbcopy', "copy", text]);
    return;
  }
  await exec("sh", [
    "-c",
    'if command -v wl-copy >/dev/null 2>&1; then printf %s "$1" | wl-copy; elif command -v xclip >/dev/null 2>&1; then printf %s "$1" | xclip -selection clipboard; fi',
    "copy",
    text
  ]);
};
var processContextAction = (groups, sessions, cx) => {
  const raw = shared7(CONTEXT_ACTION_KEY);
  if (!raw)
    return;
  setShared7(CONTEXT_ACTION_KEY, null);
  let action = null;
  try {
    action = JSON.parse(String(raw));
  } catch {
    return;
  }
  if (!action)
    return;
  switch (action.kind) {
    case "open-new-menu": {
      const group = groups.find((g) => g.key === action.projectKey);
      if (group)
        openProjectNewMenu(group, action.defaultEnvironmentId, "pointer");
      return;
    }
    case "copy-text": {
      const text = action.text;
      cx.spawn(async () => {
        await copyToClipboard(text).catch(() => {
          return;
        });
      });
      return;
    }
    case "open-finder": {
      const path = action.path;
      const args = action.reveal ? ["-R", path] : [path];
      cx.spawn(async () => {
        await exec("open", args).catch(() => {
          return;
        });
      });
      return;
    }
    case "close-project-tab":
      closeCurrentProjectTab(action.projectKey, action.tabKey, groups, sessions, cx);
      return;
    case "close-other-project-tabs": {
      const list = projectTabList(readProjectTabs(), action.projectKey);
      const closable = list.entries.filter((entry) => isClosableEntry(entry) && entryTabKey(entry) !== action.keepKey);
      for (const entry of closable) {
        closeCurrentProjectTab(action.projectKey, entryTabKey(entry), groups, sessions, cx);
      }
      return;
    }
    default:
      return;
  }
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

// src/mods/vibest-topbar/topbar-state.ts
var activeTopbarTab = (tabs) => {
  const index = tabs.findIndex((tab) => tab.kind === "start" || tab.active);
  return index >= 0 ? { index, key: tabs[index]?.key ?? null } : { index: -1, key: null };
};
var topbarState = (input) => {
  const root = input.layout ?? undefined;
  const panel = findNode(root, RIGHT_PANEL);
  const shownPanel = panel && !panel.hidden ? findNode(panel, RIGHT_STACK)?.active ?? null : null;
  const sidebarHidden = Boolean(findNode(root, "sidebar")?.hidden);
  if (input.activeProjectKey !== null) {
    const projectKey = input.activeProjectKey;
    const list = projectTabList(input.projectTabs, projectKey);
    const liveByKey = new Map(input.sessions.map((s) => [sessionTabKey(s.session), s]));
    const tabs = [];
    for (const entry of list.entries) {
      const key = entryTabKey(entry);
      const active = input.start === null && list.activeKey === key;
      const live = liveByKey.get(key);
      if (live ? live.parent !== null : !entry.topLevel)
        continue;
      tabs.push({
        kind: "session",
        key,
        projectKey,
        environmentId: entry.environmentId,
        label: environmentPlace(input.state, entry.environmentId).label,
        sessionId: entry.sessionId,
        title: live?.session.title || entry.title || entry.sessionId,
        status: live?.status ?? "idle",
        active,
        closable: isClosableEntry(entry),
        entry
      });
    }
    if (input.start !== null) {
      tabs.push({
        kind: "start",
        key: "start",
        projectKey: input.start.key,
        title: "New session"
      });
    }
    return {
      activeProjectKey: projectKey,
      tabs,
      canAdd: input.hasActiveGroup,
      shownPanel,
      sidebarHidden
    };
  }
  return { activeProjectKey: null, tabs: [], canAdd: false, shownPanel, sidebarHidden };
};

// src/mods/vibest-topbar/view.ts
import { h_flex } from "gpui-base";
import { div as div3, svg as svg2 } from "gpui-kit";
import { run as run4 } from "herdr";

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

// src/shared/machine-icons.ts
var LOCAL = "local";
var machineKinds = () => viewState.machineKinds.get();
var ICONS = {
  server: "server",
  desktop: "monitor",
  linux: "mods/vibest-sidebar/machine-linux.svg",
  cloud: "mods/vibest-sidebar/machine-cloud.svg",
  laptop: "mods/vibest-sidebar/machine-laptop.svg",
  "mac-mini": "mods/vibest-sidebar/machine-mac-mini.svg",
  "mac-studio": "mods/vibest-sidebar/machine-mac-studio.svg"
};
var chosenKinds = () => viewState.machineIcons.get();
var kindIcon = (kind) => icon(ICONS[kind]);
var detectedKind = (machine) => {
  const name = machine ?? LOCAL;
  return machineKinds()[name] ?? (name === LOCAL ? "desktop" : "server");
};
var machineIcon = (machine) => kindIcon(chosenKinds()[machine ?? LOCAL] ?? detectedKind(machine));

// src/mods/vibest-topbar/view.ts
var TAB_HEIGHT = 28;
var TAB_WIDTH = 152;
var TOPBAR_BUTTON = 28;
var REMOTE_ICON = 12;
var DOT = 8;
var CLOSE_SIZE = 16;
var DRAG_MIN_W = 24;
var panelButton = (t, on) => iconButton(t, "panel-right", "panel-right", () => run4(on ? "layout.hide" : "layout.show", { id: RIGHT_PANEL }), {
  size: TOPBAR_BUTTON,
  on
});
var statusDot = (t, status) => {
  const tone = status !== null && isAgentStatus(status) && SHOWS_MARK[status] ? STATUS_TONE[status] : null;
  if (tone === null)
    return null;
  return div3().size(DOT).flex_none().rounded_full().bg(t[tone]);
};
var closeButton = (t, id, onClose) => div3().id(id).size(CLOSE_SIZE).flex_none().flex().items_center().justify_center().rounded(RADIUS_SMALL).text_color(t.dim).hover((s) => s.bg(t.border).text_color(t.foreground)).cursor_pointer().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => {
  cx.stop_propagation();
  onClose(cx);
}).child(svg2(icon("x")).size(SMALL_ICON));
var trailingSlot = (t, tab, index, active, hovered, closable, dot, ui) => {
  if (closable && hovered)
    return closeButton(t, `ws-tab-x-${index}`, (cx) => ui.close(tab, cx));
  if (dot !== null)
    return h_flex().size(CLOSE_SIZE).flex_none().items_center().justify_center().child(dot);
  if (closable && active)
    return closeButton(t, `ws-tab-x-${index}`, (cx) => ui.close(tab, cx));
  return div3().size(CLOSE_SIZE).flex_none();
};
var tabTooltip = (tab) => {
  if (tab.kind === "session" && tab.label !== null) {
    return `${tab.title} (${tab.label})`;
  }
  return tab.title;
};
var addButton = (t, onAdd) => h_flex().id("topbar-new-tab").size(TAB_HEIGHT).flex_none().items_center().justify_center().rounded(RADIUS).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => {
  cx.stop_propagation();
  onAdd(cx);
}).child(svg2(icon("plus")).size(16));
var tabElement = (t, tab, index, ui) => {
  const active = tab.kind === "start" || tab.active;
  const hovered = ui.hovered === tab.key;
  const closable = tab.kind === "session" ? tab.closable : true;
  const dot = tab.kind === "start" ? null : statusDot(t, tab.status);
  const remoteMachine = tab.kind === "session" && tab.label !== null ? tab.environmentId : null;
  return h_flex().id(`ws-tab-${index}`).w(TAB_WIDTH).flex_none().h(TAB_HEIGHT).pl(8).pr(4).gap(6).items_center().map((el) => cardTab(t, el, active)).cursor_pointer().tooltip(tabTooltip(tab)).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_mouse_down("right", (_e, cx) => {
    cx.stop_propagation();
    ui.menu(tab, cx);
  }).on_click((_e, cx) => ui.select(tab, cx)).on_hover(ui.hover(tab.key)).when(remoteMachine !== null, (el) => el.child(svg2(machineIcon(remoteMachine)).size(REMOTE_ICON).flex_none().text_color(active ? t.muted : t.dim))).child(div3().flex_1().min_w(0).truncate().child(tab.title)).child(trailingSlot(t, tab, index, active, hovered, closable, dot, ui));
};
var topbarView = (t, state, win, ui) => h_flex().size_full().min_w(0).pl(win.inset > 0 ? win.inset : EDGE).pr(EDGE).pt(win.pad).gap(4).items_center().bg(t.background).text_size(TEXT()).when(state.sidebarHidden, (el) => el.child(iconButton(t, "toggle-sidebar", "mods/vibest-topbar/panel-left-open.svg", () => run4("layout.toggle", { id: "sidebar" }), { size: TOPBAR_BUTTON }))).when(state.tabs.length > 0, (el) => el.child(h_flex().id("project-tabs").flex_initial().min_w(0).h(TAB_HEIGHT).gap(4).items_center().overflow_x_scroll().track_scroll(ui.scroll).on_size_change((_size, cx) => ui.reveal(cx)).children(state.tabs.map((tab, i) => tabElement(t, tab, i, ui))))).when(state.canAdd, (el) => el.child(addButton(t, (cx) => ui.add(cx)))).child(div3().flex_1().min_w(DRAG_MIN_W).h_full()).child(h_flex().flex_none().gap(4).items_center().when(state.shownPanel === null, (el) => el.child(panelButton(t, false))).when(win.buttons, (el) => el.child(iconButton(t, "minimize", "minus", () => run4("window.minimize"), { size: TOPBAR_BUTTON })).child(iconButton(t, "maximize", "square", () => run4("window.maximize"), { size: TOPBAR_BUTTON })).child(iconButton(t, "close-window", "x", () => run4("window.close"), { size: TOPBAR_BUTTON }))));

// src/mods/vibest-topbar/index.ts
var activeProject = (startKey, synced, groups) => {
  const focusedTab = activeFocus()?.tab;
  const tabFallbackProject = findProjectForSession(synced.tabs, tabSessionRef(focusedTab ?? "", groups));
  const key = startKey ?? synced.focused?.group.key ?? tabFallbackProject;
  return { key, group: key ? groups.find((g) => g.key === key) ?? null : null };
};

class Topbar extends View {
  hovered = null;
  scroll;
  selectedKey = null;
  selectedIndex = -1;
  feed;
  watched = null;
  cx;
  init(_props, cx) {
    this.hovered = null;
    this.scroll = ScrollHandle.new();
    this.selectedKey = null;
    this.selectedIndex = -1;
    this.feed = new WatchOwner;
    this.watched = null;
    this.cx = cx;
    if (checking())
      return;
    this.feed.start(cx);
    cx.spawn(async (task) => {
      for (;; )
        this.command(await nextCommand(), task);
    });
  }
  command(name, cx) {
    const state = this.feed.state;
    const groups = projectGroups(state);
    if (name === "new" || name === "new-menu")
      return this.openNewMenu(true);
    if (name === "recent")
      return switchRecentTab(groups, state.sessions, cx);
    if (name === "close-tab")
      return closeActiveTab(groups, state.sessions, cx);
    if (name.startsWith("tab:")) {
      const index = Number(name.slice("tab:".length));
      if (Number.isInteger(index))
        selectTabIndex(index, groups, state.sessions, cx);
    }
  }
  openNewMenu(fromKeyboard) {
    const tree = liveLayout();
    const sidebarHidden = Boolean(findNode(tree ?? undefined, "sidebar")?.hidden);
    const at = fromKeyboard ? { x: sidebarHidden ? 16 : 264, y: 44 } : "pointer";
    if (viewMode() === "space")
      return openSpaceNewMenu(at);
    const allSpaces = spaces4();
    const start = syncStartRequest(allSpaces);
    const live = this.feed.state;
    const groups = projectGroups(live);
    const allPanes = panes2();
    const stopped = stoppedRef();
    const synced = syncProjectTabs({
      groups,
      sessions: live.sessions,
      pendingEnvironments: this.feed.pendingEnvironments,
      panes: allPanes,
      startActive: start !== null || stopped !== null
    });
    const activeGroup = activeProject(start?.key ?? stopped?.projectKey ?? null, synced, groups).group;
    if (activeGroup !== null) {
      const defaultEnvironmentId = start?.environmentId ?? stopped?.environmentId ?? lastActiveProjectTab(synced.tabs, activeGroup.key)?.environmentId;
      openProjectNewMenu(activeGroup, defaultEnvironmentId, at);
    }
  }
  hover(key) {
    return (on, cx) => {
      if (on)
        this.hovered = key;
      else if (this.hovered === key)
        this.hovered = null;
      cx.notify();
    };
  }
  close() {
    this.feed.release();
  }
  render() {
    const tree = liveLayout();
    const allSpaces = spaces4();
    const start = checking() ? null : syncStartRequest(allSpaces);
    const allPanes = panes2();
    const live = this.feed.state;
    const groups = projectGroups(live);
    if (!checking())
      this.watched = followWatched(this.watched, groups, live.sessions);
    const stopped = checking() ? null : followStopped(groups, this.cx);
    const synced = checking() ? { tabs: readProjectTabs(), focused: null } : syncProjectTabs({
      groups,
      sessions: live.sessions,
      pendingEnvironments: this.feed.pendingEnvironments,
      panes: allPanes,
      startActive: start !== null || stopped !== null
    });
    if (!checking()) {
      if (!followView())
        followMain(start !== null ? "start" : stopped !== null ? "feed" : "terminals");
      processContextAction(groups, live.sessions, this.cx);
      followPendingLaunch(groups, this.cx);
    }
    const { key: activeProjectKey, group: activeGroup } = activeProject(start?.key ?? stopped?.projectKey ?? null, synced, groups);
    const state = topbarState({
      layout: tree,
      state: live,
      projectTabs: synced.tabs,
      activeProjectKey,
      hasActiveGroup: activeGroup !== null,
      sessions: live.sessions,
      start: start ? { key: start.key } : null
    });
    const active = activeTopbarTab(state.tabs);
    if (active.key !== this.selectedKey || active.index !== this.selectedIndex) {
      this.selectedKey = active.key;
      this.selectedIndex = active.index;
      if (active.index >= 0)
        this.scroll.scroll_to_item(active.index);
    }
    const ui = {
      hovered: this.hovered,
      scroll: this.scroll,
      reveal: (cx) => {
        if (this.selectedIndex >= 0) {
          this.scroll.scroll_to_item(this.selectedIndex);
          cx.notify();
        }
      },
      hover: (key) => this.hover(key),
      select: (tab, cx) => {
        if (tab.kind !== "start")
          focusProjectTab(tab.projectKey, tab.entry, groups, live.sessions, cx);
      },
      close: (tab, cx) => {
        if (tab.kind === "start") {
          showTabs();
          return;
        }
        closeCurrentProjectTab(tab.projectKey, tab.key, groups, live.sessions, cx);
      },
      menu: (tab) => openTopbarTabContextMenu(tab),
      add: () => this.openNewMenu(false)
    };
    return topbarView(themeColors(), state, {
      inset: lightsShown() && state.sidebarHidden ? LIGHTS_INSET - CARD_BORDER : 0,
      buttons: Boolean(window3()?.buttons),
      pad: BAR_TOP - EDGE - CARD_BORDER
    }, ui);
  }
}
export {
  Topbar as default
};
