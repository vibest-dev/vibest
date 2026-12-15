// src/mods/vibest-space-tabs/index.ts
import { ScrollHandle } from "gpui-base";
import { View } from "gpui-kit";
import { checking, panes as panes2, run as run5, spaces as spaces4, window as window3 } from "herdr";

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

// src/shared/vibest-model.ts
var sessionKey = ({ environmentId, sessionId }) => `${environmentId}:${sessionId}`;
var sameSession = (a, b) => a.environmentId === b.environmentId && a.sessionId === b.sessionId;
var NOT_CONNECTED = "Not connected to vibest";
var MODS_OUTDATED = "The vibest mods need updating to match vibest";
var REFUSED = "vibest refused the connection";
var CANNOT_WATCH = new Set([NOT_CONNECTED, MODS_OUTDATED, REFUSED]);
var refusalNote = (tag) => tag === "ProtocolRejected" ? MODS_OUTDATED : REFUSED;
var runningInHc = (s) => s.session.terminal?.runtime === "hc";
var hcMachine = (environment) => environment.here?.find((item) => item.runtime === "hc")?.as;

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

// src/shared/layout-tree.ts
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
var isProjectSpace = (id) => local(id).startsWith(TAB_PREFIX);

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
var PENDING_LAUNCH_KEY = SIGNAL.pendingLaunch;
var START = SIGNAL.starting;
var MAIN = "main";
var startRequest = () => {
  const value = shared6(START);
  if (!value)
    return null;
  const request = JSON.parse(String(value));
  return request;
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

// src/shared/thread-title.ts
var leading2 = (s) => s.replace(/^[^\p{L}\p{N}]+/u, "").trim();
var looksLikePath = (s) => /^[~/]|^[A-Za-z]:\\/.test(s) || s.includes("@");
var threadTitle = (tab, tabPanes) => {
  if (tab.named)
    return tab.name;
  const lead = tabPanes.find((p) => p.program?.agent) ?? tabPanes.find((p) => p.terminal) ?? tabPanes[0];
  const raw = (lead?.title ?? "").trim();
  const live = leading2(raw);
  if (live && live !== lead?.terminal && !looksLikePath(raw) && live.toLowerCase() !== lead?.program?.key)
    return live;
  return lead?.program?.agent ? lead.program.name : `Terminal ${tab.index}`;
};

// src/mods/vibest-space-tabs/space-tabs-state.ts
var spaceTabsState = (spaces, panes) => {
  const space = spaces.find((s) => s.active && !isProjectSpace(s.id));
  if (!space)
    return { spaceId: null, tabs: [] };
  return {
    spaceId: space.id,
    tabs: space.tabs.map((tab) => ({
      key: `space-tab:${tab.id}`,
      tabId: tab.id,
      title: threadTitle(tab, panes.filter((p) => p.tab === tab.id)),
      status: tab.status,
      active: tab.active
    }))
  };
};

// src/mods/vibest-space-tabs/view.ts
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

// src/mods/vibest-space-tabs/view.ts
var TAB_HEIGHT = 28;
var TAB_WIDTH = 152;
var BUTTON2 = 28;
var DOT = 8;
var CLOSE_SIZE = 16;
var DRAG_MIN_W = 24;
var closeButton = (t, id, onClose) => div3().id(id).size(CLOSE_SIZE).flex_none().flex().items_center().justify_center().rounded(RADIUS_SMALL).text_color(t.dim).hover((s) => s.bg(t.border).text_color(t.foreground)).cursor_pointer().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => {
  cx.stop_propagation();
  onClose();
}).child(svg2(icon("x")).size(SMALL_ICON));
var trailingSlot = (t, tab, index, hovered, ui) => {
  if (hovered)
    return closeButton(t, `space-tab-x-${index}`, () => ui.close(tab));
  if (tab.status === "working" || tab.status === "blocked" || tab.status === "done") {
    return h_flex().size(CLOSE_SIZE).flex_none().items_center().justify_center().child(div3().size(DOT).flex_none().rounded_full().bg(t[tab.status] ?? t.foreground));
  }
  if (tab.active)
    return closeButton(t, `space-tab-x-${index}`, () => ui.close(tab));
  return div3().size(CLOSE_SIZE).flex_none();
};
var tabElement = (t, tab, index, ui) => h_flex().id(`space-tab-${index}`).w(TAB_WIDTH).flex_none().h(TAB_HEIGHT).pl(8).pr(4).gap(6).items_center().map((el) => cardTab(t, el, tab.active)).cursor_pointer().tooltip(tab.title).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_mouse_down("right", (_e, cx) => {
  cx.stop_propagation();
  ui.menu(tab);
}).on_click(() => ui.select(tab)).on_hover(ui.hover(tab.key)).child(div3().flex_1().min_w(0).truncate().child(tab.title)).child(trailingSlot(t, tab, index, ui.hovered === tab.key, ui));
var addButton = (t, onAdd) => h_flex().id("space-new-tab").size(TAB_HEIGHT).flex_none().items_center().justify_center().rounded(RADIUS).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => {
  cx.stop_propagation();
  onAdd();
}).child(svg2(icon("plus")).size(16));
var spaceTabsView = (t, state, win, ui) => h_flex().size_full().min_w(0).pl(win.inset > 0 ? win.inset : EDGE).pr(EDGE).pt(win.pad).gap(4).items_center().bg(t.background).text_size(TEXT()).when(win.sidebarHidden, (el) => el.child(iconButton(t, "space-toggle-sidebar", "mods/vibest-space-tabs/panel-left-open.svg", () => run4("layout.toggle", { id: "sidebar" }), { size: BUTTON2 }))).when(state.tabs.length > 0, (el) => el.child(h_flex().id("space-tabs").flex_initial().min_w(0).h(TAB_HEIGHT).gap(4).items_center().overflow_x_scroll().track_scroll(ui.scroll).on_size_change((_size, cx) => ui.reveal(cx)).children(state.tabs.map((tab, i) => tabElement(t, tab, i, ui))))).when(state.spaceId !== null, (el) => el.child(addButton(t, () => ui.add()))).child(div3().flex_1().min_w(DRAG_MIN_W).h_full()).when(win.buttons, (el) => el.child(iconButton(t, "space-minimize", "minus", () => run4("window.minimize"), { size: BUTTON2 })).child(iconButton(t, "space-maximize", "square", () => run4("window.maximize"), { size: BUTTON2 })).child(iconButton(t, "space-close-window", "x", () => run4("window.close"), { size: BUTTON2 })));

// src/mods/vibest-space-tabs/index.ts
class SpaceTabs extends View {
  hovered = null;
  scroll;
  selectedIndex = -1;
  watch;
  init(_props, cx) {
    this.hovered = null;
    this.scroll = ScrollHandle.new();
    this.selectedIndex = -1;
    this.watch = new WatchOwner;
    if (!checking())
      this.watch.start(cx);
  }
  close() {
    this.watch.release();
  }
  render() {
    if (!checking()) {
      followView();
    }
    const tree = liveLayout();
    const state = spaceTabsState(spaces4(), panes2());
    const active = state.tabs.findIndex((tab) => tab.active);
    if (active !== this.selectedIndex) {
      this.selectedIndex = active;
      if (active >= 0)
        this.scroll.scroll_to_item(active);
    }
    const sidebarHidden = Boolean(findNode(tree, "sidebar")?.hidden);
    const ui = {
      hovered: this.hovered,
      scroll: this.scroll,
      reveal: (cx) => {
        if (this.selectedIndex >= 0) {
          this.scroll.scroll_to_item(this.selectedIndex);
          cx.notify();
        }
      },
      hover: (key) => (on, cx) => {
        if (on)
          this.hovered = key;
        else if (this.hovered === key)
          this.hovered = null;
        cx.notify();
      },
      select: (tab) => {
        showTabs();
        run5("tab.select", { id: tab.tabId });
      },
      close: (tab) => run5("tab.close", { id: tab.tabId }),
      menu: (tab) => openTopbarTabContextMenu({ kind: "space-tab", tabId: tab.tabId, spaceId: state.spaceId ?? "" }, state.tabs.length),
      add: () => openSpaceNewMenu("pointer")
    };
    return spaceTabsView(themeColors(), state, {
      inset: lightsShown() && sidebarHidden ? LIGHTS_INSET - CARD_BORDER : 0,
      buttons: Boolean(window3()?.buttons),
      pad: BAR_TOP - EDGE - CARD_BORDER,
      sidebarHidden
    }, ui);
  }
}
export {
  SpaceTabs as default
};
