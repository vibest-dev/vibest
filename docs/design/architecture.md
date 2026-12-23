# vibest Architecture

What the parts of vibest are, who owns what, and why it was decided so. What a type, a config schema or a command does
is not repeated here: this page links the source, the behaviour in [docs/features](../features/) and the notes beside it
in this folder.

vibest is a **product for one person**, shaped like Claude Projects: a Project holds your
instructions, knowledge, memory, and conversations, and inside it you chat with an **entry session** that hands work
to **subagents**, the CLI agents installed on your machines (Claude Code, Pi, agy, Grok Build, …), running in terminal panes
you can watch and step into (herdr first; the runtime is a port, D14). It is not a workflow framework and not a platform for composing agent engines.

The daily experience, which every part of this document serves:

1. `cd shop && vibest` starts an entry session in the Project (created on first use). `vibest --continue` and
   `vibest --resume <id>` reopen an earlier one; every one of them has the Project's knowledge.
2. You say what you want. The entry session decides how to split it, runs subagents with `vibest run`, and does not
   block: you keep talking while they work in panes beside it, grouped under the Project.
3. A subagent tells the entry session what it found by sending a message when it decides to; the entry session checks it and reports. The reply of an
   execution is not forwarded; vibest itself writes only what the agent cannot say, such as that its execution failed.
4. You can step into any subagent's pane, also after it finished, and keep talking to it. That exchange is an
   execution of the subagent (`vibest result` shows its reply); the entry session hears of it only when the subagent
   sends a message.
5. The entry session always knows every subagent's task, its status and the first line of its latest reply (`vibest ls`;
   `vibest result` gives the whole reply), also after compaction or a restart.
6. When a job needs a fixed flow (plan → implement → review until both sides agree → pull request), the entry session
   runs it with a skill, driving several subagents, with you able to step in at every point.

- It is not a coding agent: it does not own conversations, tools, or models.
- **The agent runtime is a port** (D14): panes, processes, starting an agent, typing into it, reading its screen,
  and optionally mirroring terminals. herdr is the first implementation, not a dependency of the core.
- **Harness adapters** are built in and hold every per-CLI difference (§8). The rest of vibest is harness-neutral.

Reference implementations:

- **OpenCode V2** (`anomalyco/opencode` at `f0944f0`, 2026-10-30): vibest borrows its code architecture, Effect
  patterns, and plugin API, and its split of **domain in the core, implementation and rules in plugins**. It
  does not borrow the coding-agent domain (tool permissions, models and providers, message parts, token accounting,
  compaction, fork, revert) or the vocabulary: the CLI agent owns its conversation.
- **omac** (`iamdin/pi-orchestrator`): the predecessor. Where its implementation is good, vibest copies the code
  and refactors it into vibest's model (D12): protocol, server, delivery, cleanup, integrations, guard.
- The orchestrator survey in `~/ObsidianVault/CLI-Agent-Orchestration-Research/` (§1).

## 0. Fixed decisions

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D1  | The runtime (herdr first) runs panes and processes. What happens inside a CLI agent reaches vibest first through harness integrations (hooks, plugins, extensions); the runtime's state detection and screen reading are the fallback. Per-CLI differences live only in harness adapters.                                                                                                                                                                                                                                                                                                                                                                          |
| D2  | The core defines the domain (schema contracts, lifecycles, execution, and Dispatch, the vibestd component that starts, queues, resumes, delegates to other environments and hands off sessions). Implementations and rules are plugins, builtin by default. "Scheduler" means Automation only.                                                                                                                                                                                                                                                                                                                                                                     |
| D3  | The unit of work is the vibest **session** (`ses_`): one instance of an agent definition, with a stable id and one continuous conversation, started by `vibest run` or bare `vibest` and ended only by `vibest archive`. The harness session underneath it (the carrier) can be replaced with `vibest handoff` while the id and the conversation stay. The core defines no orchestration patterns and no roles. Every session is controlled by the session (or the user) that started it. A flow over several subagents is a skill the entry session follows; there is no workflow engine or program controller. A plugin never starts a session or hands one off. |
| D4  | `vibest` runs inside a Project directory and starts an entry session in the current terminal; `--continue` and `--resume <id>` reopen an earlier one, and a Project may have several. `vibest run` starts subagents, and any session can run it (a terminal that is not a session is refused): a subagent may start its own subagents. A result reaches the creator only when the subagent sends it with `vibest send`.                                                                                                                                                                                                                                            |
| D5  | Plugins follow OpenCode V2: `{ id, effect }` or `{ id, setup }` with Promises.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| D6  | Products are composed per host from shared packages; hosts are fully isolated (no shared vibestd, database, or sessions). The Herdr TUI product comes first; the herdr-core desktop application comes after the base capabilities.                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| D7  | Environment and multi-repository Project dimensions exist from the first commit; one environment and one repository are special cases. Several repositories are composed by copying them into one directory, never by symlinks (Node and other toolchains break on symlinked folders).                                                                                                                                                                                                                                                                                                                                                                             |
| D8  | In scope now: delegation (entry session and subagents); the `pipeline` skill (plan → implement → review → pull request); running sessions in other environments (one owner per session, §12); handing a session off to another harness, provider or model. Other multi-agent flows are added later as skills, without core changes. Out of scope: DynamicWorkflow and any workflow engine, work-item intake, several accounts per CLI (each CLI's own login is its one Subscription for now).                                                                                                                                                                      |
| D9  | Names are spelled out (`repository`, never `repo`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| D10 | vibest keeps a **Subscription** (login and usage limits) per harness, provider and machine where the CLI can report one, and hands the current set to plugins in `session.start.before`, where they can route new sessions ([§9](#9-harness-choice)). After a usage limit the creator agent or the user decides; vibest never switches on its own. vibest does not read a harness token or call a usage API, so a harness that offers no limits keeps an empty list (unknown, not full). Where the readings come from is in [subscriptions.md](subscriptions.md).                                                                                                  |
| D11 | Information comes through the best channel each CLI offers: hooks forward events and results where a CLI has them; an agent's own `vibest send` carries what it decides to say; reading the screen is last.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| D12 | Where omac's implementation is good, vibest copies its code and tests and refactors them instead of designing again.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| D13 | The engine knows one kind of session, described by an agent definition (§1). The code has no branch on one: how agents work together is their prompts, the skills and plugin policy.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| D14 | vibest is not bound to herdr. Core, schema, protocol, server, clients and harness integrations use the [runtime port](runtime-port.md#3-the-interface), not herdr types or SDKs. Core routes by runtime id and treats the [`TerminalTarget`](../../packages/schema/src/terminal.ts) as opaque. Supporting another terminal product requires a plugin, not a core change.                                                                                                                                                                                                                                                                                           |

## 1. A multi-CLI agent engine

vibest is an engine that runs many CLI agents side by side, in terminals you can watch and step into. How those agents
work together is agent definitions, skills and plugins, never a branch in the core.

The survey groups orchestrators by the unit above a single agent. All of them need only "start an agent, prompt
it, see it go idle, read its result, message it"; they differ in that upper unit and in who decides the next
step. vibest gives every type the same engine:

| Type                         | Examples                                                                                | Unit above the agent | In vibest                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------- | -------------------- | ---------------------------------------------------------------------- |
| A. Direct launch             | Paseo, hcom, DMux, Autonomous Harness                                                   | none                 | a root session that starts no others                                   |
| B. Entry session with a team | CAO, OpenRig, Shogun, oh-my-claudecode, ClawTeam, Squad, Paradev MCP, WSP               | a team               | the daily experience above, nested leads included                      |
| C. Work-item driven          | Gas Town, Cyrus, Machinist, Emdash, Orchestrator.inc, Kandev, Cezar                     | issue or card        | out of scope: work-item intake is a plugin or an outside client        |
| D. Workflow / pipeline       | CAO workflows, Prowl, herdr-orch, obra, Fusion, Raven, Cotal Lang, pi-dynamic-workflows | workflow run         | a skill; no engine                                                     |
| E. Message mesh              | hcom, Agmsg, Cotal, Block Buzz, herdr-msg, Concord                                      | channel              | peers: linked sessions that `send` to each other                       |
| F. Racing / best-of-N        | Orca, Uzi, Pragma, Claudexor                                                            | attempt group        | fan-out: one parent runs N sessions and compares; gathering is a skill |

What the engine decides for all of them:

- **One kind of session**, described by an [`AgentDefinition`](../../packages/plugin/src/domain.ts). Definitions come from
  vibest's builtin plugins and the user's [agent files](../features/sessions.md#s60-agents-from-files).
- **One inbox per session** and one delivery path for entry sessions and subagents alike ([delivery](../features/inbox.md)).
- **Management follows the creator, messages follow links.** The nearest living creator manages a session. A session sends
  only along its [links](../features/sessions.md#s67-session-links); the user reaches any unfinished session of the Project.
- **vibest speaks only for an agent that cannot.** Its notices (the harness exited, an execution ended in an error or never
  started, it waits on a permission) go to the nearest living creator. A completed or interrupted execution sends
  nothing, and nothing says an agent went idle.

## 2. Layers

**Packages.** [pnpm-workspace.yaml](../../pnpm-workspace.yaml) lists the pnpm workspaces. Packages under
`packages/<name>` use the name `@vibest/<name>`. Most export `./*` → `./src/*.ts`, so an import names the module
(`@vibest/core/database/database`); `plugin`, `plugin-builtins` and the herdr SDKs export named entries. A module
imports a name from the module that defines it (no re-exports of other modules' names, except a domain facade
re-exporting its own domain, see below).

| Package                                                                           | Role                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `util`                                                                            | Pure leaf Effect utilities; depends only on `effect`.                                                                                                                                                                                  |
| `schema`                                                                          | Browser-safe contracts: branded ids, domain structs and errors, event definitions, the home layout, the config schema and `PROTOCOL`.                                                                                                  |
| `a2ui`                                                                            | The attention ui: the components a ui may use, its compiler, and the generator of `skills/a2ui`.                                                                                                                                       |
| `plugin`                                                                          | The plugin authoring API: the published one (`src/public/`) and the one for builtin plugins (`src/builtin/`).                                                                                                                          |
| `protocol`                                                                        | The single `HttpApi`, caller and peer headers, tagged errors, the OpenAPI contract in `openapi.json`.                                                                                                                                  |
| `client`                                                                          | The Effect `HttpApiClient` with the per-command preflight, and its HTTP connector over the Unix socket.                                                                                                                                |
| `core`                                                                            | The agent engine: persistence and the event log, the Bus, sessions and their executions, the inbox, Dispatch, the plugin host, harness, runtime and agent catalogs.                                                                    |
| `server`                                                                          | vibestd: the handlers, admission, the service graph roots, its two listeners (the Unix socket and TCP), the transport to other environments (over SSH or iroh, with forwarding and the event relay) and the update check.              |
| `plugin-builtins`                                                                 | The builtin plugins in load order: the agent definitions, the guard, the harnesses, the runtimes, runtime choice, agent files and the optional plugins.                                                                                |
| `plugin-idle-stop`, `plugin-report-reminder`                                      | Shipped optional plugins.                                                                                                                                                                                                              |
| `plugin-harnesses`                                                                | The builtin harness plugins: one `HarnessDefinition` per CLI.                                                                                                                                                                          |
| `harness-claude`, `harness-pi`, `harness-agy`, `harness-grok`, `harness-opencode` | What vibest loads inside each CLI: its plugin, extension or hooks.                                                                                                                                                                     |
| `runtime-herdr`, `runtime-herdr-core`, `runtime-rex`                              | The Runtime port on herdr, herdr-core (hc) and Rex.                                                                                                                                                                                    |
| `herdr-sdk`, `herdr-core-sdk`                                                     | Effect clients for the herdr and herdr-core socket APIs.                                                                                                                                                                               |
| `mcp`                                                                             | The MCP client: connections, sign-in and the metadata cache.                                                                                                                                                                           |
| `codemode`                                                                        | The sandbox CodeMode programs run in.                                                                                                                                                                                                  |
| `app-api`, `state`, `ui`                                                          | What the web UI, the phone app and the herdr-app mods are built from: the API client, client state and components.                                                                                                                     |
| `cli`                                                                             | The Bun server binary (`libexec/vibestd`): its entrypoint, `VERSION`, the composition root and Bun adapters, and the build and pack scripts that pair it with the Go `bin/vibest` (`go/cli`) and embed the harness plugins and skills. |

Top-level `skills/` (`@vibest/skills`) holds the builtin Agent Skills. Platform packages (`@vibest/cli-<os>-<cpu>[-musl]`)
are generated at pack time by `packages/cli/script/pack.ts`.

**Dependencies.** Oxlint's [`vibest/package-imports`](../../tools/oxlint/imports/package-imports.mjs) checks static
imports, re-exports, dynamic `import()` and type queries against its dependency map. Its relative path check covers
`src/` and `fakes/` in mapped packages, only part of the [workspace rule](../../.agents/rules/packaging-and-platforms.md).
See the [rule catalogue](../../tools/oxlint/README.md) for coverage and the [Bun runtime boundary](../../.agents/rules/bun-runtime-boundary.md)
for platform access.

**Core layout.** As OpenCode lays out `packages/core/src`: a domain with several files has a root facade beside a
folder of the same name, and the facade re-exports its own domain's names; a one-file domain stays at the root.
`database/` knows no domain. `session/` holds one service per concern, each depending only on the ones below it;
`session.ts` is the facade the server calls. `dispatch/` starts, queues and hands off sessions, above the session modules.
`plugin.ts` holds the active plugins and the decisions Dispatch asks of them, below Dispatch; `plugin/host.ts` builds each
plugin's context and runs the supervisor, above Dispatch.

## 3. Core domain

| Concept          | Meaning                                                                                                                                                                                                                                                                             | Defined in                                                          |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| **Project**      | The directory vibest starts in. A single repository is a Project as it is. Several repositories become one Project with `vibest project create`, which copies each into one directory. Only git repositories are composed; a plain directory can still be a Project, used in place. | [projects](../features/project.md)                                  |
| **Session**      | One instance of an agent definition (D3).                                                                                                                                                                                                                                           | [`session.ts`](../../packages/schema/src/session.ts)                |
| **Harness**      | Adapter for one CLI (§8).                                                                                                                                                                                                                                                           | [`HarnessDefinition`](../../packages/plugin/src/builtin/harness.ts) |
| **Subscription** | A harness's login and usage limits in this environment.                                                                                                                                                                                                                             | [`subscription.ts`](../../packages/schema/src/subscription.ts)      |
| **Environment**  | One persistent execution context per Vibest home, with its own vibestd, database and UUID.                                                                                                                                                                                          | [multi-environment.md](multi-environment.md)                        |

- **Knowledge belongs to the Project**, not to a conversation: every entry session and every subagent sees the same
  preferences and memory index. What the Project folder and the scratchpad hold is in [projects](../features/project.md).
- **Four places split what is known about the work.** Issues say what is being done, `notes.md` says where the project
  stands, `artifacts/` holds what a person reads, attention says what waits on a person. Issues and attention are
  facts in the database, not files.
- **Session and harness session.** "Session" means only the vibest session (`ses_`), the one people and
  agents address. The harness's own conversation is always a **harness session** (a **carrier** in prose), never a
  bare session, in code, docs, help, skills and prompts. A session has at most one live carrier, and a handoff replaces it
  while the session id, inbox, executions and edges stay.
- **Conventions (borrowed):** branded ids with a type prefix and a sortable body; archiving is a timestamp; `status` is
  the live state and `outcome` the finished one; every domain module exports its schema, events, and their inventory.

### 3.1 Lifecycles

**Status and execution are independent**, with one writer each: the status is what the terminal last reported, the
execution is what the harness's integration reports. Neither changes the other, and vibest does not combine them; UI
clients do. See [agent state](runtime-port.md#5-agent-state-one-direction).

**The integration decides when work ends.** vibest does not model the CLI agent's internal loop, and an idle terminal
proves nothing about the work. An execution ends when the integration reports the end of the agent's work; that is when the next message
is delivered. Text the user types into a subagent's pane is an execution of its own.

**A result is kept, not sent.** The reply of an execution is stored with its end and read with `vibest result`. An agent
that has something to say runs `vibest send`, so the agent decides what interrupts someone.

### 3.2 Execution

How messages are delivered is in [delivery](../features/inbox.md), recovery after a crash in [recovery](../features/recovery.md),
the stored facts in [schema.md](schema.md). The decisions behind them:

- **Pull or type is a property of the harness**, its definition's `delivery`. A pulling integration takes its messages
  itself; a typed harness gets them through the runtime. Core reads only that field.
- **The first message goes with the launch command**, whatever the delivery, so a new process never has to be ready
  before it is given work. Pull and type are only for a process already running.
- **A message that may have arrived is never sent again.** The agent could do the work twice. Without a report that names
  it, a message stays `delivering`, which is no failure and says nothing about the execution. Only an
  execution whose start nothing reports in time ends `not_started`, with a notice.
- **One lock per session.** Every operation on a session runs under it; different sessions proceed in parallel. What an
  integration reports of an execution is the exception: it is written as it arrives, so a reply never waits for a delivery or an archive that holds
  the lock. vibestd's own closes apply only while the execution is still open, so a reported end wins.
- **Every report names its process.** A report of an earlier process of the session changes nothing, so a late exit or end
  cannot touch the harness that replaced it.
- **An exit is decided on the runtime's current state** and the pid the harness reported. A runtime's event only wakes a check; an unreachable runtime or an
  unknown status is no answer.
- **Dispatch has one rule:** a session owned here that is not archived, has pending input and has no live process is
  started or resumed within the [admission limit](../features/sessions.md#s9-a-limit-on-running-harnesses). Nothing about
  waiting is stored: the queue is that query, in creation order, so a restarted vibestd continues with the same order and
  choices. Root sessions are opened by the user and never held back, but their processes count.
- **A run is accepted before it waits.** `vibest run` validates, asks the plugins and makes the worktree first, then writes the
  session in one transaction; a refusal before that leaves nothing. A queued start therefore only opens a terminal in an
  existing directory. `--env` is never stored, so a run with `--env` that would have to wait is
  refused.
- **A failed start is final.** A message stays queued only for what a retry can fix (the runtime unreachable, vibestd
  stopping). The terminal is closed again; the worktree stays for `vibest archive` or a later start.
- **At start vibestd subscribes before it writes**, settles the deliveries a stop cut off, then checks every live session
  once. The same reconcile runs when a runtime comes back.

### 3.3 Ending and cleanup

What `vibest interrupt`, `vibest stop` and `vibest archive` end and keep is in [cli.md](cli.md#lifecycle), when an archive removes
the worktree in [S6](../features/sessions.md#s6-archiving) and [S27](../features/sessions.md#s27-archiving-with-a-process-in-the-worktree).
The decisions behind them:

- **Losing work is worse than leaving a folder.** Every fact that guards a removal is asked right before it, an unknown
  answer keeps the worktree, `git worktree remove` runs without force, and branches are never deleted. Only a directory under
  vibest's worktrees root is removed.
- **vibest does not signal a process it found.** Closing the terminal ends what runs in it. The one signal to a harness is
  SIGTERM to the pid that harness reported, never its group, when vibest restarts it or moves it to another terminal.
- **An archive marks the session first**, before anything is closed, so no send, check or resume brings it back.
- **A terminal belongs to its harness run** ([S68](../features/herdr-core.md#s68-a-terminal-belongs-to-its-harness-run)):
  it closes when the harness exits, and a resume opens a new one.
- Rows are never deleted.

## 4. Patterns

The core knows no patterns. The one controller is the entry session, in the conversation with the user:

- **Delegation** is the product: a session runs subagents with `vibest run`, and they message it with what they found.
- **Flows over several subagents** are skills (§4.2): instructions the entry session follows with the same commands, so
  the user sees and can step into every step.
- **Rules that must hold every time** are plugins on hooks (§4.3), not programs: they refuse, transform or
  decide at one hook point.

There is no workflow engine. Someone who wants a fixed script writes it outside vibest, as an ordinary client of
the CLI.

### 4.2 Skills

vibest has only builtin skills, in [`skills/`](../../skills/); it loads no skill directory of the user or of a Project.
Skills the user installed in a CLI stay that CLI's own. The build copies them into vibest's plugin for every
harness but Grok Build, which loads no skills from a plugin; its agents read them with `vibest skill get <name>`. A new flow is a new skill and needs no core change,
because every flow uses the same commands.

### 4.3 Rules (hook plugins)

A rule is an ordinary plugin on one hook (§7), installed in the vibest home.

## 5. Service composition

- Services are assembled from a **service graph** of `{ service, layer, deps }` entries that compiles to one `Layer`
  ([`LayerNode`](../../packages/util/src/layer-node.ts), ported with its tests from OpenCode's
  `packages/util/src/effect/layer-node.ts`, MIT, Copyright (c) 2025 opencode). How a module is written for it is in the
  [Effect rules](../../.agents/rules/effect.md).
- The roots are `services` ([`services.ts`](../../packages/server/src/services.ts)) and `server`
  ([`app.ts`](../../packages/server/src/app.ts)), which adds the listeners. What the host supplies (platform services,
  sockets, the plugin loader, vibestd's identity) is replaced at the composition root
  ([`bun.ts`](../../packages/cli/src/vibestd/bun.ts)), which is how one core yields several isolated products and how
  tests compile the same graph with fakes. A host that leaves one out is refused when the graph is compiled.
- The vibestd identity is the first root, so a malformed identity file stops vibestd before the database is opened.
- There is one scope, vibestd's: plugins and catalogs are the same for every Project.

**Effect dependencies and tests (decision, rollout pending).** Keep decisions pure and test them directly. In every
Effect module, take side-effecting dependencies through `Context.Service`. Wire live host Layers only at the
application boundary, never inside a method or as an implicit fallback.

- For a unit test, compile the module under test with existing fake Layers for its dependencies. For a caller of
  `Git.Service`, supply `FakeGit.layers` and state the repository facts in memory.
- To test an adapter, keep it and fake the next service down. Test `Git.layer` with a fake `ChildProcessSpawner`
  and in-memory files, not real Git. Unit tests must not use ambient host services, even in a temporary directory.
- Use a real host service only in an isolated integration test on hosted CI, and only for a regression the test
  catches and the fakes miss.

## 6. Persistence and events

The tables, facts, opening and migrations are in [schema.md](schema.md), the rules in
[event and database](../../.agents/rules/event-and-database.md).

- **One SQLite database per environment.** Each fact is appended to the `event` log and projected into the tables in the same
  transaction, so the tables are the working state and the log says how it came about. A migration changes the tables
  directly and never rebuilds them from the log. Facts are never deleted.
- **A file vibest does not know is refused before any writable open**, leaving it untouched: a wrong file or one from a newer
  vibest must not be damaged by looking at it.
- **What another program knows better is asked, not stored:** branches and dirty state from git, an agent's live status from
  the runtime. Where a session's terminal is, is stored, so vibestd finds it again after a restart.
- **Reactions go through one in-memory Bus.** Facts are published after their commit; [signals](../../packages/core/src/bus.ts), such as a terminal's status or a changed git state,
  are published only. Each reaction derives what to do from storage again, so a late or repeated event finds the work done or
  redoes it once, and one failing reaction stops nothing else.

## 7. Plugin architecture

How plugins load, reload and run their hooks is in [plugin-loading.md](plugin-loading.md), what a user can rely on in
[plugins](../features/plugins.md), how to write one in the [plugin README](../../packages/plugin/README.md), and when to add a
hook, a reaction or a provider in the [extension rules](../../.agents/rules/extensions.md).

- **Two contexts.** A user plugin gets the [public context](../../packages/plugin/src/public/plugin.ts) from
  `@vibest/plugin`, the only published entry point. vibest's own plugins get the
  [builtin context](../../packages/plugin/src/builtin/plugin.ts), which can also define agents, harnesses and runtimes,
  report subscription limits and choose a new session's runtime. The public one is built from the builtin one, so both share one
  loading, failure and reload path. A member moves to the public one only with a real use outside
  this repository.
- **Two capabilities**, as OpenCode V2: `transform` changes a registry of definitions, `hook` answers a question core asks.
  Whatever a plugin registered goes away with it, and removing a transform restores what it changed.
- **Core asks and waits, or nobody waits.** A hook runs on a copy of the event, one plugin after another in load order, and is
  bounded in time; its changes count only when it succeeded, so a plugin that crashes or is late leaves nothing half done.
  A plugin that only reacts subscribes to the public facts after they are committed.
- **A broken plugin must not start the wrong session, and must not stop a working one.** A crash or timeout in
  `session.start.before` refuses the start; in the tool hook it is logged and skipped.
- **A start waits for the user's plugins**, for a bounded time, and is then refused rather than run without them. Builtin
  plugins are active before vibestd listens, so their setup does no I/O: a slow one would delay every start of vibestd.
- **Only the vibest home adds plugins** and configuration. There is no project tier: a Project directory adds none.
- **Shipped optional plugins** ([G18](../features/plugins.md#g18-a-reminder-when-a-subagents-execution-sends-nothing),
  [G20](../features/plugins.md#g20-stopping-idle-subagents)) are policy a user turns on by id. Policy may be a plugin; what an
  accepted command depends on is core.

**Configuration.** `vibest.json` holds the user's choices ([keys](../../packages/schema/src/config.ts),
[behaviour](../features/config.md)). What vibest records itself is not configuration: other environments are facts in the
database, agent definitions come from plugins and agent files, and skills are builtin.

## 8. Harness adapters

The runtime runs the process; the adapter knows how this CLI wants to be started and told things (launch side) and
loads vibest's plugin into the CLI so its work comes back as events (integration side). The contract is
[`HarnessDefinition`](../../packages/plugin/src/builtin/harness.ts); [`packages/plugin-harnesses`](../../packages/plugin-harnesses/src/)
implements Claude Code, Pi, agy, Grok Build and OpenCode. Core and the CLI hold no adapter and never branch on a harness
id. Each CLI runs as installed on the machine, with its own login.

- **Loaded at launch, not installed.** vibest's plugin for each harness and the skills are embedded in `vibestd`, which unpacks them into
  its home and passes them to each session it starts, beside the user's own plugins. An installed plugin would run in
  every session of the user, not only vibest's, could differ from the vibest it talks to, and would leave changes in the
  user's config.
- **agy is the exception.** It cannot load a plugin's hooks at launch, so `vibest harness setup agy` registers vibest's plugin
  in `~/.gemini/config/plugins.json` after the user confirms the shown change. Every agy session then lists vibest's
  skills; its hooks act only inside vibest sessions.
- **No plugin, no start.** Results come only from the integration's report, so a harness whose vibest plugin is missing is
  refused before it opens.
- **The harness's own variables win.** The start command writes the variables a definition sets in `launchEnv` last, so they
  override the same variable from the caller's `--env`; `VIBEST_*` overrides `--env` too.
- **An interrupt goes the way the definition says:** through the integration when it can end the turn itself, else by keys.
- **The CLI's own subagents are not sessions.** Their events are ignored.
- **Models are listed from the user's home**, not the caller's directory, since a worktree may be gone by then.

What each CLI needs is in [harnesses](../features/harnesses.md) and beside its integration:
[Claude Code](../../packages/harness-claude/README.md), [Pi](../../packages/harness-pi/README.md),
[agy](../../packages/harness-agy/README.md), [Grok Build](../../packages/harness-grok/README.md),
[OpenCode](../features/harnesses.md#h19-an-opencode-session-runs-on-vibests-plugin).

## 9. Harness choice

**Harness, provider and model are one group.** Whoever sets the harness owns the provider and model too, because a model name
means nothing to another harness; for the same reason a new provider drops the old model. One function in core
([`Plugins.start`](../../packages/core/src/plugin.ts)) applies this for a run, an entry session and a handoff.

A **new session** is decided in this order:

1. The flags. No hook changes them.
2. The agent definition ([S62](../features/sessions.md#s62-an-agents-own-harness)), then the parent session.
3. `session.start.before` hooks see that candidate and may change what the flags left open.
4. `defaultVibestHarness`, for a bare `vibest` root session only ([H7](../features/harnesses.md#h7-there-is-no-built-in-default-harness)).
   vibest has no default of its own.

A **resume** keeps the stored group, and a **handoff** applies its flags to it
([H6](../features/harnesses.md#h6-which-harness-vibest-starts)). Neither asks the hooks. The session
records who set each field.

An invalid choice is refused, never replaced. A usage limit is not a routing decision either: the execution ends `failed`, the
creator gets one notice with the reset time when it is known, and the creator or the user decides what follows.

## 10. Ports

| Port                      | Contract                                                                                                                                                                                                                                        | Herdr implementation                                                                                              |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **Runtime**               | The plugin owns terminals and reports observations through [`RuntimeDefinition`](../../packages/plugin/src/builtin/runtime.ts). Core owns session state. See [runtime-port §3](runtime-port.md#3-the-interface) for the contract and fallbacks. | [herdr runtime](../../packages/runtime-herdr/src/terminal-runtime.ts)                                             |
| **Harness**               | §8                                                                                                                                                                                                                                              | `plugin-harnesses`                                                                                                |
| herdr connection          | one client per herdr session, protocol pinned in `@vibest/herdr-sdk` and checked by `ping` on every connect                                                                                                                                     | [`pool.ts`](../../packages/runtime-herdr/src/pool.ts)                                                             |
| **Environment transport** | Reach another vibestd through core's `Link` interface                                                                                                                                                                                           | [`line.ts`](../../packages/server/src/environment/line.ts), over SSH or iroh, independent of the terminal runtime |

## 11. Herdr TUI surface

The Herdr TUI product shows vibest state in herdr through herdr's own APIs; what those can do is in
[herdr-surface.md](herdr-surface.md).

- The runtime's `present` reports the agent, harness and title of a pane, and the Project's name and live session count for
  its workspace, filling the gap that herdr groups only by repository.
- Sidebar rows show the tokens only when the user adds them to their herdr `config.toml`; vibest does not write it.
- herdr saved machines are for seeing terminals only. Their labels are not Vibest routing ids.

## 12. Multiple environments

One Vibest home owns one UUID, independent of hostnames and runtime labels. An environment reaches another over
[SSH](multi-environment.md#registration-and-transport) or with an [invite code](multi-environment.md#invite-codes-and-iroh).
**A session has one owner:** the environment that runs it. The one that asked keeps links and issue membership, not a
replica, so there is never a second copy to disagree with. A runtime can mirror terminals, not transport requests. See
[Multiple environments](multi-environment.md).

## 13. Surfaces and protocol

The commands, who calls them, and the lifecycle verbs are in [cli.md](cli.md).

- **One HTTP API** ([`api.ts`](../../packages/protocol/src/api.ts), [`groups/`](../../packages/protocol/src/groups/)) serves the
  CLI, the integrations, other environments and the apps, over the Unix socket and vibestd's TCP listener. The
  [contract](../../packages/protocol/README.md) is generated from it.
- **The socket's file mode is the authentication.** The access level of each endpoint prevents mistakes, not attackers.
- **One number says what vibestd serves.** A client with another `PROTOCOL` is refused and told what to run; there are no feature
  flags to decide on ([protocol versioning](../../.agents/rules/protocol-versioning.md)).
- **Who calls follows from the headers**, declared once ([identity context](../../.agents/rules/identity-context.md)).
- **Whether a person has looked at a finished turn is the client's own state.** vibest neither computes, stores nor reports it.
- **The user stops what vibest cannot replace.** For a vibestd that `vibest server restart` cannot replace, vibest prints the
  commands and never signals it.

vibestd's [lifecycle and replacement](server.md#lifecycle-and-replacement), [start](server.md#server-start),
[drain admission](server.md#admission-while-draining) and [session requests](server.md#session-requests) are in server.md,
packaging, launchers and update checks in [distribution.md](distribution.md).

## 14. Home layout

`~/.vibest` (or `VIBEST_HOME`) already holds data from an earlier project (`logs/`, `pty/`, `storage/`); vibest never touches
those. The vibest install itself is not here ([distribution](distribution.md)). Its own entries
([`Layout`](../../packages/schema/src/layout.ts)):

| Entry                                            | What it is, and who writes it                                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `vibest.json`, `plugins/`, `agents/`, `mcp.json` | the user's settings, plugins, agent files and MCP servers; vibest writes them only for a choice or a command of the user |
| `vibest.db`                                      | the event log and tables, with SQLite's `-wal` and `-shm` files                                                          |
| `identity.json`, `iroh.key`                      | this environment's UUID and name, and its key for [invite codes](multi-environment.md#invite-codes-and-iroh)             |
| `secrets.enc`, `secrets.key`                     | the stored [secrets](secrets.md) and their key                                                                           |
| `vibest.sock`, `vibestd.json`, `vibestd.log`     | vibestd's socket, its start lock and record, and its [log](logging.md)                                                   |
| `upgrade.log`                                    | the output of the last upgrade [another environment asked for](multi-environment.md#updating-b-from-a)                   |
| `cache/`, `harnesses`                            | the unpacked harness plugins and skills, and the link agy loads them by                                                  |
| `tool-output/`, `heap/`                          | oversized output of calls outside a session, and heap dumps                                                              |
| `projects/<project id>/`                         | the [Project folder](../features/project.md), read and written by the Project's agents                                   |
| `worktrees/<repository>/<name>/`                 | the sessions' worktrees, unless [`worktree.directory`](../features/config.md#cfg2-where-new-worktrees-go) moves them     |

- **The system prompt is not stored.** It is generated from the session's row and the Project's files on every harness start
  ([`system-prompt.ts`](../../packages/core/src/session/system-prompt.ts)), so an edited preference or memory reaches the next
  start, and handed to the CLI as text. agy, which has no option for it, gets it once, in its first message. Lists
  that change while a session runs (issues, attention, agents, MCP servers) are left to the commands the skills name.
- **Temporary files live outside the home**, in the system's temporary directory under a folder only the user can open
  (mode 0700, no symlink), so nothing can be swapped between a check and its use.
- **A session's worktree is detached**, one per repository: no branch is created, so a leftover branch cannot fail it.
  `.worktreeinclude` (gitignore syntax, the Claude Code convention) copies only files git ignores both in the main checkout
  and in the worktree, so a copy never shows up as an untracked change.
- **A multi-repository Project holds independent copies**: no shared git objects, the source's branch and origin, and no
  uncommitted changes. Deleting or moving the source does not break it.

## 17. Open questions

- The single herdr agent view: how vibest shares it with other herdr plugins.
