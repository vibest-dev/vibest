// src/mods/vibest-switcher/index.ts
import {
  View
} from "gpui-kit";
import { checking, closeOverlay, props, spaces as spaces3 } from "herdr";

// src/shared/vibest-model.ts
var sessionKey = ({ environmentId, sessionId }) => `${environmentId}:${sessionId}`;
var NOT_CONNECTED = "Not connected to vibest";
var MODS_OUTDATED = "The vibest mods need updating to match vibest";
var REFUSED = "vibest refused the connection";
var CANNOT_WATCH = new Set([NOT_CONNECTED, MODS_OUTDATED, REFUSED]);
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
var isProjectSpace = (id) => local(id).startsWith(TAB_PREFIX);

// src/shared/session-ui.ts
import { div } from "gpui-kit";
import { hc, notify, openOverlay, panes, run as run2, setShared as setShared6, shared as shared6, spaces as spaces2 } from "herdr";

// src/shared/live-layout.ts
import { layout, window as window2 } from "herdr";

// src/shared/panel-focus.ts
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

// src/shared/panel-focus.ts
var FOCUS_KEY = SIGNAL.panelFocus;
var CLOSED_AT_KEY = SIGNAL.panelClosedAt;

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

// src/shared/panel-tabs.ts
var BADGES = SIGNAL.inspectorBadges;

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

// src/shared/project-tabs-store.ts
var SYNC_KEY = SIGNAL.projectTabsSync;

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
var PENDING_LAUNCH_KEY = SIGNAL.pendingLaunch;
var recentProjects = (groups) => viewState.recentProjects.get().filter((key) => groups.some((group) => group.key === key));
var START = SIGNAL.starting;
var startRequest = () => {
  const value = shared6(START);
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
var STOPPED = SIGNAL.stoppedShown;
var shownSpace = () => spaces2().find((s) => s.active && !isProjectSpace(s.id))?.id ?? null;
var currentPlace = (groups) => {
  if (viewMode() === "space")
    return shownSpace();
  const start = startRequest();
  return start && groups.some((g) => g.key === start.key) ? start.key : recentProjects(groups)[0] ?? null;
};

// src/shared/switcher-signal.ts
import { openOverlay as openOverlay2, setShared as setShared7, shared as shared7 } from "herdr";
var switcherSteps = () => Number(shared7(SIGNAL.switcherSteps) ?? 0) || 0;
var switcherClosed = (projectKey) => {
  setShared7(SIGNAL.switcherOpen, null);
  if (projectKey !== null)
    setShared7(SIGNAL.projectSwitch, projectKey);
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

// ../../packages/schema/src/text.ts
var MARK = "…";
var cap = (items, max) => ({
  shown: items.slice(0, max),
  more: Math.max(0, items.length - max)
});

// src/mods/vibest-switcher/switcher-cards.ts
var REPLY_LINES = 3;
var HERE = "This computer";
var switchOrder = (items, recent) => {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const used = recent.flatMap((key) => {
    const item = byKey.get(key);
    return item ? [item] : [];
  });
  return [...new Set([...used, ...items])];
};
var firstPick = (keys, current, back) => {
  if (keys.length < 2)
    return 0;
  if (back)
    return keys.length - 1;
  return Math.max(0, keys.findIndex((key) => key !== current));
};
var stepPick = (pick, count, by) => count === 0 ? 0 : ((pick + by) % count + count) % count;
var firstLines = (text) => {
  const { shown, more } = cap(text.split(`
`).map((line) => line.trim()).filter((line) => line !== ""), REPLY_LINES);
  return `${shown.join(`
`)}${more > 0 ? MARK : ""}`;
};
var lastReply = (group, replies) => {
  const ids = new Set(group.sessions.map((s) => sessionKey(s.session)));
  const newest = replies.filter((r) => ids.has(sessionKey(r))).reduce((best, r) => best === null || r.reply.created > best.reply.created ? r : best, null);
  return newest === null ? null : firstLines(newest.reply.reply);
};
var BUCKET = {
  idle: "idle",
  working: "working",
  blocked: "blocked",
  done: "idle",
  error: "blocked",
  unknown: "none"
};
var count = (group, bucket) => group.sessions.filter((s) => BUCKET[shownStatus(s)] === bucket).length;
var switcherCard = (group, replies) => ({
  key: group.key,
  label: group.label,
  machine: [...new Set(group.members.map((m) => m.label ?? HERE))].join(", "),
  working: count(group, "working"),
  blocked: count(group, "blocked"),
  idle: count(group, "idle"),
  latest: group.sessions[0]?.session.title ?? null,
  reply: lastReply(group, replies)
});
var tabs = (space, statuses) => space.tabs.filter((tab) => tab.status !== null && statuses.includes(tab.status)).length;
var spaceCard = (space) => ({
  key: space.id,
  label: space.name,
  machine: space.machine ?? HERE,
  working: tabs(space, ["working"]),
  blocked: tabs(space, ["blocked"]),
  idle: tabs(space, ["idle", "done"]),
  latest: space.branch,
  reply: null
});
var switcherCards = (groups, spaces, recent, replies) => switchOrder([...groups.map((g) => switcherCard(g, replies)), ...spaces.map(spaceCard)], recent);
var releaseAction = (control, windowActive, seenActive, leftWindow) => {
  if (leftWindow || seenActive && !windowActive)
    return "dismiss";
  if (windowActive && !control)
    return "commit";
  return "hold";
};

// src/mods/vibest-switcher/view.ts
import { h_flex, v_flex } from "gpui-base";
import { div as div2 } from "gpui-kit";

// src/shared/tokens.ts
var RADIUS = 8;

// src/mods/vibest-switcher/view.ts
var CARD_W = 200;
var CARD_H = 140;
var PICKED_W = 236;
var PICKED_H = 164;
var GAP = 16;
var SLIDE = { duration: 160, easing: "ease-out" };
var GROW = { duration: 120, easing: "ease-out" };
var rowLeft = (width, pick) => width / 2 - pick * (CARD_W + GAP) - PICKED_W / 2;
var counts = (t, card) => h_flex().gap(10).text_size(SMALL()).when(card.blocked > 0, (el) => el.child(div2().text_color(t.blocked).child(`${card.blocked} need you`))).when(card.working > 0, (el) => el.child(div2().text_color(t.working).child(`${card.working} working`))).when(card.idle > 0, (el) => el.child(div2().text_color(t.muted).child(`${card.idle} idle`))).when(card.blocked + card.working + card.idle === 0, (el) => el.child(div2().text_color(t.dim).child("No sessions")));
var cardView = (t, ui, card, index) => {
  const picked = index === ui.pick;
  return v_flex().id(`switcher-card-${index}`).flex_none().w(picked ? PICKED_W : CARD_W).h(picked ? PICKED_H : CARD_H).transition("width", GROW).transition("height", GROW).p(12).gap(6).overflow_hidden().rounded(RADIUS).border(picked ? 2 : 1).border_color(picked ? t.accent : t.border).bg(picked ? t.raised : t.popover).cursor_pointer().on_click(() => ui.choose(index)).child(div2().truncate().text_size(TEXT()).text_color(picked ? t.foreground : t.muted).child(card.label)).child(div2().truncate().text_size(SMALL()).text_color(t.dim).child(card.machine)).child(counts(t, card)).when(card.latest !== null, (el) => el.child(div2().truncate().text_size(SMALL()).text_color(t.muted).child(card.latest ?? ""))).when(card.reply !== null, (el) => el.child(div2().flex_1().min_h(0).overflow_hidden().text_size(SMALL()).text_color(t.dim).child(card.reply ?? "")));
};
var switcherView = (t, ui) => div2().id("vibest-switcher").relative().size_full().overflow_hidden().track_focus(ui.handle).on_key_down((e, cx) => ui.keyDown(e, cx)).on_key_up((e) => ui.release(e.modifiers)).on_modifiers_changed((e) => ui.release(e.modifiers)).on_window_mouse_move((e) => ui.release(e.modifiers)).on_size_change((size, cx) => ui.resize(size.width, cx)).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).when(ui.shown, (el) => el.child(h_flex().absolute().top(0).bottom(0).left(rowLeft(ui.width, ui.pick)).transition("left", SLIDE).gap(GAP).items_center().children(ui.cards.map((card, index) => cardView(t, ui, card, index)))));

// src/mods/vibest-switcher/index.ts
var SHOW_AFTER_MS = 300;
var given = () => props() ?? {};

class Switcher extends View {
  handle;
  cards;
  pick;
  steps;
  width;
  done;
  shown;
  windowWasActive;
  leftWindow;
  init(_props, cx) {
    const feed = new SharedVibestState;
    const opened = given();
    const groups = projectGroups(feed.state);
    this.handle = cx.focus_handle();
    this.cards = switcherCards(groups, spaces3().filter((s) => !isProjectSpace(s.id)), [...viewState.recentPlaces.get(), ...viewState.recentProjects.get()], feed.replies);
    this.pick = firstPick(this.cards.map((card) => card.key), currentPlace(groups), opened.back === true);
    this.steps = switcherSteps();
    this.width = window.viewport_size().width;
    this.done = false;
    this.shown = false;
    this.windowWasActive = false;
    this.leftWindow = false;
    if (checking())
      return;
    this.handle.focus();
    cx.timer.after(SHOW_AFTER_MS, (later) => this.show(later));
    cx.timer.after(32, (later) => this.releaseIfUnfocused(later));
  }
  close() {
    if (this.done)
      return;
    this.done = true;
    switcherClosed(null);
  }
  releaseIfUnfocused(cx) {
    if (this.done)
      return;
    this.apply(true);
    if (!this.done)
      cx.timer.after(32, (later) => this.releaseIfUnfocused(later));
  }
  apply(control) {
    const active = window.is_window_active();
    const action = releaseAction(control, active, this.windowWasActive, this.leftWindow);
    if (active)
      this.windowWasActive = true;
    if (action === "dismiss") {
      this.leftWindow = true;
      this.finish(false);
    } else if (action === "commit")
      this.finish(true);
  }
  finish(open) {
    if (this.done)
      return;
    this.done = true;
    switcherClosed(open ? this.cards[this.pick]?.key ?? null : null);
    const overlay = given().overlay;
    if (overlay)
      closeOverlay(overlay);
  }
  choose(index) {
    this.pick = index;
    this.finish(true);
  }
  show(cx) {
    this.shown = true;
    cx.notify();
  }
  step(by, cx) {
    this.pick = stepPick(this.pick, this.cards.length, by);
    this.show(cx);
  }
  keyDown(e, cx) {
    if (e.key === "escape")
      return this.finish(false);
    if (e.key === "enter")
      return this.finish(true);
    if (e.key === "tab")
      this.step(e.modifiers.shift ? -1 : 1, cx);
  }
  release(held) {
    this.apply(held.control);
  }
  resize(width, cx) {
    if (width === this.width)
      return;
    this.width = width;
    cx.notify();
  }
  followSteps() {
    const steps = switcherSteps();
    if (steps === this.steps)
      return;
    this.pick = stepPick(this.pick, this.cards.length, steps - this.steps);
    this.steps = steps;
    this.shown = true;
  }
  render() {
    this.followSteps();
    return switcherView(themeColors(), this);
  }
}
export {
  Switcher as default
};
