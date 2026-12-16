// src/mods/vibest-feed/index.ts
import { InputState, TextareaState } from "gpui-base";
import { View } from "gpui-kit";
import { checking } from "herdr";

// ../../packages/schema/src/text.ts
var MARK = "…";
var clusterStart = (text, index) => new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text.slice(0, index + 2)).containing(index)?.index ?? index;
var cut = (text, max, mark = MARK) => text.length <= max ? text : `${text.slice(0, clusterStart(text, Math.max(0, max - mark.length)))}${mark}`;

// src/shared/composer.ts
var LONG_LINE = 80;
var withTokens = (content, shown) => [...content.tokens].sort((a, b) => b.range.start - a.range.start).reduce((text, each) => text.slice(0, each.range.start) + shown(each.token) + text.slice(each.range.end), content.text);
var shownText = (content) => withTokens(content, (token) => token.label ?? token.text);
var sentText = (content, carried) => withTokens(content, (token) => carried[token.id] ?? token.text);
var composerTall = (text) => text.includes(`
`) || text.length > LONG_LINE;
var quoteBlock = (quoted) => quoted.trim().split(`
`).map((line) => line.trim() === "" ? ">" : `> ${line}`).join(`
`);
var addQuote = (quotes, quoted) => {
  const text = quoted.trim();
  return text === "" || quotes.includes(text) ? [...quotes] : [...quotes, text];
};
var messageWithQuotes = (quotes, text) => [...quotes.map(quoteBlock), text.trim()].filter((part) => part !== "").join(`

`);
var composerEmpty = (typed, quotes) => typed.trim() === "" && quotes.length === 0;
var LABEL_LENGTH = 40;
var inlineQuote = (selected) => {
  const flat = selected.replaceAll(/[\s\p{Cc}]+/gu, " ").trim();
  return {
    text: `"${flat}"`,
    label: cut(flat, LABEL_LENGTH + 1)
  };
};
var tokenSpacing = (text, start, end) => ({
  before: start === 0 || /\s/.test(text.charAt(start - 1)) ? "" : " ",
  after: /\s/.test(text.charAt(end)) ? "" : " "
});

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
var replySelectionItems = (text) => [
  { kind: "action", id: "quote-reply", label: "Quote in reply", action: { kind: "quote-reply", text } }
];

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

// src/shared/live-layout.ts
import { layout, window } from "herdr";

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
var addTurnReply = (replies, next) => replies.some((r) => r.id === next.id) ? [...replies] : [...replies, next].sort((a, b) => a.created - b.created);

class FollowedReplies {
  replies = [];
  following = null;
  failed = false;
  seq = 0;
  run = 0;
  follow(ref) {
    if (ref === this.following || ref && this.following && sameSession(ref, this.following))
      return null;
    this.run += 1;
    this.following = ref;
    this.replies = [];
    this.failed = false;
    this.seq = 0;
    return ref === null ? null : { sessionId: ref.sessionId, environmentId: ref.environmentId, run: this.run };
  }
  isLive(run) {
    return run.run === this.run;
  }
  take(run, events) {
    if (!this.isLive(run))
      return false;
    const found = events.flatMap((event) => {
      const reply = turnReplyOf(event);
      return reply === null ? [] : [reply];
    });
    const changed = this.failed || found.length > 0;
    this.failed = false;
    this.seq = events.reduce((seq, event) => Math.max(seq, event.durable.seq), this.seq);
    this.replies = found.reduce(addTurnReply, this.replies);
    return changed;
  }
  fail(run) {
    if (!this.isLive(run) || this.failed)
      return false;
    this.failed = true;
    return true;
  }
}
var markRead = (read, ids, loaded) => {
  const marked = new Set([...read, ...ids]);
  return loaded.filter((id) => marked.has(id));
};
var searchReplies = (replies, query) => {
  const wanted = query.trim().toLowerCase();
  return wanted === "" ? [...replies] : replies.filter((reply) => reply.reply.toLowerCase().includes(wanted));
};
var replyLine = (reply, query) => {
  const wanted = query.trim().toLowerCase();
  const lines = reply.split(`
`).filter((line) => line.trim() !== "");
  const line = (wanted === "" ? undefined : lines.find((each) => each.toLowerCase().includes(wanted))) ?? lines[0] ?? "";
  return line.replaceAll(/[*`#>_]/g, "").trim();
};
var DAY = 24 * 60 * 60000;
var two = (value) => String(value).padStart(2, "0");
var replyTime = (created, now) => {
  const minutes = Math.floor(Math.max(0, now - created) / 60000);
  if (now - created >= DAY) {
    const at = new Date(created);
    const year = at.getFullYear() === new Date(now).getFullYear() ? "" : `${at.getFullYear()}-`;
    return `${year}${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
  }
  if (minutes < 1)
    return "now";
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h`;
};
var feedRows = (replies, read, openRuns) => {
  const rows = [];
  let run = [];
  const flush = () => {
    const [first] = run;
    if (first !== undefined && run.length === 1)
      rows.push({ kind: "reply", reply: first, read: true });
    else if (first !== undefined)
      rows.push({ kind: "read", key: first.id, replies: run, open: openRuns.has(first.id) });
    run = [];
  };
  for (const reply of replies) {
    if (read.has(reply.id)) {
      run.push(reply);
    } else {
      flush();
      rows.push({ kind: "reply", reply, read: false });
    }
  }
  flush();
  return rows;
};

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
var readReplies = (key) => readStore()[key] ?? [];
var markRepliesRead = (key, ids, loaded) => {
  const store = readStore();
  const read = markRead(store[key] ?? [], ids, loaded);
  localStorage.setItem(FEED_READ, JSON.stringify({ ...store, [key]: read }));
  return read;
};

// src/shared/project-tabs-store.ts
var SYNC_KEY = SIGNAL.projectTabsSync;

// src/shared/session-ui.ts
import { div } from "gpui-kit";
import { hc, notify, openOverlay, panes, run as run2, setShared as setShared6, shared as shared6, spaces as spaces2 } from "herdr";

// src/shared/panel-focus.ts
import { setShared as setShared4, shared as shared4 } from "herdr";
var FOCUS_KEY = SIGNAL.panelFocus;
var CLOSED_AT_KEY = SIGNAL.panelClosedAt;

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
var sendMessage = async ({ sessionId, environmentId }, text) => {
  await call("session.send", { params: { sessionId }, payload: { text }, environmentId });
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
class TurnReplies {
  followed = new FollowedReplies;
  live = new SharedVibestState;
  get replies() {
    const ref = this.followed.following;
    return this.live.replies.flatMap((each) => ref && sameSession(each, ref) ? [each.reply] : []).reduce(addTurnReply, [...this.followed.replies]);
  }
  get failed() {
    return this.followed.failed;
  }
  follow(ref, cx) {
    const run = this.followed.follow(ref);
    if (run !== null)
      this.start(run, cx);
  }
  start(run, cx) {
    if (!this.followed.isLive(run))
      return;
    cx.spawn(async (task) => {
      const read = await this.readLog(run, task).then(() => true, () => false);
      if (read)
        return;
      if (this.followed.fail(run))
        task.notify();
      task.timer.after(RETRY_MS, (again) => this.start(run, again));
    });
  }
  async readLog(run, cx) {
    for (;; ) {
      const after = this.followed.seq;
      const page = await call("experimental.session.log", {
        params: { sessionId: run.sessionId },
        environmentId: run.environmentId,
        query: { limit: "500", after: after > 0 ? String(after) : undefined }
      });
      if (page === null || !this.followed.isLive(run))
        return;
      if (this.followed.take(run, page.data))
        cx.notify();
      if (page.cursor.next === undefined)
        return;
    }
  }
}

// src/shared/session-ui.ts
var PENDING_LAUNCH_KEY = SIGNAL.pendingLaunch;
var START = SIGNAL.starting;
var STOPPED = SIGNAL.stoppedShown;
var stoppedRef = () => {
  const value = shared6(STOPPED);
  if (!value)
    return null;
  const ref = JSON.parse(String(value));
  return ref;
};
var stoppedSession = (sessions) => {
  const ref = stoppedRef();
  return ref === null ? null : sessions.find((s) => sameSession(s.session, ref)) ?? null;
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
var openReplySelectionMenu = (text, end) => {
  openContextMenu(replySelectionItems(text), end);
};
var consumeQuoteAction = () => {
  const raw = String(shared7(QUOTE_ACTION_KEY) ?? "");
  if (raw === "")
    return null;
  setShared7(QUOTE_ACTION_KEY, null);
  return raw;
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

// src/mods/vibest-feed/view.ts
import { h_flex as h_flex2, Input, Textarea, TextView, v_flex } from "gpui-base";
import { div as div4, svg as svg3 } from "gpui-kit";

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
var CARD_INSET_ACTION = 4;
var CONTROL_INSET_X = 8;
var TAG_INSET_X = 6;
var SECTION_GAP = 8;
var CARD_STACK_GAP = 4;
var CARD_PART_GAP = 4;
var INLINE_GAP = 8;
var INLINE_GAP_TIGHT = 4;
var ROW_HEIGHT = 24;
var CARD_ROW_HEIGHT = 36;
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
var chevronButton = (shown) => h_flex().size(BUTTON).flex_none().items_center().justify_center().child(chevron(shown));
var foldRow = (t, id, label, open, toggle) => quietSurface(t, h_flex().id(id).flex_none().h(CARD_ROW_HEIGHT).px(CARD_INSET_X)).gap(INLINE_GAP).items_center().text_size(TEXT()).text_color(t.muted).hover((s) => s.text_color(t.foreground)).cursor_pointer().on_click((_e, cx) => toggle(cx)).child(div3().flex_1().min_w(0).truncate().child(label)).child(chevron(open));

// src/mods/vibest-feed/view.ts
var BAND_INSET_Y = SECTION_GAP / 2;
var BODY_INSET_END = CARD_INSET_X - CARD_INSET_ACTION;
var attribute = (text, color) => div4().flex_none().text_size(SMALL()).text_color(color).child(text);
var cardHeader = (t, item, ui, action) => h_flex2().h(BUTTON).gap(INLINE_GAP).items_center().child(attribute(`#${item.number}`, t.dim)).child(attribute(replyTime(item.reply.created, item.now), t.dim)).child(div4().flex_1().min_w(0).truncate().text_size(TEXT()).text_color(t.muted).child(item.shown ? "" : replyLine(item.reply.reply, item.query))).when(item.shown, (el) => el.child(iconButton(t, `reply-quote-${item.reply.id}`, "mods/vibest-feed/quote.svg", (cx) => ui.quote(item.reply, cx)))).child(action);
var cardBody = (t, item, ui) => div4().text_size(TEXT()).text_color(item.unread ? t.foreground : t.muted).child(TextView.markdown(`reply-text-${item.reply.id}`, item.reply.reply).selectable(true).on_selection_change((selection) => ui.select(item.reply.id, selection?.text ?? null, selection?.position ?? null)));
var replyCard = (t, shown) => card(t, v_flex().flex_none(), shown ? "raised" : "quiet").pr(CARD_INSET_ACTION).gap(CARD_PART_GAP);
var unreadReply = (t, item, ui) => replyCard(t, true).child(cardHeader(t, item, ui, iconButton(t, `reply-read-${item.reply.id}`, "check", (cx) => ui.markRead([item.reply.id], cx)))).child(div4().pr(BODY_INSET_END).child(cardBody(t, item, ui)));
var readReply = (t, item, ui) => replyCard(t, item.shown).child(div4().id(`reply-${item.reply.id}`).cursor_pointer().on_click((_e, cx) => ui.toggleOpen(item.reply.id, cx)).child(cardHeader(t, item, ui, chevronButton(item.shown)))).when(item.shown, (el) => el.child(div4().pr(BODY_INSET_END).child(cardBody(t, item, ui))));
var cardOf = (cards, reply, unread) => ({
  reply,
  number: cards.numbers.get(reply.id) ?? 0,
  unread,
  shown: unread || cards.open.has(reply.id),
  query: cards.query,
  now: cards.now
});
var readRun = (t, key, replies, shown, cards, ui) => v_flex().flex_none().gap(CARD_STACK_GAP).child(foldRow(t, `replies-${key}`, `${replies.length} read replies`, shown, (cx) => ui.toggleRun(key, cx))).when(shown, (el) => el.child(v_flex().gap(CARD_STACK_GAP).children(replies.map((reply) => readReply(t, cardOf(cards, reply, false), ui)))));
var row = (t, item, cards, ui) => {
  if (item.kind === "read")
    return readRun(t, item.key, item.replies, item.open, cards, ui);
  return item.read ? readReply(t, cardOf(cards, item.reply, false), ui) : unreadReply(t, cardOf(cards, item.reply, true), ui);
};
var feedItems = (state) => state.query.trim() === "" ? feedRows(state.replies, state.read, state.openRuns) : searchReplies(state.replies, state.query).map((reply) => ({
  kind: "reply",
  reply,
  read: state.read.has(reply.id)
}));
var searchBar = (t, state, ui) => h_flex2().flex_none().h(CARD_ROW_HEIGHT).mx(PANEL_INSET).mt(BAND_INSET_Y).mb(BAND_INSET_Y).pl(CARD_INSET_X).pr(CARD_INSET_ACTION).gap(INLINE_GAP).items_center().rounded(RADIUS).bg(t.hover).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(svg3(icon("search")).size(SMALL_ICON).flex_none().text_color(t.dim)).child(Input.new(ui.search).flex_1().min_w(0).h_full().text_size(TEXT()).text_color(t.foreground)).when(state.query !== "", (el) => el.child(iconButton(t, "feed-search-clear", "x", (cx) => ui.clearSearch(cx))));
var note = (t, text) => div4().px(CARD_INSET_X).py(CARD_INSET_Y).text_size(TEXT()).text_color(t.muted).child(text);
var quoteToken = (t, label, selected) => h_flex2().px(TAG_INSET_X).gap(INLINE_GAP_TIGHT).items_center().rounded(RADIUS_SMALL).bg(selected ? hoverFill(t) : t.hover).text_size(SMALL()).text_color(t.muted).child(svg3("mods/vibest-feed/quote.svg").size(SMALL_ICON).flex_none().text_color(t.dim)).child(label);
var quoteChip = (t, quoted, index, ui) => h_flex2().h(ROW_HEIGHT).pl(CONTROL_INSET_X).gap(INLINE_GAP_TIGHT).items_center().rounded(RADIUS_SMALL).bg(t.hover).child(svg3("mods/vibest-feed/quote.svg").size(SMALL_ICON).flex_none().text_color(t.dim)).child(div4().flex_1().min_w(0).truncate().text_size(SMALL()).text_color(t.muted).child(quoted.replaceAll(/\s+/g, " "))).child(iconButton(t, `feed-quote-remove-${index}`, "x", (cx) => ui.removeQuote(index, cx)));
var composer = (t, ui) => {
  const tall = ui.tall;
  return v_flex().flex_none().px(PANEL_INSET).pt(BAND_INSET_Y).pb(PANEL_INSET).gap(CARD_PART_GAP).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(v_flex().py(CARD_INSET_Y).gap(CARD_PART_GAP).rounded(RADIUS).border(1).border_color(t.border).bg(t.background).when(ui.quotes.length > 0, (el) => el.child(v_flex().pl(CARD_INSET_Y).pr(CARD_INSET_Y).gap(CARD_STACK_GAP).children(ui.quotes.map((quoted, index) => quoteChip(t, quoted, index, ui))))).child(h_flex2().pl(CARD_INSET_X).pr(tall ? 0 : CARD_INSET_Y).gap(tall ? INLINE_GAP_TIGHT : INLINE_GAP).items_end().when(tall, (el) => el.flex_col()).child(h_flex2().min_w(0).min_h(BUTTON).items_center().when(tall, (el) => el.w_full()).when(!tall, (el) => el.flex_1()).child(Textarea.new(ui.input).w_full().text_size(TEXT()).text_color(t.foreground).token((quoted) => quoteToken(t, quoted.token.label ?? quoted.token.text, quoted.selected).h(quoted.line_height)))).child(h_flex2().id("feed-send").size(BUTTON).flex_none().items_center().justify_center().rounded(RADIUS).when(tall, (el) => el.mr(CARD_INSET_Y)).bg(ui.sending ? t.hover : t.foreground).text_color(ui.sending ? t.dim : t.background).when(!ui.sending, (el) => el.cursor_pointer().hover((s) => s.opacity(0.85)).on_click((_e, cx) => ui.send(cx))).child(svg3("mods/vibest-feed/arrow-up.svg").size(ICON))))).when(ui.note !== "", (el) => el.child(div4().px(CARD_INSET_X).text_size(SMALL()).text_color(t.blocked).child(ui.note)));
};
var feedView = (t, state, ui) => {
  const unread = state.replies.filter((reply) => !state.read.has(reply.id));
  const items = feedItems(state);
  const searching = state.query.trim() !== "";
  const cards = {
    numbers: new Map(state.replies.map((reply, index) => [reply.id, index + 1])),
    open: state.open,
    query: state.query,
    now: state.now
  };
  return v_flex().id("feed").size_full().min_h(0).bg(t.background).when(state.here && state.replies.length > 0, (el) => el.child(searchBar(t, state, ui))).child(v_flex().id("feed-replies").flex_1().min_h(0).px(PANEL_INSET).py(BAND_INSET_Y).gap(CARD_STACK_GAP).overflow_y_scrollbar().when(!state.here, (el) => el.child(note(t, "Replies show here for conversations on this machine."))).when(state.here && state.replies.length === 0, (el) => el.child(note(t, state.repliesFailed ? "Couldn't load replies" : "No replies yet."))).when(searching && items.length === 0, (el) => el.child(note(t, "No replies match."))).children(items.map((item) => row(t, item, cards, ui))).when(!searching && unread.length > 1, (el) => el.child(h_flex2().flex_none().justify_end().pt(BAND_INSET_Y).child(div4().id("feed-read-all").px(CONTROL_INSET_X).h(ROW_HEIGHT).flex().items_center().rounded(RADIUS).text_size(SMALL()).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().on_click((_e, cx) => ui.markRead(unread.map((reply) => reply.id), cx)).child(`Mark all ${unread.length} read`))))).when(state.stopped, (el) => el.child(div4().flex_none().px(PANEL_INSET).child(note(t, "This agent stopped. Send a message to resume it.")))).child(composer(t, ui));
};

// src/mods/vibest-feed/index.ts
class Feed extends View {
  feed;
  replies;
  input;
  search;
  query = "";
  open;
  openRuns;
  sending = false;
  tall = false;
  selected = null;
  quotes = [];
  quoteCount = 0;
  carried = {};
  read;
  readKey;
  note = "";
  cx;
  init(_props, cx) {
    this.feed = new SharedVibestState;
    this.replies = new TurnReplies;
    this.open = new Set;
    this.openRuns = new Set;
    this.sending = false;
    this.tall = false;
    this.selected = null;
    this.quotes = [];
    this.quoteCount = 0;
    this.carried = {};
    this.read = new Set;
    this.readKey = null;
    this.note = "";
    this.cx = cx;
    this.input = TextareaState.new({ placeholder: "Reply to this conversation…" });
    this.input.set_auto_grow(1, 6);
    this.input.on("submit", (_e, submitted) => this.send(submitted));
    this.input.on("change", (_e, changed) => {
      if (this.followInput())
        changed.notify();
    });
    this.query = "";
    this.search = InputState.new({ placeholder: "Search replies…" });
    this.search.on("change", (_e, changed) => {
      this.query = this.search.value();
      changed.notify();
    });
  }
  session() {
    const state = this.feed.state;
    return stoppedSession(state.sessions);
  }
  followInput() {
    const tall = composerTall(shownText(this.input.content()));
    const flipped = tall !== this.tall;
    this.tall = tall;
    return flipped;
  }
  readOf(key) {
    if (key !== this.readKey) {
      this.readKey = key;
      this.read = new Set(key === null ? [] : readReplies(key));
    }
    return this.read;
  }
  markRead(ids, cx) {
    const session = this.session();
    if (session !== null) {
      this.readKey = sessionKey(session.session);
      this.read = new Set(markRepliesRead(this.readKey, ids, this.replies.replies.map((reply) => reply.id)));
    }
    for (const id of ids)
      this.open.delete(id);
    cx.notify();
  }
  toggleOpen(id, cx) {
    if (this.open.has(id))
      this.open.delete(id);
    else
      this.open.add(id);
    cx.notify();
  }
  clearSearch(cx) {
    this.search.set_value("");
    this.query = "";
    cx.notify();
  }
  toggleRun(key, cx) {
    if (this.openRuns.has(key))
      this.openRuns.delete(key);
    else
      this.openRuns.add(key);
    cx.notify();
  }
  select(id, text, end) {
    if (text === null) {
      if (this.selected?.id === id)
        this.selected = null;
      return;
    }
    this.selected = { id, text };
    openReplySelectionMenu(text, end);
  }
  insertQuote(text) {
    this.quoteCount += 1;
    const id = `quote-${this.quoteCount}`;
    const quoted = inlineQuote(text);
    const token = { id, text: quoted.label, label: quoted.label };
    this.carried = { ...this.carried, [id]: quoted.text };
    this.cx.timer.after(0, (later) => {
      const range = this.input.selected_range();
      const spacing = tokenSpacing(this.input.value(), range.start, range.end);
      const start = range.start + spacing.before.length;
      const end = start + token.text.length;
      this.input.focus();
      this.input.set_selected_range(range);
      this.input.replace(spacing.before);
      this.input.replace_range_with_token({ start, end: start }, token);
      this.input.set_selected_range({ start: end, end });
      this.input.replace(spacing.after);
      this.followInput();
      later.notify();
    });
  }
  removeQuote(index, cx) {
    this.quotes = this.quotes.filter((_quoted, at) => at !== index);
    cx.notify();
  }
  quote(reply, cx) {
    this.quotes = addQuote(this.quotes, reply.reply);
    this.input.focus();
    cx.notify();
  }
  send(cx) {
    const session = this.session();
    const draft = { content: this.input.content(), quotes: this.quotes, carried: this.carried };
    const message = messageWithQuotes(draft.quotes, sentText(draft.content, draft.carried));
    if (session === null || message === "" || this.sending)
      return;
    this.sending = true;
    this.note = "";
    this.quotes = [];
    this.carried = {};
    cx.notify();
    this.cx.timer.after(0, (cleared) => {
      this.input.set_value("");
      this.followInput();
      cleared.notify();
      cleared.spawn(async (task) => {
        const sent = await sendMessage(session.session, message).then(() => true, () => false);
        if (!sent)
          this.note = "Couldn't send the message";
        if (!sent && composerEmpty(this.input.value(), this.quotes)) {
          this.input.set_value(draft.content);
          this.quotes = draft.quotes;
          this.carried = { ...this.carried, ...draft.carried };
          this.followInput();
        }
        this.sending = false;
        task.notify();
      });
    });
  }
  render() {
    const session = this.session();
    const here = session !== null && session.local;
    if (!checking()) {
      this.replies.follow(here ? session.session : null, this.cx);
      const quoted = consumeQuoteAction();
      if (quoted !== null)
        this.insertQuote(quoted);
    }
    return feedView(themeColors(), {
      replies: this.replies.replies,
      repliesFailed: this.replies.failed,
      read: this.readOf(session === null ? null : sessionKey(session.session)),
      open: this.open,
      openRuns: this.openRuns,
      query: this.query,
      here,
      stopped: session?.session.terminal === null,
      now: Date.now()
    }, this);
  }
}
export {
  Feed as default
};
