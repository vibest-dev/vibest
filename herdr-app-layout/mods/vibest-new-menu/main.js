// src/mods/vibest-new-menu/index.ts
import { h_flex, v_flex } from "gpui-base";
import { div as div3, image, svg as svg2, View } from "gpui-kit";
import { checking, closeOverlay, knownAgents, openOverlay as openOverlay2, panes as panes2, props, run as run3, setShared as setShared7, shared as shared7, spaces as spaces3 } from "herdr";

// src/shared/vibest-model.ts
var sessionKey = ({ environmentId, sessionId }) => `${environmentId}:${sessionId}`;
var NOT_CONNECTED = "Not connected to vibest";
var MODS_OUTDATED = "The vibest mods need updating to match vibest";
var REFUSED = "vibest refused the connection";
var CANNOT_WATCH = new Set([NOT_CONNECTED, MODS_OUTDATED, REFUSED]);
var cannotWatch = (note) => CANNOT_WATCH.has(note);

// src/shared/harness-list.ts
var reachable = (state, environmentId) => environmentId === state.localEnvironmentId || state.environments.some((m) => m.environmentId === environmentId && m.status === "connected");
var harnessView = (state, lists, environmentId) => {
  const list = lists.find((each) => each.environmentId === environmentId);
  if (list !== undefined)
    return { harnesses: list.harnesses, loading: false, failed: false };
  const failed = cannotWatch(state.note) || !reachable(state, environmentId);
  return { harnesses: [], loading: !failed, failed };
};
var PROBLEMS = {
  available: "",
  missing: "Not installed",
  outdated: "Needs an update",
  setup: "Needs setup",
  plugin: "Plugin isn't working"
};
var harnessProblem = (availability) => PROBLEMS[availability];

// src/shared/icon-button.ts
import { div, svg } from "gpui-kit";

// src/shared/tokens.ts
var RADIUS = 8;
var CLEAR = "#00000000";

// src/shared/icon-button.ts
var SMALL_ICON = 14;
var icon = (name) => name.endsWith(".svg") ? name : `mods/workspace-chrome/${name}.svg`;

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
var CACHE = {
  newMenuAgents: "vibest.environment.new-menu.agents"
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

// src/shared/session-ui.ts
import { div as div2 } from "gpui-kit";
import { hc, notify, openOverlay, panes, run as run2, setShared as setShared6, shared as shared6, spaces as spaces2 } from "herdr";

// src/shared/live-layout.ts
import { layout, window } from "herdr";

// src/shared/panel-focus.ts
import { setShared as setShared2, shared as shared2 } from "herdr";
var FOCUS_KEY = SIGNAL.panelFocus;
var CLOSED_AT_KEY = SIGNAL.panelClosedAt;

// src/shared/panel-tabs.ts
import { run, setShared as setShared3, shared as shared3 } from "herdr";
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
var launch = async (projectId, payload, environmentId) => {
  const result = await call("session.launch", { payload, environmentId, projectId });
  return result === null ? null : { environmentId, sessionId: result.sessionId };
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
var RECENT_KEEP = 8;
var PENDING_LAUNCH_KEY = SIGNAL.pendingLaunch;
var PENDING_LAUNCH_MS = 30000;
var START = SIGNAL.starting;
var STOPPED = SIGNAL.stoppedShown;
var rememberPlace = (key) => {
  const places = viewState.recentPlaces.get();
  if (places[0] !== key)
    viewState.recentPlaces.set([key, ...places.filter((k) => k !== key)].slice(0, RECENT_KEEP));
};
var remember = (key) => {
  viewState.recentProjects.set([key, ...viewState.recentProjects.get().filter((k) => k !== key)].slice(0, RECENT_KEEP));
  rememberPlace(key);
};
var launchProjectAgent = async (projectKey, place, harness) => {
  remember(projectKey);
  const launched = await launch(place.projectId, { harness, runtime: "hc", focus: false, harnessSession: "new" }, place.environmentId);
  if (launched !== null) {
    const next = { projectKey, ...launched, until: Date.now() + PENDING_LAUNCH_MS };
    setShared6(PENDING_LAUNCH_KEY, JSON.stringify(next));
  }
};
var requestNewAgent = (cx, projectKey, place, harness) => {
  cx.spawn(async () => {
    await launchProjectAgent(projectKey, place, harness).catch(() => {
      notify({ title: `Couldn't start ${harness}`, level: "error" });
    });
  }, { owner: null });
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

// src/mods/vibest-new-menu/menu-data.ts
var menuHarnessRows = (harnesses, known) => {
  let shortcut = 0;
  return harnesses.map((harness) => {
    const visual = harnessVisual(harness.id, known);
    const problem = harnessProblem(harness.availability);
    const enabled = problem === "";
    if (enabled)
      shortcut += 1;
    return {
      harness: harness.id,
      label: visual.label || harness.id,
      icon: visual.icon,
      tint: visual.tint,
      enabled,
      hint: enabled ? shortcut <= 9 ? String(shortcut) : "" : problem
    };
  });
};
var spaceAgentRows = (known, failed) => {
  const installed = known.filter((agent) => agent.installed);
  const chosen = failed ? installed : [...installed, ...known.filter((agent) => !agent.installed).slice(0, 2)];
  let shortcut = 0;
  return chosen.map((agent) => {
    if (agent.installed)
      shortcut += 1;
    const hasIcon = agent.icon !== null && agent.icon !== "";
    return {
      key: agent.key,
      label: agent.name,
      icon: hasIcon ? agent.icon : "icons/agent.svg",
      tint: hasIcon ? agent.tint : true,
      enabled: agent.installed,
      hint: agent.installed ? shortcut <= 9 ? String(shortcut) : "" : "not installed",
      argv: agent.run
    };
  });
};
var nextMenuHover = (ids, current, direction) => {
  if (ids.length === 0)
    return null;
  const index = current === null ? -1 : ids.indexOf(current);
  if (index === -1)
    return direction === "down" ? ids[0] ?? null : ids.at(-1) ?? null;
  const next = (index + (direction === "down" ? 1 : ids.length - 1)) % ids.length;
  return ids[next] ?? null;
};
var MENU_MAX_HEIGHT = 540;
var menuHeight = (rowCount, hasMachinePicker) => {
  const base = 14 + 24 + (hasMachinePicker ? 45 : 0);
  const list = Math.max(1, rowCount) * 31;
  return Math.min(MENU_MAX_HEIGHT, base + list);
};
var spaceMenuHeight = (rowCount) => {
  const base = 14 + 31 + 28 + 11 + 93;
  const list = Math.max(1, rowCount) * 31;
  return Math.min(MENU_MAX_HEIGHT, base + list);
};

// src/mods/vibest-new-menu/index.ts
var AGENT_CACHE = CACHE.newMenuAgents;
var ROW_H = 31;
var readAgentCache = () => {
  const raw = shared7(AGENT_CACHE);
  if (!raw)
    return {};
  try {
    const parsed = JSON.parse(String(raw));
    return parsed ?? {};
  } catch {
    return {};
  }
};
var writeAgentCache = (key, list) => {
  const next = { ...readAgentCache(), [key]: list };
  setShared7(AGENT_CACHE, JSON.stringify(next));
};

class VibestNewMenu extends View {
  handle;
  environmentId;
  hovered;
  feed;
  known;
  loading;
  error;
  loadedKey;
  cx;
  init(_props, cx) {
    const menuProps = this.menuProps();
    const spaceMode = this.isSpaceMode();
    const activeSpace = spaceMode ? spaces3().find((s) => s.active) : undefined;
    this.handle = cx.focus_handle();
    this.environmentId = menuProps.environmentId ?? menuProps.places?.[0]?.environmentId ?? null;
    this.hovered = null;
    this.feed = new SharedVibestState;
    this.known = [];
    this.loading = false;
    this.error = "";
    this.loadedKey = null;
    this.cx = cx;
    if (checking())
      return;
    this.handle.focus();
    this.load(spaceMode ? activeSpace?.machine ?? null : this.activePlace()?.machine);
  }
  menuProps() {
    const raw = props();
    return raw ?? {};
  }
  isSpaceMode() {
    const menuProps = this.menuProps();
    return menuProps.mode === "space" || !menuProps.projectKey;
  }
  activePlace() {
    const places = this.menuProps().places ?? [];
    return places.find((p) => p.environmentId === this.environmentId) ?? null;
  }
  load(machine) {
    const key = this.environmentId ?? `space:${machine ?? ""}`;
    this.loadedKey = key;
    this.known = readAgentCache()[key] ?? [];
    if (machine === undefined)
      return;
    this.loading = this.known.length === 0;
    this.error = "";
    this.cx.spawn(async (task) => {
      try {
        const agents = await knownAgents({ on: machine });
        if (this.loadedKey !== key)
          return;
        this.known = agents;
        this.loading = false;
        this.error = "";
        writeAgentCache(key, agents);
      } catch {
        if (this.loadedKey !== key)
          return;
        this.loading = false;
        this.error = "Could not check installed agents";
      }
      task.notify();
    });
  }
  close() {
    const overlay = this.menuProps().overlay;
    if (overlay)
      closeOverlay(overlay);
  }
  startAgent(harness) {
    const menuProps = this.menuProps();
    const place = this.activePlace();
    if (menuProps.projectKey && place)
      requestNewAgent(this.cx, menuProps.projectKey, place, harness);
    this.close();
  }
  startSpaceTerminal(spaceId) {
    this.close();
    run3("tab.new", { space: spaceId });
  }
  startSpaceAgent(spaceId, name, argv) {
    this.close();
    run3("tab.new", { name, space: spaceId, argv: [...argv] });
  }
  startNewSpace() {
    this.close();
    run3("space.new");
  }
  openWorktreeDialog(action, spaceId) {
    const folder = panes2().find((p) => p.focused)?.cwd;
    this.close();
    openOverlay2({
      mod: "worktree",
      kind: "dialog",
      width: action === "new" ? 460 : 560,
      height: action === "new" ? 280 : 480,
      props: { space: spaceId, folder, action }
    });
  }
  pickPlace(place, cx) {
    if (this.environmentId === place.environmentId)
      return;
    this.environmentId = place.environmentId;
    this.hovered = null;
    this.load(place.machine);
    cx.notify();
  }
  hover(id) {
    return (on, cx) => {
      if (on) {
        if (this.hovered === id)
          return;
        this.hovered = id;
        cx.notify();
        return;
      }
      if (this.hovered !== id)
        return;
      this.hovered = null;
      cx.notify();
    };
  }
  handleKey(e, cx, items, onTerminal, shortcuts) {
    if (e.key === "escape") {
      this.close();
      return;
    }
    if (e.modifiers.control || e.modifiers.platform || e.modifiers.alt)
      return;
    if (e.key === "down" || e.key === "up") {
      this.hovered = nextMenuHover(items.map((item) => item.id), this.hovered, e.key);
      cx.notify();
      return;
    }
    if (e.key === "enter") {
      const selected = this.hovered ? items.find((item) => item.id === this.hovered) : items[0];
      selected?.trigger();
      return;
    }
    if (onTerminal !== null && (e.key === "t" || e.key === "T")) {
      onTerminal();
      return;
    }
    if (/^[1-9]$/.test(e.key)) {
      const trigger = shortcuts[Number(e.key) - 1];
      trigger?.();
    }
  }
  row(t, id, lead, name, action, hint = "", enabled = true) {
    const hoverBg = t.border;
    const active = enabled && this.hovered === id;
    return h_flex().id(id).h(ROW_H).px(9).gap(10).rounded(RADIUS).items_center().flex_none().text_color(enabled ? t.foreground : t.dim).when(active, (el) => el.bg(hoverBg)).when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(hoverBg)).on_hover(this.hover(id))).on_click((_e, cx) => {
      if (enabled)
        action(cx);
    }).child(lead).child(div3().flex_1().min_w(0).truncate().child(name)).when(hint !== "", (el) => el.child(div3().flex_none().max_w(128).truncate().text_size(SMALL()).text_color(t.dim).child(hint)));
  }
  machineBar(t, places) {
    const hoverBg = t.border;
    return h_flex().id("new-menu-machines").h(30).p(2).mb(4).gap(2).rounded(RADIUS).bg(t.chrome).border(1).border_color(t.border).flex_none().items_center().children(places.map((place) => {
      const id = `new-menu-environment-${place.environmentId}`;
      const active = place.environmentId === this.environmentId;
      const hovered = !active && this.hovered === id;
      return h_flex().id(id).flex_1().min_w(0).h_full().px(6).gap(6).rounded(RADIUS).items_center().justify_center().border(1).border_color(active ? t.border : CLEAR).when(active, (el) => el.bg(t.selected).text_color(t.foreground)).when(!active && hovered, (el) => el.bg(hoverBg).text_color(t.foreground)).when(!active && !hovered, (el) => el.text_color(t.muted)).when(!active, (el) => el.hover((s) => s.bg(hoverBg).text_color(t.foreground)).on_hover(this.hover(id))).cursor_pointer().on_click((_e, cx) => this.pickPlace(place, cx)).child(svg2(machineIcon(place.machine === undefined ? place.environmentId : place.machine)).size(SMALL_ICON).flex_none().text_color(active || hovered ? t.foreground : t.dim)).child(div3().min_w(0).truncate().text_size(SMALL()).child(place.label ?? "Local"));
    }));
  }
  renderSpace(t) {
    const space = spaces3().find((s) => s.active);
    const spaceId = space?.id;
    const hasSpace = Boolean(space);
    const rows = spaceAgentRows(this.known, this.error !== "");
    const installed = rows.filter((r) => r.enabled);
    const statusLine = this.error || (this.loading && rows.length === 0 ? "Checking installed agents…" : "");
    const height = spaceMenuHeight(rows.length + (statusLine ? 1 : 0));
    const items = [
      { id: "new-menu-terminal", trigger: () => this.startSpaceTerminal(spaceId) },
      ...installed.map((row) => ({
        id: `new-menu-agent-${row.key}`,
        trigger: () => this.startSpaceAgent(spaceId, row.label, row.argv)
      })),
      { id: "new-menu-space", trigger: () => this.startNewSpace() },
      ...hasSpace ? [
        { id: "new-menu-worktree-new", trigger: () => this.openWorktreeDialog("new", spaceId) },
        { id: "new-menu-worktree-open", trigger: () => this.openWorktreeDialog("open", spaceId) }
      ] : []
    ];
    const shortcuts = installed.map((row) => () => this.startSpaceAgent(spaceId, row.label, row.argv));
    return v_flex().id("vibest-new-menu").min_h(0).w_full().h(height).bg(t.popover).p(5).text_size(TEXT()).track_focus(this.handle).on_key_down((e, cx) => this.handleKey(e, cx, items, () => this.startSpaceTerminal(spaceId), shortcuts)).child(this.row(t, "new-menu-terminal", svg2("icons/shell.svg").size(16).flex_none().text_color(t.foreground), "Terminal", () => this.startSpaceTerminal(spaceId), "T")).child(div3().px(9).pt(8).pb(4).text_size(SMALL()).text_color(t.dim).child("Start an agent")).child(v_flex().id("new-menu-agents").flex_1().min_h(0).overflow_y_scrollbar().children(rows.map((row) => this.row(t, `new-menu-agent-${row.key}`, row.tint ? svg2(row.icon).size(16).flex_none().text_color(row.enabled ? t.foreground : t.dim) : image(row.icon).size(16).flex_none(), row.label, () => this.startSpaceAgent(spaceId, row.label, row.argv), row.hint, row.enabled))).when(statusLine !== "", (el) => el.child(div3().px(9).py(6).text_size(SMALL()).text_color(this.error ? t.blocked : t.dim).child(statusLine)))).child(div3().h(1).mx(4).my(5).bg(t.border)).child(this.row(t, "new-menu-space", div3().w(16).flex_none().text_center().text_color(t.foreground).child("+"), "New space", () => this.startNewSpace())).child(this.row(t, "new-menu-worktree-new", svg2("mods/workspace-chrome/branch.svg").size(16).flex_none().text_color(hasSpace ? t.foreground : t.dim), "New worktree…", () => this.openWorktreeDialog("new", spaceId), "", hasSpace)).child(this.row(t, "new-menu-worktree-open", svg2("mods/workspace-chrome/branch.svg").size(16).flex_none().text_color(hasSpace ? t.foreground : t.dim), "Open worktree…", () => this.openWorktreeDialog("open", spaceId), "", hasSpace));
  }
  render() {
    const t = themeColors();
    if (this.isSpaceMode())
      return this.renderSpace(t);
    const places = this.menuProps().places ?? [];
    const hasMachinePicker = places.length > 1;
    const listed = harnessView(this.feed.state, this.feed.harnesses, this.environmentId);
    const rows = menuHarnessRows(listed.harnesses, this.known);
    const usable = rows.filter((r) => r.enabled);
    let statusLine = listed.failed ? "Couldn't load harnesses" : "";
    if (statusLine === "") {
      if (listed.loading)
        statusLine = "Checking harnesses…";
      else if (rows.length === 0)
        statusLine = "No harnesses found";
    }
    const height = menuHeight(rows.length + (statusLine ? 1 : 0), hasMachinePicker);
    const items = usable.map((row) => ({
      id: `new-menu-harness-${row.harness}`,
      trigger: () => this.startAgent(row.harness)
    }));
    const shortcuts = usable.map((row) => () => this.startAgent(row.harness));
    return v_flex().id("vibest-new-menu").min_h(0).w_full().h(height).bg(t.popover).p(5).text_size(TEXT()).track_focus(this.handle).on_key_down((e, cx) => this.handleKey(e, cx, items, null, shortcuts)).when(hasMachinePicker, (el) => el.child(this.machineBar(t, places)).child(div3().h(1).mx(4).my(5).bg(t.border))).child(div3().px(9).pt(4).pb(4).text_size(SMALL()).text_color(t.dim).child("Start an agent")).child(v_flex().id("new-menu-agents").flex_1().min_h(0).overflow_y_scrollbar().children(rows.map((row) => this.row(t, `new-menu-harness-${row.harness}`, row.tint ? svg2(row.icon).size(16).flex_none().text_color(row.enabled ? t.foreground : t.dim) : image(row.icon).size(16).flex_none(), row.label, () => this.startAgent(row.harness), row.hint, row.enabled))).when(statusLine !== "", (el) => el.child(div3().px(9).py(6).text_size(SMALL()).text_color(listed.failed ? t.blocked : t.dim).child(statusLine))));
  }
}
export {
  VibestNewMenu as default
};
