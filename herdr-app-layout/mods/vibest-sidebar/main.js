// src/mods/vibest-sidebar/index.ts
import { ScrollHandle } from "gpui-base";
import { div as div6, View } from "gpui-kit";
import { checking as checking2, nextCommand } from "herdr";

// src/shared/switcher-signal.ts
import { openOverlay, setShared, shared } from "herdr";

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
var switchChoice = (key, projectKeys, spaceIds) => {
  if (projectKeys.includes(key))
    return "project";
  if (spaceIds.includes(key))
    return "space";
  return null;
};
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

// src/shared/switcher-signal.ts
var SWITCHER_HEIGHT = 240;
var switcherSteps = () => Number(shared(SIGNAL.switcherSteps) ?? 0) || 0;
var switchProjects = (by) => {
  if (shared(SIGNAL.switcherOpen)) {
    setShared(SIGNAL.switcherSteps, String(switcherSteps() + by));
    return;
  }
  setShared(SIGNAL.switcherOpen, "1");
  openOverlay({
    mod: "vibest-switcher",
    kind: "window",
    frame: "none",
    width: 1,
    height: SWITCHER_HEIGHT,
    props: { back: by < 0 }
  });
};
var switcherClosed = (projectKey) => {
  setShared(SIGNAL.switcherOpen, null);
  if (projectKey !== null)
    setShared(SIGNAL.projectSwitch, projectKey);
};
var takeProjectSwitch = () => {
  const key = shared(SIGNAL.projectSwitch);
  if (!key)
    return null;
  setShared(SIGNAL.projectSwitch, null);
  return String(key);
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

// src/mods/vibest-sidebar/projects-view.ts
import { h_flex as h_flex2, v_flex } from "gpui-base";
import { div as div4, image, svg as svg3 } from "gpui-kit";
import { home as home2 } from "herdr";

// src/shared/card.ts
import { h_flex } from "gpui-base";
import { div as div2, svg as svg2 } from "gpui-kit";

// src/shared/icon-button.ts
import { div, svg } from "gpui-kit";

// src/shared/tokens.ts
var RADIUS = 8;
var RADIUS_SMALL = 4;
var CLEAR = "#00000000";
var CONTROL_INSET_X = 8;
var ROW_HEIGHT = 24;

// src/shared/icon-button.ts
var BUTTON = 24;
var ICON = 16;
var icon = (name) => name.endsWith(".svg") ? name : `mods/workspace-chrome/${name}.svg`;
var iconButton = (t, id, name, action, { size = BUTTON, on = false } = {}) => div().id(id).size(size).flex_none().flex().items_center().justify_center().rounded(RADIUS).when(on, (el) => el.bg(t.selected)).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => {
  cx.stop_propagation();
  action(cx);
}).child(svg(icon(name)).size(ICON));

// src/shared/text-size.ts
import { settings } from "herdr";
var TEXT = () => 14;
var SMALL = () => 12;

// src/shared/card.ts
var actionPill = (t, id, label, primary, disabled, onClick) => h_flex().id(id).h(ROW_HEIGHT).px(CONTROL_INSET_X).items_center().justify_center().rounded(RADIUS).flex_none().border(1).border_color(primary ? t.accent : t.border).bg(primary ? t.accent : t.background).text_size(SMALL()).text_color(disabled ? t.dim : primary ? t.accent_foreground : t.foreground).when(!disabled, (el) => el.cursor_pointer().when(!primary, (s) => s.hover((h) => h.bg(t.selected))).on_click((_e, cx) => {
  cx.stop_propagation();
  onClick(cx);
})).child(label);

// src/shared/context-menu.ts
import { exec, openOverlay as openOverlay3, run as run3, setShared as setShared8, shared as shared8, spaces as spaces3, window as window2 } from "herdr";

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
var projectContextItems = (input) => {
  const { group, closableCount, isMac } = input;
  const primary = group.members[0] ?? null;
  const localDir = group.members.find((m) => m.machine === null)?.project.project.directory || null;
  const top = [
    {
      kind: "action",
      id: "project-new-session",
      label: "New session…",
      icon: "plus",
      action: { kind: "open-new-menu", projectKey: group.key, defaultEnvironmentId: primary?.environmentId ?? null }
    }
  ];
  if (primary?.project.project.directory && primary.machine !== undefined) {
    top.push({
      kind: "action",
      id: "project-open-space",
      label: "Open a space here",
      icon: "terminal",
      action: { kind: "open-space", directory: primary.project.project.directory, machine: primary.machine ?? "" }
    });
  }
  const bottom = [];
  if (primary?.project.project.directory) {
    bottom.push({
      kind: "action",
      id: "project-copy-path",
      label: "Copy path",
      icon: "files",
      action: { kind: "copy-text", text: primary.project.project.directory }
    });
  }
  if (isMac && localDir !== null) {
    bottom.push({
      kind: "action",
      id: "project-open-finder",
      label: "Open in Finder",
      icon: "folder",
      action: { kind: "open-finder", path: localDir }
    });
  }
  if (closableCount > 0) {
    bottom.push({
      kind: "action",
      id: "project-close-extra",
      label: "Close extra tabs",
      icon: "x",
      action: { kind: "close-other-project-tabs", projectKey: group.key, keepKey: null }
    });
  }
  const archiveItem = {
    kind: "action",
    id: "project-archive",
    label: "Archive project",
    icon: "archive",
    action: { kind: "archive-project", projectKey: group.key }
  };
  return bottom.length > 0 ? [...top, { kind: "separator" }, ...bottom, { kind: "separator" }, archiveItem] : [...top, { kind: "separator" }, archiveItem];
};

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
import { run, setShared as setShared3, shared as shared3 } from "herdr";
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

// src/shared/session-ui.ts
import { div as div3 } from "gpui-kit";
import { hc, notify, openOverlay as openOverlay2, panes, run as run2, setShared as setShared7, shared as shared7, spaces as spaces2 } from "herdr";

// src/shared/panel-focus.ts
import { setShared as setShared5, shared as shared5 } from "herdr";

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
var readFocusMap = () => parsePanelFocus(String(shared5(FOCUS_KEY) ?? ""));
var isPanelFocused = () => anyPanelFocused(readFocusMap());
var clearPanelFocus = () => {
  if (!isPanelFocused())
    return;
  setShared5(FOCUS_KEY, "");
};
var markPanelClosedNow = () => {
  setShared5(CLOSED_AT_KEY, String(Date.now()));
};
var recentlyClosedPanel = (windowMs = 150) => {
  const raw = Number(shared5(CLOSED_AT_KEY) ?? 0);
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
var otherEnvironments = (g) => g.members.filter((m) => m.label !== null);

// src/shared/project-space.ts
var TAB_PREFIX = "vibest-";
var LEGACY_SPACE = "vibest-projects";
var local = (id) => id.slice(id.indexOf("/") + 1);
var projectSpace = (projectId) => `${TAB_PREFIX}${projectId}`;
var isProjectSpace = (id) => local(id).startsWith(TAB_PREFIX);
var isProjectTab = (tab) => local(tab ?? "").startsWith(TAB_PREFIX);
var opensByPeek = (pane, spaceId, s) => pane === undefined || s.parent !== null && local(spaceId ?? "") === projectSpace(s.projectId) && local(pane.tab) === `${TAB_PREFIX}${s.sessionId}`;
var spaceUpkeep = (spaces, panes, sessions) => {
  const spaceOf = new Map(spaces.flatMap((space) => space.tabs.map((tab) => [tab.id, space])));
  const tabOf = new Map(spaces.flatMap((space) => space.tabs.map((tab) => [tab.id, tab])));
  const steps = [];
  const renamed = new Set;
  for (const s of sessions) {
    const pane = panes.find((p) => p.terminal === s.terminal);
    const space = pane === undefined ? undefined : spaceOf.get(pane.tab);
    const tab = pane === undefined ? undefined : tabOf.get(pane.tab);
    if (space === undefined || tab === undefined)
      continue;
    if (local(space.id) === LEGACY_SPACE) {
      steps.push({ kind: "move", terminal: s.terminal });
      continue;
    }
    if (local(space.id) !== projectSpace(s.projectId))
      continue;
    if (s.projectLabel !== "" && space.name !== s.projectLabel && !renamed.has(space.id)) {
      renamed.add(space.id);
      steps.push({ kind: "rename-space", id: space.id, name: s.projectLabel });
    }
    if (s.title !== "" && tab.name !== s.title)
      steps.push({ kind: "rename-tab", id: tab.id, name: s.title });
  }
  for (const space of spaces) {
    const tabs = new Set(space.tabs.map((tab) => tab.id));
    if (local(space.id) === LEGACY_SPACE && !panes.some((p) => tabs.has(p.tab)))
      steps.push({ kind: "close-space", id: space.id });
  }
  return steps;
};
var tabSessionRef = (tab, groups) => {
  if (!isProjectTab(tab))
    return null;
  const name = local(tab);
  const machine = name === tab ? null : tab.slice(0, tab.length - name.length - 1);
  const owners = new Set(groups.flatMap((g) => g.members.filter((m) => m.machine === machine).map((m) => m.environmentId)));
  return owners.size === 1 ? { environmentId: [...owners][0], sessionId: name.slice(TAB_PREFIX.length) } : null;
};

// src/shared/vibest-source.ts
import { appHome, home, readTextFile, setShared as setShared6, shared as shared6 } from "herdr";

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
var archiveProject = async (projectId, environmentId, force = false) => {
  await call("project.archive", { params: { projectId }, payload: force ? { force: true } : {}, environmentId });
};
var addProject = async (directory) => (await call("project.add", { payload: { directory } }))?.projectId ?? null;
var addEnvironment = async (name, target) => {
  await call("environment.add", { payload: { name, target: { type: "ssh", destination: target } } });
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
    const raw = String(shared6(STATE) ?? "");
    if (raw !== this.raw) {
      this.raw = raw;
      this.value = viewOf(raw, CONNECTING);
    }
    return this.value;
  }
  get harnesses() {
    const raw = String(shared6(HARNESSES) ?? "");
    if (raw !== this.listsRaw) {
      this.listsRaw = raw;
      this.lists = harnessListsOf(raw);
    }
    return this.lists;
  }
  get issues() {
    const raw = String(shared6(ISSUES) ?? "");
    if (raw !== this.issuesRaw) {
      this.issuesRaw = raw;
      this.issueList = issuesOf(raw);
    }
    return this.issueList;
  }
  get replies() {
    const raw = String(shared6(REPLIES) ?? "");
    if (raw !== this.repliesRaw) {
      this.repliesRaw = raw;
      this.replyList = repliesOf(raw);
    }
    return this.replyList;
  }
  get lease() {
    return parseLease(String(shared6(LEASE) ?? ""));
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
var statusText = (t, status) => {
  const label = LABEL[status];
  return label === null ? null : div3().flex_none().text_size(SMALL()).text_color(t[STATUS_TONE[status]]).child(label);
};
var RECENT_KEEP = 8;
var FOCUS_TRIES = 30;
var FOCUS_MS = 100;
var PENDING_LAUNCH_KEY = SIGNAL.pendingLaunch;
var sessionTab = (s) => `${TAB_PREFIX}${s.session.sessionId}`;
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
var recentProjects = (groups) => viewState.recentProjects.get().filter((key) => groups.some((group) => group.key === key));
var START = SIGNAL.starting;
var MAIN = "main";
var startRequest = () => {
  const value = shared7(START);
  if (!value)
    return null;
  const request = JSON.parse(String(value));
  return request;
};
var viewMode = () => {
  if (startRequest() !== null)
    return "project";
  const active = spaces2().find((s) => s.active);
  return active !== undefined && isProjectSpace(active.id) ? "project" : "space";
};
var followMain = (child) => {
  if (findNode(liveLayout(), MAIN)?.active !== child)
    run2("layout.select", { stack: MAIN, child });
};
var setStart = (request) => setShared7(START, request ? JSON.stringify(request) : null);
var STOPPED = SIGNAL.stoppedShown;
var stoppedRef = () => {
  const value = shared7(STOPPED);
  if (!value)
    return null;
  const ref = JSON.parse(String(value));
  return ref;
};
var setStopped = (ref) => {
  if (ref !== null || shared7(STOPPED))
    setShared7(STOPPED, ref ? JSON.stringify(ref) : null);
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
var selectSpace = (id) => {
  showTabs();
  run2("space.select", { id });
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
var shownSpace = () => spaces2().find((s) => s.active && !isProjectSpace(s.id))?.id ?? null;
var followSpace = () => {
  const space = viewMode() === "space" ? shownSpace() : null;
  if (space !== null)
    rememberPlace(space);
};
var showStopped = (projectKey, s) => {
  setStart(null);
  remember(projectKey);
  recordActivatedProjectTab(projectKey, sessionTabEntryFrom(s));
  setStopped({ projectKey, environmentId: s.session.environmentId, sessionId: s.session.sessionId });
  followMain("feed");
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
  openOverlay2({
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
var pendingLaunch = () => {
  const raw = shared7(PENDING_LAUNCH_KEY);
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
    setShared7(PENDING_LAUNCH_KEY, null);
    return;
  }
  const group = groups.find((g) => g.key === pending.projectKey);
  const wanted = group?.tops.find((s) => sameSession(s.session, pending));
  if (group && wanted?.address) {
    setShared7(PENDING_LAUNCH_KEY, null);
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
var awaited = (group, start) => {
  if (start?.key !== group.key)
    return null;
  if (start.launched !== null)
    return group.tops.find((s) => sameSession(s.session, start.launched)) ?? null;
  return start.fresh ? null : mainSession(group.tops);
};
var keepSpaces = (groups, moving, cx) => {
  const placedSessions = groups.flatMap((g) => g.sessions.flatMap((s) => s.address === null ? [] : [
    {
      terminal: s.address,
      projectId: s.session.projectId,
      title: s.session.title,
      projectLabel: g.label,
      session: s
    }
  ]));
  for (const step of spaceUpkeep(spaces2(), panes(), placedSessions)) {
    if (step.kind === "rename-space")
      run2("space.rename", { id: step.id, name: step.name });
    else if (step.kind === "rename-tab")
      run2("tab.rename", { id: step.id, name: step.name });
    else if (step.kind === "close-space")
      run2("space.close", { id: step.id });
    else if (!moving.has(step.terminal)) {
      const s = placedSessions.find((p) => p.terminal === step.terminal)?.session;
      if (s === undefined)
        continue;
      const shown = activeFocus()?.terminal === step.terminal;
      moving.add(step.terminal);
      moveIntoProject(step.terminal, s, cx);
      if (shown)
        focusWhenShown(step.terminal, s, cx);
      cx.timer.after(FOCUS_MS * FOCUS_TRIES, () => moving.delete(step.terminal));
    }
  }
};
var followProjects = (groups, moving, cx) => {
  followPendingLaunch(groups, cx);
  keepSpaces(groups, moving, cx);
  const start = startRequest();
  for (const group of groups) {
    const wanted = awaited(group, start);
    if (wanted?.address)
      showMain(wanted.address, group, wanted, cx);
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
  openOverlay3({
    mod: "vibest-context-menu",
    kind: "popup",
    width: MENU_WIDTH,
    height: contextMenuHeight(items),
    at: at ?? "pointer",
    props: { items }
  });
};
var openProjectContextMenu = (group) => {
  const list = projectTabList(readProjectTabs(), group.key);
  const closableCount = list.entries.filter(isClosableEntry).length;
  const isMac = window2()?.platform === "macos";
  openContextMenu(projectContextItems({ group, closableCount, isMac }));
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
  const raw = shared8(CONTEXT_ACTION_KEY);
  if (!raw)
    return;
  setShared8(CONTEXT_ACTION_KEY, null);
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
var KIND_LABELS = {
  server: "Server",
  cloud: "Cloud VM",
  linux: "Linux/WSL",
  desktop: "Desktop",
  laptop: "Laptop",
  "mac-mini": "Mini PC",
  "mac-studio": "Workstation"
};
var chosenKinds = () => viewState.machineIcons.get();
var chooseKind = (machine, kind) => {
  const name = machine ?? LOCAL;
  const rest = Object.entries(chosenKinds()).filter(([key]) => key !== name);
  viewState.machineIcons.set(Object.fromEntries(kind ? [...rest, [name, kind]] : rest));
};
var kindIcon = (kind) => icon(ICONS[kind]);
var detectedKind = (machine) => {
  const name = machine ?? LOCAL;
  return machineKinds()[name] ?? (name === LOCAL ? "desktop" : "server");
};
var machineIcon = (machine) => kindIcon(chosenKinds()[machine ?? LOCAL] ?? detectedKind(machine));

// src/shared/project-mark.ts
var COLORS = ["#22a99a", "#e3814f", "#5b8def", "#8b7cf6", "#3fae6a", "#d9649a"];
var WORD = /[\p{L}\p{N}]+/gu;
var ONE_GLYPH = /^[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}]/u;
var monogram = (name) => {
  const words = name.normalize("NFKC").match(WORD) ?? [];
  const glyphs = [...words[0] ?? ""];
  const [first] = glyphs;
  if (first === undefined)
    return "PR";
  if (ONE_GLYPH.test(first))
    return first;
  const second = words.length > 1 ? [...words.at(-1) ?? ""][0] : glyphs.at(-1);
  return `${first}${second ?? first}`.toUpperCase();
};
var projectMark = (name) => {
  const seed = name.normalize("NFKC").trim().toLowerCase();
  const index = [...seed].reduce((n, glyph) => (n * 31 + (glyph.codePointAt(0) ?? 0)) % COLORS.length, 0);
  const color = COLORS[index] ?? "#5b8def";
  return { text: monogram(name), color, fill: `${color}24` };
};
var chosenMark = (name, choice) => {
  const made = projectMark(name);
  const color = choice?.color ?? made.color;
  return { text: choice?.text || made.text, color, fill: `${color}24` };
};
var FAVICONS = [
  "favicon.svg",
  "favicon.ico",
  "favicon.png",
  "public/favicon.svg",
  "public/favicon.ico",
  "public/favicon.png",
  "app/favicon.ico",
  "app/favicon.png",
  "app/icon.svg",
  "app/icon.png",
  "app/icon.ico",
  "src/favicon.ico",
  "src/favicon.svg",
  "src/app/favicon.ico",
  "src/app/icon.svg",
  "src/app/icon.png",
  "assets/icon.svg",
  "assets/icon.png",
  "assets/logo.svg",
  "assets/logo.png",
  ".idea/icon.svg",
  "web/favicon.png"
];

// src/shared/pane-name.ts
var shortFolder = (cwd, home) => {
  if (!cwd)
    return "";
  if (cwd === home)
    return "~";
  return cwd.startsWith(`${home}/`) ? `~${cwd.slice(home.length)}` : cwd;
};

// src/mods/vibest-sidebar/project-card.ts
var plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
var note = {
  idle: null,
  working: "working",
  blocked: "needs you",
  done: null,
  error: "needs you",
  unknown: null
};
var projectCard = (g, home) => {
  const running = g.sessions.filter(runningInHc);
  const waiting = running.filter((s) => note[shownStatus(s)] === "needs you").length;
  const working = running.filter((s) => note[shownStatus(s)] === "working").length;
  const agents = running.length === 0 ? "No agent running" : [
    plural(running.length, "agent running", "agents running"),
    ...working > 0 ? [`${working} working`] : [],
    ...waiting > 0 ? [plural(waiting, "needs you", "need you")] : []
  ].join(" · ");
  const active = g.sessions.flatMap((s) => s.session.activeAt === null ? [] : [s.session.activeAt]);
  return {
    places: g.members.map((m) => ({
      machine: m.label ?? "This computer",
      folder: m.label === null ? shortFolder(m.project.project.directory, home) : m.project.project.directory
    })),
    agents,
    lastActive: active.length === 0 ? null : Math.max(...active)
  };
};

// src/mods/vibest-sidebar/projects-view.ts
var MODS_BUTTON = {
  idle: "Update mods",
  running: "Updating mods…",
  done: "Mods updated",
  failed: "Update mods"
};
var ROW = 32;
var LINK_ROW = 44;
var HEADER = 32;
var MARK = 20;
var MARK_WIDE = 26;

class ProjectsView {
  t;
  ui;
  constructor(t, ui) {
    this.t = t;
    this.ui = ui;
  }
  row(id, height, on, onClick) {
    const t = this.t;
    return h_flex2().id(id).h(height).mx(4).px(8).gap(8).items_center().rounded(RADIUS).flex_none().border(1).border_color(on ? t.border : CLEAR).when(on, (el) => el.bg(t.selected)).when(!on, (el) => el.hover((s) => s.bg(t.hover))).cursor_pointer().on_click((_, cx) => onClick(cx)).on_hover(this.ui.hover(id));
  }
  title(text, strong) {
    return div4().flex_1().min_w(0).truncate().text_size(TEXT()).text_color(strong ? this.t.foreground : this.t.muted).child(text);
  }
  mark(g) {
    const choice = this.ui.marks[g.key];
    const picture = choice ? null : this.ui.favicon(g);
    if (picture !== null)
      return image(picture).size(MARK).flex_none().rounded(RADIUS_SMALL);
    const mark = chosenMark(g.label, choice);
    return h_flex2().h(MARK).w(MARK_WIDE).flex_none().rounded(RADIUS_SMALL).bg(mark.fill).items_center().justify_center().text_size(SMALL()).font_bold().text_color(mark.color).child(mark.text);
  }
  card(g) {
    const card = projectCard(g, home2());
    const active = relativeTime(card.lastActive, Date.now());
    return [
      g.label,
      ...card.places.map((place) => `${place.machine}: ${place.folder}`),
      card.agents,
      ...active === "" ? [] : [active === "now" ? "Active now" : `Active ${active} ago`]
    ].join(`
`);
  }
  group(g, index) {
    const t = this.t;
    const ui = this.ui;
    const id = `group-${g.key}`;
    const on = ui.selected?.group.key === g.key;
    const hovered = ui.hovered === id;
    const elsewhere = otherEnvironments(g);
    const status = g.tops.length > 0 ? statusText(t, g.activity) : null;
    const row = this.row(id, ROW, on, (cx) => openProject(g, cx)).tooltip(this.card(g)).on_mouse_down("right", (_e, cx) => {
      cx.stop_propagation();
      openProjectContextMenu(g);
    }).child(this.mark(g)).child(this.title(g.label, true).font_medium());
    if (ui.hints && index < 9) {
      return row.child(div4().flex_none().text_size(SMALL()).text_color(t.dim).child(`⌃${index + 1}`));
    }
    const plus = iconButton(t, `new-${g.key}`, "plus", () => openProjectNewMenu(g), { size: MARK });
    if (elsewhere.length === 0 && status === null)
      return row.when(hovered, (el) => el.child(plus));
    return row.child(h_flex2().relative().flex_none().gap(8).items_center().children(elsewhere.map((member) => svg3(machineIcon(member.machine ?? member.environmentId)).id(`on-${member.environmentId}-${g.key}`).size(MARK).flex_none().text_color(t.dim).tooltip(g.members.some((m) => m.label === null) ? `Also on ${member.label}` : `On ${member.label}`))).when(status !== null, (el) => el.child(status)).when(hovered, (el) => el.child(h_flex2().absolute().top(0).bottom(0).left(0).right(0).justify_end().items_center().bg(on ? t.selected : t.hover).child(plus))));
  }
  link(row) {
    const t = this.t;
    return h_flex2().id(`machine-link-${row.environmentId ?? row.name}`).h(LINK_ROW).mx(4).px(8).gap(8).items_center().flex_none().text_size(SMALL()).tooltip(row.login !== null ? `${row.name} needs a login: run ${row.login}` : `${row.name} · ${row.why === "" ? row.note : row.why}`).child(svg3(machineIcon(row.environmentId ?? row.name)).size(MARK).flex_none().text_color(t.dim)).child(v_flex().flex_1().min_w(0).child(div4().truncate().text_color(t.muted).child(row.name)).child(div4().truncate().text_color(t.dim).child(row.note))).when(row.canConnect, (el) => el.child(actionPill(t, `machine-connect-${row.name}`, "Connect", false, false, (cx) => this.ui.connectMachine(row.name, cx)))).when(row.login !== null, (el) => el.child(actionPill(t, `machine-login-copy-${row.environmentId}`, this.ui.copiedLogin === row.login ? "Copied" : "Copy login", false, false, (cx) => this.ui.copyLogin(row.login, cx))));
  }
  updateMods() {
    const { step, error } = this.ui.modsUpdate;
    const pill = actionPill(this.t, "update-mods", MODS_BUTTON[step], true, step === "running" || step === "done", (cx) => this.ui.updateMods(cx));
    return v_flex().items_end().gap(4).child(pill).when(step === "failed", (el) => el.child(div4().text_size(SMALL()).text_color(this.t.blocked).child(error)));
  }
  section(groups, links, note) {
    const t = this.t;
    const projectRows = groups.length === 0 ? [div4().mx(4).px(8).pt(8).text_size(TEXT()).text_color(t.muted).child("No vibest projects yet.")] : groups.map((g, i) => this.group(g, i));
    return {
      header: h_flex2().h(HEADER).pl(12).pr(8).flex_none().items_center().text_size(SMALL()).text_color(t.dim).gap(8).child(div4().flex_none().child("Projects")).child(div4().flex_1().min_w(0).truncate().text_right().child(note)).child(iconButton(t, "project-new", "plus", () => this.ui.addProject())),
      projectRows,
      links: links.map((row) => this.link(row))
    };
  }
}

// src/mods/vibest-sidebar/projects.ts
import {
  appHome as appHome2,
  checking,
  exec as exec2,
  focused as focused2,
  hc as hc2,
  machines,
  notify as notify2,
  openOverlay as openOverlay4,
  pickFolder,
  readTextFile as readTextFile2,
  run as run4,
  writeTextFile
} from "herdr";

// src/mods/vibest-sidebar/archive-failure.ts
var archiveFailure = (label) => `Couldn't archive the project on ${label ?? "this machine"}`;
var archiveOffer = (force, refused) => !force && refused.tag === "ProjectArchiveRefused" && refused.reason?.type === "live_sessions" ? "confirm" : "failure";

// src/mods/vibest-sidebar/machine-links.ts
var refusedAttempt = (tag) => {
  if (tag === "EnvironmentIncompatible")
    return "incompatible";
  return tag === "EnvironmentAlreadyAdded" ? "taken" : "failed";
};
var failureNote = (name, attempt) => {
  if (attempt === "incompatible")
    return "Runs another vibest version";
  if (attempt === "taken")
    return "Is connected under another name";
  return `Couldn't connect ${name}. Check that vibest is installed there and ssh needs no password`;
};
var CONNECTING2 = "Connecting…";
var NOTES = {
  "not-added": "Not connected to vibest",
  connecting: CONNECTING2,
  needs_login: "Needs a login",
  needs_upgrade: "Runs another vibest version",
  unreachable: "Can't be reached"
};
var machineLinks = (herdrMachines, environments) => {
  const known = new Set(environments.map(hcMachine));
  return [
    ...herdrMachines.flatMap((name) => name === null || known.has(name) ? [] : [{ name, status: "not-added", why: "" }]),
    ...environments.map(({ environmentId, name, status, why }) => ({ environmentId, name, status, why: why ?? "" }))
  ];
};
var openAttempts = (attempts, links) => {
  const open = new Set(links.flatMap((link) => link.status === "not-added" ? [link.name] : []));
  return new Map([...attempts].flatMap((entry) => open.has(entry[0]) ? [entry] : []));
};
var machineLinkRows = (links, attempts) => links.flatMap((link) => {
  if (link.status === "connected")
    return [];
  const attempt = link.status === "not-added" ? attempts.get(link.name) : undefined;
  const row = { name: link.name, why: link.why, login: null };
  if (attempt === "connecting")
    return [{ ...row, note: CONNECTING2, canConnect: false }];
  if (attempt !== undefined)
    return [{ ...row, note: failureNote(link.name, attempt), canConnect: true }];
  return [
    {
      ...row,
      ...link.environmentId && { environmentId: link.environmentId },
      note: NOTES[link.status],
      canConnect: link.status === "not-added",
      login: link.status === "needs_login" ? loginCommand(link.environmentId) : null
    }
  ];
});
var sshTarget = (rows, name) => {
  const row = rows.find((r) => r.name === name);
  return row === undefined || row.via === true ? null : row.target;
};

// ../../packages/schema/src/text.ts
var MARK2 = "…";
var firstLine = (text, mark = MARK2) => {
  const end = text.indexOf(`
`);
  return end === -1 ? text : `${text.slice(0, end).trimEnd()}${mark}`;
};

// src/mods/vibest-sidebar/merge-keys.ts
var isCommand = (action) => typeof action !== "string";
var actionId = (action) => isCommand(action) ? action.command : action;
var missingVibestMod = (action, mods) => {
  const name = actionId(action).split(":")[0] ?? "";
  const dot = name.indexOf(".");
  const mod = name.slice(0, dot);
  const command = name.slice(dot + 1);
  return name.startsWith("vibest-") && dot > "vibest-".length && command !== "" && !mods.has(mod);
};
var mergeKeys = (mine, shipped, mods) => {
  const keys = {};
  const kept = [];
  const sections = [...Object.keys(mine), ...Object.keys(shipped).filter((section) => mine[section] === undefined)];
  for (const section of sections) {
    const have = mine[section] ?? {};
    const give = shipped[section] ?? {};
    const into = {};
    const names = [...Object.keys(have), ...Object.keys(give).filter((key) => have[key] === undefined)];
    for (const key of names) {
      const mineAction = have[key];
      const shippedAction = give[key];
      if (mineAction !== undefined && !missingVibestMod(mineAction, mods)) {
        into[key] = mineAction;
        if (shippedAction !== undefined && JSON.stringify(mineAction) !== JSON.stringify(shippedAction)) {
          kept.push(`${section} ${key}`);
        }
      } else if (shippedAction !== undefined)
        into[key] = shippedAction;
    }
    if (Object.keys(into).length > 0)
      keys[section] = into;
  }
  return { keys, kept };
};

// src/mods/vibest-sidebar/update-mods.ts
var failed = (error) => ({ step: "failed", error });
var RELEASES = "https://github.com/vibest-dev/vibest/releases/download";
var INSTALL_TIMEOUT = 300000;
var INSTALL_SCRIPT = `base=$1 asset=$2 home=$3
tmp=$(mktemp -d) || { echo "no temporary folder" >&2; exit 1; }
fail() { echo "$1" >&2; rm -rf "$tmp"; exit 1; }
curl -fsL -o "$tmp/$asset" "$base/$asset" || fail "the download failed"
curl -fsL -o "$tmp/SHA256SUMS" "$base/SHA256SUMS" || fail "the download failed"
want=$(awk -v a="$asset" '$2 == a { print $1 }' "$tmp/SHA256SUMS")
if command -v sha256sum >/dev/null 2>&1; then got=$(sha256sum "$tmp/$asset"); else got=$(shasum -a 256 "$tmp/$asset"); fi
[ -n "$want" ] && [ "\${got%% *}" = "$want" ] || fail "the checksum does not match"
mkdir "$tmp/tree" && tar -xzf "$tmp/$asset" -C "$tmp/tree" || fail "the archive could not be unpacked"
for dir in mods layouts themes; do
  mkdir -p "$home/$dir" || fail "$home/$dir could not be written"
  for new in "$tmp/tree/$dir"/*; do
    [ -e "$new" ] || continue
    name=\${new##*/}
    rm -rf "$home/$dir/.$name.new" && cp -R "$new" "$home/$dir/.$name.new" || fail "$home/$dir could not be written"
    if [ -d "$home/$dir/$name" ]; then mv "$home/$dir/$name" "$tmp/old-$dir-$name" || fail "$home/$dir could not be written"; fi
    mv -f "$home/$dir/.$name.new" "$home/$dir/$name" || fail "$home/$dir could not be written"
  done
  for old in "$home/$dir"/vibest-* "$home/$dir"/vibest.*; do
    [ -e "$old" ] || continue
    [ -e "$tmp/tree/$dir/\${old##*/}" ] || rm -rf "$old"
  done
done
echo "$tmp"
ls "$tmp/tree/mods"`;
var versionOf = (stdout) => /^vibest v(\S+)/.exec(stdout.trim())?.[1] ?? null;
var mergeIntoHome = async (host, tree, mods) => {
  const shipped = await host.readTextFile(`${tree}/keys.json`);
  const file = `${host.appHome()}/keys.json`;
  const mine = await host.readTextFile(file);
  if (shipped === null)
    return;
  const have = mine === null ? {} : JSON.parse(mine);
  const give = JSON.parse(shipped);
  const merged = mergeKeys(have, give, mods);
  if (JSON.stringify(merged.keys) !== JSON.stringify(have)) {
    await host.writeTextFile(file, `${JSON.stringify(merged.keys, null, 2)}
`, mine);
  }
};
var updateMods = async (host, releases = RELEASES) => {
  const said = await host.exec("vibest", ["--version"]).catch(() => null);
  const version = said === null ? null : versionOf(said.stdout);
  if (version === null)
    return failed("vibest --version did not answer");
  const asset = `vibest-herdr-app-layout-${version}.tar.gz`;
  const installed = await host.exec("sh", ["-c", INSTALL_SCRIPT, "update-mods", `${releases}/v${version}`, asset, host.appHome()], {
    timeout: INSTALL_TIMEOUT
  }).catch(() => null);
  if (installed === null || installed.code !== 0) {
    return failed(firstLine(installed?.stderr.trim() || "the update could not run"));
  }
  const [tmp = "", ...mods] = installed.stdout.trim().split(`
`);
  try {
    await mergeIntoHome(host, `${tmp}/tree`, new Set(mods));
  } catch {
    return failed("keys.json could not be merged");
  } finally {
    await host.exec("rm", ["-rf", tmp]).catch(() => null);
  }
  return { step: "done", error: "" };
};

// src/mods/vibest-sidebar/projects.ts
var HINT_MS = 2000;
var ICONS2 = "cache/vibest-icons";
var COPY_FIRST = 'to=$1; shift; for f in "$@"; do [ -f "$f" ] || continue; ext=${f##*.}; mkdir -p "${to%/*}"; cmp -s "$f" "$to.$ext" || cp "$f" "$to.$ext"; printf %s "$ext"; exit 0; done';
var favicon = async (directory) => {
  const name = `${ICONS2}/${directory.replaceAll(/[^A-Za-z0-9]+/g, "_")}`;
  const candidates = FAVICONS.map((file) => `${directory}/${file}`);
  const copied = await exec2("sh", ["-c", COPY_FIRST, "favicon", `${appHome2()}/${name}`, ...candidates]);
  return copied.stdout ? `${name}.${copied.stdout}` : null;
};
var connectToVibest = async (name) => {
  const listed = await hc2(["machine", "ls", "--json"]);
  const listing = listed.code === 0 ? JSON.parse(listed.stdout) : {};
  const target = sshTarget(listing.machines ?? [], name);
  if (target === null)
    throw new Error(`herdr has no ssh target for ${name}`);
  await addEnvironment(name, target);
};
var herdrMachineNames = () => machines().map((m) => m.name);
var localDirectory = (g) => g.members.find((m) => m.machine === null)?.project.project.directory ?? null;

class Projects {
  hovered;
  hints;
  ctrlAt;
  selected;
  feed;
  cx;
  marks;
  favicons;
  moving;
  pendingArchiveKey = null;
  addedProjectId = null;
  connectAttempts = new Map;
  copiedLogin = null;
  modsUpdate = { step: "idle", error: "" };
  init(cx) {
    this.hovered = null;
    this.hints = false;
    this.ctrlAt = null;
    this.marks = { ...viewState.projectMarks.get() };
    this.favicons = new Map;
    this.moving = new Set;
    this.pendingArchiveKey = null;
    this.addedProjectId = null;
    this.connectAttempts = new Map;
    this.copiedLogin = null;
    this.modsUpdate = { step: "idle", error: "" };
    this.feed = new SharedVibestState;
    this.cx = cx;
  }
  addProject() {
    this.cx.spawn(async (task) => {
      const directory = await pickFolder({ prompt: "Add project" });
      if (directory === null)
        return;
      const projectId = await addProject(directory).catch(() => null);
      if (projectId === null) {
        notify2({ title: "Couldn't add the project", level: "error" });
        return;
      }
      this.addedProjectId = projectId;
      task.notify();
    });
  }
  connectMachine(name, cx) {
    this.connectAttempts = new Map([...this.connectAttempts, [name, "connecting"]]);
    cx.notify();
    this.cx.spawn(async (task) => {
      const refused = await connectToVibest(name).then(() => null, (err) => refusedAttempt("tag" in err ? String(err.tag) : ""));
      if (refused !== null)
        this.connectAttempts = new Map([...this.connectAttempts, [name, refused]]);
      task.notify();
    });
  }
  updateMods(cx) {
    this.modsUpdate = { step: "running", error: "" };
    cx.notify();
    this.cx.spawn(async (task) => {
      this.modsUpdate = await updateMods({ exec: exec2, readTextFile: readTextFile2, writeTextFile, appHome: appHome2 });
      task.notify();
    });
  }
  copyLogin(command, cx) {
    cx.write_to_clipboard(command);
    this.copiedLogin = command;
    cx.notify();
  }
  startAdded(groups) {
    const group = groups.find((g) => g.members.some((m) => m.environmentId === this.feed.state.localEnvironmentId && m.project.project.projectId === this.addedProjectId));
    if (!group)
      return;
    this.addedProjectId = null;
    if (group.tops.length === 0)
      newTop(group, false);
    else
      openProject(group, this.cx);
  }
  archiveGroup(group, force = false) {
    this.cx.spawn(async (task) => {
      for (const member of group.members) {
        const refused = await archiveProject(member.project.project.projectId, member.environmentId, force).then(() => null, (err) => err);
        if (refused === null)
          continue;
        if (refused instanceof VibestdError && archiveOffer(force, refused) === "confirm") {
          this.pendingArchiveKey = group.key;
          openOverlay4({
            mod: "confirm",
            kind: "dialog",
            width: 420,
            height: 185,
            props: {
              title: `Archive ${group.label}?`,
              detail: "It still has live sessions. Archive them too?",
              command: { name: "vibest-sidebar.confirm-archive" }
            }
          });
        } else {
          notify2({ title: archiveFailure(member.label), level: "error" });
        }
        break;
      }
      if (startRequest()?.key === group.key)
        showTabs();
      task.notify();
    });
  }
  command(name, cx) {
    const state = this.feed.state;
    const groups = projectGroups(state);
    if (name.startsWith("archive:")) {
      const key = name.slice("archive:".length);
      const target = groups.find((g) => g.key === key);
      if (target)
        this.archiveGroup(target);
      return;
    }
    if (name === "confirm-archive") {
      const key = this.pendingArchiveKey;
      this.pendingArchiveKey = null;
      const target = key ? groups.find((g) => g.key === key) : undefined;
      if (target)
        this.archiveGroup(target, true);
      return;
    }
    if (name === "recent")
      return switchRecentTab(groups, state.sessions, cx);
    if (name === "close-tab")
      return closeActiveTab(groups, state.sessions, cx);
    if (name === "close-pane") {
      const terminal = focused2()?.terminal ?? null;
      if (viewMode() === "space" || !state.sessions.some((s) => s.address === terminal))
        run4("pane.close");
      return;
    }
    if (name.startsWith("project:")) {
      const group = groups[Number(name.slice("project:".length)) - 1];
      if (group)
        openProject(group, cx);
      return;
    }
    if (name.startsWith("tab:")) {
      const index = Number(name.slice("tab:".length));
      if (Number.isInteger(index))
        selectTabIndex(index, groups, state.sessions, cx);
    }
  }
  favicon(g) {
    const directory = localDirectory(g);
    return directory === null ? null : this.favicons.get(directory) ?? null;
  }
  findFavicons(groups) {
    for (const g of groups) {
      const directory = localDirectory(g);
      if (directory === null || this.favicons.has(directory))
        continue;
      this.favicons.set(directory, null);
      this.cx.spawn(async (task) => {
        const found = await favicon(directory).catch(() => null);
        if (found === null)
          return;
        this.favicons.set(directory, found);
        task.notify();
      });
    }
  }
  hover(id) {
    return (on, cx) => {
      if (on)
        this.hovered = id;
      else if (this.hovered === id)
        this.hovered = null;
      cx.notify();
    };
  }
  watchCtrl(held, cx) {
    if (!held) {
      this.ctrlAt = null;
      if (this.hints) {
        this.hints = false;
        cx.notify();
      }
      return;
    }
    if (this.ctrlAt !== null)
      return;
    const at = Date.now();
    this.ctrlAt = at;
    this.cx.timer.after(HINT_MS, (later) => {
      if (this.ctrlAt !== at)
        return;
      this.hints = true;
      later.notify();
    });
  }
  sync(onSwitch) {
    const state = this.feed.state;
    const groups = projectGroups(state);
    const watching = state.note === "" && !checking();
    const links = watching ? machineLinks(herdrMachineNames(), state.environments) : [];
    this.connectAttempts = openAttempts(this.connectAttempts, links);
    this.selected = viewMode() === "project" ? selected(groups) : null;
    if (!checking()) {
      followProjects(groups, this.moving, this.cx);
      onSwitch(groups);
      followSpace();
      this.findFavicons(groups);
      if (this.addedProjectId !== null)
        this.startAdded(groups);
      const starting = startRequest();
      if (starting !== null && state.note === "" && !groups.some((g) => g.key === starting.key))
        showTabs();
      processContextAction(groups, state.sessions, this.cx);
    }
    const linkRows = machineLinkRows(links, this.connectAttempts);
    const chosen = this.selected;
    const projectIndex = chosen === null ? -1 : groups.findIndex((g) => g.key === chosen.group.key);
    return { groups, linkRows, note: state.note, projectIndex };
  }
}

// src/mods/vibest-sidebar/sidebar.ts
import { v_flex as v_flex2 } from "gpui-base";
import { spaces as spaces4 } from "herdr";

// src/mods/vibest-sidebar/sidebar-reveal.ts
var sidebarRevealIndex = (projectCount, linkCount, projectIndex, spaceActiveAt) => {
  if (projectIndex >= 0)
    return 1 + projectIndex;
  if (spaceActiveAt < 0)
    return -1;
  const projectRows = projectCount === 0 ? 1 : projectCount;
  return 1 + projectRows + linkCount + 1 + spaceActiveAt;
};

// src/mods/vibest-sidebar/sidebar.ts
var BOTTOM = 16;
var sidebarCommand = (name) => {
  if (name === "switch") {
    switchProjects(1);
    return true;
  }
  if (name === "switch-back") {
    switchProjects(-1);
    return true;
  }
  return false;
};
var followSwitch = (groups, cx) => {
  const key = takeProjectSwitch();
  if (key === null)
    return;
  const choice = switchChoice(key, groups.map((g) => g.key), spaces4().map((s) => s.id));
  if (choice === "project") {
    const group = groups.find((g) => g.key === key);
    if (group)
      openProject(group, cx);
    return;
  }
  if (choice === "space")
    selectSpace(key);
};
var listRevealIndex = (projectCount, linkCount, projectIndex, spaceActiveAt) => sidebarRevealIndex(projectCount, linkCount, projectIndex, viewMode() === "space" ? spaceActiveAt : -1);
var revealed = (scroll, revealedAt, revealIndex) => {
  if (revealIndex === revealedAt)
    return revealedAt;
  if (revealIndex >= 0)
    scroll.scroll_to_item(revealIndex);
  return revealIndex;
};

class SidebarView {
  t;
  constructor(t) {
    this.t = t;
  }
  render(header, projectRows, links, spaceList, scroll, revealIndex, watchCtrl) {
    const t = this.t;
    return v_flex2().id("sidebar-lists").size_full().min_h(0).bg(t.chrome).gap(4).pb(BOTTOM).overflow_y_scrollbar().track_scroll(scroll).on_size_change((_size, cx) => {
      if (revealIndex >= 0) {
        scroll.scroll_to_item(revealIndex);
        cx.notify();
      }
    }).on_mouse_up("left", (_e, cx) => spaceList.clearPress(cx)).on_window_mouse_move((e, cx) => watchCtrl(e.modifiers.control, cx)).child(header).children(projectRows).children(links).child(spaceList.header).children(spaceList.items);
  }
}

// src/mods/vibest-sidebar/spaces.js
import { v_flex as v_flex3, h_flex as h_flex3 } from "gpui-base";
import { div as div5, svg as svg4 } from "gpui-kit";
import {
  spaces as allSpaces,
  machines as machines2,
  panes as panes2,
  run as run5,
  openOverlay as openOverlay5,
  exec as exec3,
  hc as hc3,
  theme as theme2,
  shared as shared9,
  setShared as setShared9,
  watchFolder,
  window as window3,
  layout as layout2
} from "herdr";
var inSpaces = () => viewMode() === "space";
var spaces5 = () => allSpaces().filter((s) => !isProjectSpace(s.id));
function find(node, id) {
  if (node?.id === id)
    return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found)
      return found;
  }
  return null;
}
var narrow = () => (find(layout2(), "sidebar")?.size?.px ?? Infinity) < 160;
function place2(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
var rowHeight = () => 32;
var RAIL_CELL = 32;
var SIDE_MIN = 48;
var railCell = (el) => h_flex3().flex_none().justify_center().child(el);
var where = (s, ps) => JSON.stringify([s.machine ?? null, place2(s, ps)]);
var base = (path) => path.replace(/\/+$/, "").split("/").pop();
var repoName = (common) => {
  if (common.endsWith("/.git"))
    return base(common.slice(0, -5));
  const own = base(common);
  return own === ".bare" ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};
var FALLBACK = 60000;
var AT_ONCE = 6;
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed)
    throw failed.reason;
  return done.map((d) => d.value);
}
var MARK3 = {
  ansi6: "#22a99a",
  ansi3: "#e3814f",
  ansi4: "#5b8def",
  ansi5: "#8b7cf6",
  ansi2: "#3fae6a",
  ansi1: "#d9649a"
};
function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}
function tone(t, status) {
  return t[status] ?? t.unknown;
}

class Spaces {
  init(_props, cx) {
    this.git = {};
    this.checked = {};
    this.unsure = new Set;
    this.pending = new Set;
    this.busy = {};
    this.ready = {};
    this.at = {};
    this.watching = new Map;
    this.shown = new Set(spaces5().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.activeAt = -1;
    this.machines = [];
    this.pickingIcon = undefined;
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting))
        this.reconnecting = {};
      for (const state of Object.values(this.reconnecting))
        state.busy = false;
    } catch {
      this.reconnecting = {};
    }
    this.folded = new Set(viewState.foldedMachines.get());
    this.refreshMachines(cx);
    cx.timer.every(15000, (cx) => this.refreshMachines(cx));
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }
  checkNew(cx) {
    const now = Date.now();
    const sp = spaces5();
    for (const s of sp)
      if (!this.shown.has(s.id))
        this.born[s.id] ??= now;
    const due = this.due(now, sp, panes2());
    if (due.size)
      this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now))
      cx.notify();
  }
  due(now, sp, ps) {
    const at = {};
    for (const s of sp)
      at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    for (const k of Object.keys(this.git))
      if (!keys.has(k)) {
        delete this.git[k];
        delete this.checked[k];
        this.unsure.delete(k);
      }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching)
      if (!repos.has(JSON.stringify([null, repo]))) {
        this.watching.delete(repo);
        pending.cancel();
      }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at))
      if (this.at[id] && this.at[id] !== k && keys.has(k))
        due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp)
      for (const t of s.tabs ?? [])
        spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab])
        continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane])
        this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines2()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) {
        for (const k of keys)
          if (JSON.parse(k)[0] === m.name)
            due.add(k);
      }
      this.ready[m.name] = ready;
    }
    if (window3().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK)
          due.add(k);
      }
    }
    return due;
  }
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : []];
  }
  refreshMachines(cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await hc3(["machine", "ls", "--json"]);
        if (r.code === 0)
          this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary);
      } catch {}
      cx.notify();
    });
  }
  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }
  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy)
      return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const ask = async (args) => {
          const r = await hc3([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try {
              error = JSON.parse(r.stdout || r.stderr).error?.message;
            } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via)
          args.push("--via", machine.target);
        else
          args.push(machine.target);
        args.push("--name", name);
        if (machine.session)
          args.push("--session", machine.session);
        if (machine.temporary)
          args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        viewState.foldedMachines.set([...this.folded]);
        delete this.reconnecting[name];
      } catch {
        state.error = "Couldn't connect";
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }
  refreshGit(keys, cx) {
    for (const k of keys)
      this.pending.add(k);
    if (this.refreshing)
      return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length)
            await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      const [r, common] = await both(exec3("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }), exec3("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }));
      if (r.code !== 0 || common.code !== 0) {
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else
          this.git[key] = null;
        return;
      }
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(exec3("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }), exec3("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }));
      const name = repoName(repo);
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = {
        name,
        branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)",
        ahead,
        behind,
        repo: JSON.stringify([on, repo]),
        linked: repo !== `${top}/.git`
      };
      this.git[key] = info;
      if (!on)
        this.watch(repo, cx);
    } catch {
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }
  watch(repo, cx) {
    if (this.watching.has(repo))
      return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;; ) {
          await current;
          if (this.watching.get(repo) !== current)
            return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length)
            break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current)
        this.watching.delete(repo);
    });
  }
  menu(w) {
    openOverlay5({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: w.id } } });
  }
  orderingDue(now) {
    return this.ordering && now - this.ordering.at >= 1000 && this.ordering.machines.every((name) => machines2().some((m) => m.name === name && m.layout === "ready"));
  }
  ordered() {
    const sp = spaces5(), ps = panes2();
    const ready = (w) => this.shown.has(w.id) || (where(w, ps) in this.git) || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp)
      if (!this.shown.has(w.id) && ready(w))
        this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: this.git[where(w, ps)] ?? null }));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set;
    for (const r of list) {
      if (nested(r))
        continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo))
        continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    const order = sp.map((w) => w.id);
    const target = out.map((r) => r.w.id);
    const key = JSON.stringify([order, target, machines2()]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(Date.now())) {
      const moved = new Set;
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0;i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i)
          continue;
        run5("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    return out.filter((r) => this.shown.has(r.w.id));
  }
  grouped(t, collapsed) {
    const rows = this.ordered();
    const draw = (r) => collapsed ? this.compact(r, t) : this.row(r, t);
    this.activeAt = -1;
    const remote = [
      ...new Set([
        ...rows.map((r) => r.w.machine).filter(Boolean),
        ...this.machines.map((m) => m.name),
        ...Object.keys(this.reconnecting)
      ])
    ].sort();
    const loading = (m) => {
      const layout = machines2().find((k) => k.name === m)?.layout;
      return layout === "loading" || !layout && this.machines.some((k) => k.name === m && k.state === "connected") || spaces5().some((s) => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = (m) => h_flex3().id(`machine-loading-${m ?? "local"}`).h(32).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, (el) => el.justify_center()).text_size(SMALL()).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    if (!remote.length) {
      if (loading(null) && !rows.length)
        return [loadingRow(null)];
      this.activeAt = rows.findIndex((r) => r.w.active);
      return rows.map(draw);
    }
    let before = 0;
    const machineNames = [null, ...remote];
    return machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find((k) => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const icon = svg4(machineIcon(m)).size(16).flex_none();
      const badge = div5().absolute().right(-3).bottom(-2).size(6).rounded_full().border_1().border_color(t.chrome).bg(t.dim);
      const bar = h_flex3().id(`machine-${m ?? "local"}`).on_mouse_down("right", (_e, cx) => {
        this.pickingIcon = this.pickingIcon === m ? undefined : m;
        cx.notify();
      }).h(32).flex_none().px(collapsed ? 0 : 8).gap(8).items_center().text_size(SMALL()).text_color(t.dim).when(collapsed, (el) => el.mt(4).w(RAIL_CELL).justify_center().rounded(RADIUS).tooltip(login ? `${m} needs a login: run ${login}. Click for Copy.` : m ? `${m} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : "This computer")).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => {
        if (collapsed && login) {
          run5("app.settings", { section: "machines" });
          return;
        }
        folded ? this.folded.delete(m) : this.folded.add(m);
        viewState.foldedMachines.set([...this.folded]);
        cx.notify();
      }).when(machine?.keeps_running_after_logout === false, (el) => el.child(div5().id(`machine-logout-${m}`).flex_none().text_color(t.blocked).tooltip("Agents stop when you disconnect. Click for the fix.").on_click((_e, cx) => {
        cx.stop_propagation();
        openOverlay5({ mod: "machine-add", kind: "dialog", width: 560 });
      }).child("⚠"))).when(!collapsed, (el) => el.child(icon)).when(collapsed, (el) => el.child(div5().relative().flex_none().child(icon).when(Boolean(m) && !connected, (el) => el.child(badge)))).when(!collapsed, (el) => el.child(div5().flex_1().truncate().child(m ?? "This computer")).when(!connected && !rebuilt && !login, (el) => el.child(div5().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " ")))).when(rebuilt, (el) => el.child(h_flex3().flex_none().gap(4).items_center().child(div5().max_w(128).truncate().child(repair?.error || "rebuilt ·")).child(div5().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted).hover((s) => s.text_color(t.foreground)).tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.").cursor_pointer().on_click((_e, cx) => {
        cx.stop_propagation();
        this.reconnect(machine, cx);
      }).child(repair?.busy ? "Connecting…" : "Connect")))).when(connected, (el) => el.child(div5().id(`machine-add-${m ?? "local"}`).flex_none().size(24).flex().items_center().justify_center().rounded(RADIUS).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().on_click((_e, cx) => {
        cx.stop_propagation();
        showTabs();
        run5("space.new", { machine: m ?? "" });
      }).child(svg4("mods/workspace-chrome/plus.svg").size(16)))).child(svg4(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(16).flex_none()));
      const chosen = chosenKinds()[m ?? "local"];
      const picker = () => h_flex3().h(32).flex_none().px(8).gap(4).items_center().text_size(SMALL()).text_color(t.dim).children(Object.keys(KIND_LABELS).map((kind) => div5().id(`machine-icon-${m ?? "local"}-${kind}`).flex_none().size(24).flex().items_center().justify_center().rounded(RADIUS).when(kind === (chosen ?? detectedKind(m)), (el) => el.bg(t.raised).text_color(t.foreground)).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(KIND_LABELS[kind]).cursor_pointer().on_click((_e, cx) => {
        chooseKind(m, kind);
        cx.notify();
      }).child(svg4(kindIcon(kind)).size(16)))).when(Boolean(chosen), (el) => el.child(div5().id(`machine-icon-${m ?? "local"}-auto`).flex_none().px(4).rounded(RADIUS_SMALL).hover((s) => s.text_color(t.foreground)).tooltip(`Detected: ${KIND_LABELS[detectedKind(m)]}`).cursor_pointer().on_click((_e, cx) => {
        chooseKind(m, null);
        cx.notify();
      }).child("Auto")));
      const head = !collapsed && this.pickingIcon === m ? v_flex3().flex_none().child(bar).child(picker()) : bar;
      const empty = h_flex3().id(`machine-new-${m ?? "local"}`).h(32).flex_none().px(collapsed ? 0 : 8).gap(8).items_center().rounded(RADIUS).text_size(SMALL()).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().on_click(() => (showTabs(), run5("space.new", { machine: m ?? "" }))).when(collapsed, (el) => el.w(RAIL_CELL).rounded(RADIUS).justify_center().tooltip(`New space on ${m ?? "this computer"}`).child(h_flex3().size(16).rounded(RADIUS_SMALL).border_1().border_color(t.dim).items_center().justify_center().child(svg4("mods/workspace-chrome/plus.svg").size(14)))).when(!collapsed, (el) => el.child(svg4("mods/workspace-chrome/plus.svg").size(16)).child("New space there"));
      if (!collapsed && rebuilt) {
        before += 1;
        return [head];
      }
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [
        v_flex3().px(8).pb(8).gap(4).flex_none().child(div5().text_size(SMALL()).text_color(t.blocked).child("needs a login: run")).child(h_flex3().gap(4).items_center().child(div5().flex_1().min_w(0).truncate().tooltip(login).text_size(SMALL()).text_color(t.muted).child(login)).child(div5().id(`machine-login-copy-${m}`).flex_none().px(4).py(4).rounded(RADIUS_SMALL).text_size(SMALL()).text_color(t.foreground).bg(t.raised).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => {
          cx.stop_propagation();
          cx.write_to_clipboard(login);
          this.copiedLogin = login;
          cx.notify();
        }).child(this.copiedLogin === login ? "Copied" : "Copy")))
      ] : [];
      const items = [
        cell(head),
        ...guidance,
        ...folded ? [] : mine.length ? mine.map(draw) : [loading(m) ? loadingRow(m) : cell(empty)]
      ];
      const first = folded ? -1 : mine.findIndex((r) => r.w.active);
      if (first >= 0)
        this.activeAt = before + 1 + guidance.length + first;
      before += items.length;
      return items;
    });
  }
  gitTail(g, tree, name, t) {
    const raw = g.branch ?? "detached";
    const same = (a) => a.toLowerCase() === name.toLowerCase();
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    const where = [repo, branch].filter(Boolean).join(" · ");
    return h_flex3().flex_auto().min_w(where ? SIDE_MIN : 0).gap(4).justify_end().items_center().text_size(SMALL()).text_color(t.dim).when(Boolean(where), (el) => el.child(div5().min_w(0).truncate().child(where))).when(g.ahead > 0, (el) => el.child(div5().flex_none().text_color(t.ansi2).child(`↑${g.ahead}`))).when(g.behind > 0, (el) => el.child(div5().flex_none().text_color(t.ansi1).child(`↓${g.behind}`)));
  }
  row({ w, i, g, tree }, t) {
    const on = w.active && inSpaces();
    const fromIndex = this.pressed === null ? -1 : spaces5().findIndex((s) => s.id === this.pressed);
    const colors = shared9("space.colors") ?? {};
    const color = colors[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : MARK3[color] ?? t[color];
    return v_flex3().relative().id(`space-${w.id}`).px(8).h(rowHeight({ tree })).flex_none().justify_center().rounded(RADIUS).border(1).border_color(on ? t.border : CLEAR).when(on, (el) => el.bg(t.selected)).when(!on, (el) => el.hover((s) => s.bg(t.hover))).cursor_pointer().when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5)).when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(div5().absolute().left(0).right(0).h(2).bg(t.accent).when(fromIndex < i, (line) => line.bottom(0)).when(fromIndex > i, (line) => line.top(0)))).on_mouse_down("left", () => {
      this.pressed = w.id;
      this.over = w.id;
    }).on_mouse_move((_e, cx) => {
      const source = spaces5().find((s) => s.id === this.pressed);
      const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
      if (this.pressed !== null && this.over !== over) {
        this.over = over;
        cx.notify();
      }
    }).on_mouse_up("left", (_e, cx) => {
      const from = this.pressed;
      const over = this.over;
      this.pressed = null;
      this.over = null;
      if (from !== null && over === w.id && from !== w.id) {
        const index = spaces5().findIndex((s) => s.id === w.id);
        if (index !== -1)
          run5("space.move", { id: from, index: index + 1 });
      } else if (from === w.id)
        selectSpace(w.id);
      cx.notify();
    }).on_mouse_down("right", () => this.menu(w)).child(h_flex3().gap(8).items_center().when(Boolean(tree), (el) => el.pl(16).child(svg4("mods/workspace-chrome/branch.svg").size(16).flex_none().text_color(t.dim))).when(!tree, (el) => el.child(h_flex3().size(20).flex_none().rounded(RADIUS_SMALL).bg(fill).items_center().justify_center().text_size(SMALL()).font_bold().text_color("#ffffff").child([...w.name][0]?.toUpperCase() ?? "?"))).child(div5().flex_initial().min_w(SIDE_MIN).truncate().font_medium().text_color(t.foreground).child(w.name)).child(g ? this.gitTail(g, tree, w.name, t) : div5().flex_1()));
  }
  compact({ w, i }, t) {
    return railCell(h_flex3().id(`space-${w.id}`).relative().w(RAIL_CELL).h(32).rounded(RADIUS).justify_center().items_center().border(1).border_color(w.active && inSpaces() ? t.border : CLEAR).when(w.active && inSpaces(), (el) => el.bg(t.selected)).when(!w.active || !inSpaces(), (el) => el.hover((s) => s.bg(t.hover))).cursor_pointer().on_click(() => selectSpace(w.id)).child(div5().text_color(w.active && inSpaces() ? t.foreground : t.muted).child(String(i + 1))).child(div5().absolute().right(4).text_color(tone(t, w.status)).child(glyph(w.status))));
  }
  render() {
    const t = theme2();
    const collapsed = narrow();
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces5();
    const ids = new Set(sp.map((p) => p.id));
    const kept = Object.fromEntries(Object.entries(shared9("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared9("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~")
        continue;
      const uses = (c) => Object.values(kept).filter((v) => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed)
      setShared9("space.colors", kept);
    const list = this.grouped(t, collapsed);
    const header = h_flex3().h(32).mt(12).pl(12).pr(8).items_center().justify_between().text_size(SMALL()).text_color(t.dim).when(collapsed, (el) => el.pl(0).pr(0).justify_center()).when(!collapsed, (el) => el.child("Spaces")).child(div5().id("space-new").size(24).flex_none().flex().items_center().justify_center().rounded(RADIUS).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().on_click(() => (showTabs(), run5("space.new"))).child(svg4("mods/workspace-chrome/plus.svg").size(16)));
    return {
      header,
      items: list.map((el) => collapsed ? el : el.mx(4)),
      activeAt: this.activeAt,
      clearPress: (cx) => {
        this.pressed = null;
        cx.notify();
      }
    };
  }
}

// src/mods/vibest-sidebar/index.ts
class Sidebar extends View {
  projects;
  spaces;
  scroll;
  revealedAt;
  cx;
  init(_props, cx) {
    this.projects = new Projects;
    this.projects.init(cx);
    this.spaces = new Spaces;
    this.spaces.init(undefined, cx);
    this.scroll = ScrollHandle.new();
    this.revealedAt = -1;
    this.cx = cx;
    if (checking2())
      return;
    switcherClosed(null);
    cx.spawn(async (task) => {
      for (;; )
        this.command(await nextCommand(), task);
    });
  }
  command(name, cx) {
    if (sidebarCommand(name))
      return;
    this.projects.command(name, cx);
  }
  render() {
    const frame = this.projects.sync((groups) => followSwitch(groups, this.cx));
    const spaceList = this.spaces.render();
    const revealIndex = listRevealIndex(frame.groups.length, frame.linkRows.length, frame.projectIndex, spaceList.activeAt);
    this.revealedAt = revealed(this.scroll, this.revealedAt, revealIndex);
    const theme = themeColors();
    const projectsView = new ProjectsView(theme, this.projects);
    const parts = projectsView.section(frame.groups, frame.linkRows, frame.note);
    const list = new SidebarView(theme).render(parts.header, parts.projectRows, parts.links, spaceList, this.scroll, revealIndex, (held, cx) => this.projects.watchCtrl(held, cx));
    if (frame.note !== MODS_OUTDATED)
      return list;
    return div6().relative().size_full().child(list).child(div6().absolute().bottom(8).right(8).child(projectsView.updateMods()));
  }
}
export {
  Sidebar as default
};
