# vibest Architecture (draft 9)

Status: draft for review. What is not built yet says so.

vibest is a **product for one person**, shaped like Claude Projects: a Project holds your
instructions, knowledge, memory, and conversations, and inside it you chat with an **entry session** that hands work
to **subagents**, the CLI agents installed on your machines (Claude Code, Pi, agy, Grok Build, …), running in terminal panes
you can watch and step into (herdr first; the runtime is a port, D14). It is not a workflow framework and not a platform for composing agent engines.

The daily experience, which every part of this document serves:

1. `cd shop && vibest` starts an entry session in the Project (created on first use). `vibest --continue` and
   `vibest --resume <id>` reopen an earlier one; every one of them has the Project's knowledge.
2. You say what you want. The entry session decides how to split it, runs subagents with `vibest run`, and does not
   block: you keep talking while they work in panes beside it, grouped under the Project.
3. A subagent tells the entry session what it found by sending a message when it decides to; the entry session checks it and reports. An execution end sends nothing.
4. You can step into any subagent's pane, also after it finished, and keep talking to it. That exchange is an
   execution of the subagent (`vibest result` shows its reply); the entry session hears of it only when the subagent
   sends a message.
5. The entry session always knows every subagent's task, status, and latest reply (`vibest ls`), also after
   compaction or a restart.
6. When a job needs a fixed flow (plan → implement → review until both sides agree → pull request), the main
   Agent runs it with a skill, driving several subagents, with you able to step in at every point.

- It is not a coding agent: it does not own conversations, tools, or models.
- **The agent runtime is a port** (D14): panes, processes, starting an agent, typing into it, reading its screen,
  and optionally mirroring terminals. herdr is the first implementation, not a dependency of the core.
- **Harness adapters** are built in and hold every per-CLI difference (§8). Their integration side installs a
  vibest plugin or hook into each CLI, so every step of the CLI agent's work comes back to vibest as an event,
  and messages go into the agent natively. The rest of vibest is harness-neutral.
- vibest starts inside a Project directory, where the user chats with an **entry session**; a subagent is started by
  a session with `vibest run`, or by an automation.

Reference implementations:

- **OpenCode V2** (`anomalyco/opencode` at `f0944f0`, 2026-10-30): vibest borrows its code architecture, Effect
  patterns, and plugin API, and its split of **domain in the core, implementation and rules in plugins**. It
  does not borrow the coding-agent domain or the vocabulary.
- **omac** (`iamdin/pi-orchestrator`): the predecessor. Where its implementation is good, vibest copies the code
  and refactors it into vibest's model (D12): protocol, server, delivery, cleanup, integrations, guard.
- The orchestrator survey in `~/ObsidianVault/CLI-Agent-Orchestration-Research/` (§1).

## 0. Fixed decisions

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | The runtime (herdr first) runs panes and processes. What happens inside a CLI agent reaches vibest first through harness integrations (hooks, plugins, extensions); the runtime's state detection and screen reading are the fallback. Per-CLI differences live only in harness adapters.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| D2  | The core defines the domain (schema contracts, lifecycles, execution, and Dispatch, the vibestd component that starts, queues, resumes, delegates to other environments and hands off sessions). Implementations and rules are plugins, builtin by default. "Scheduler" means Automation only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| D3  | The unit of work is the vibest **session** (`ses_`): one instance of an agent definition, with a stable id and one continuous conversation, started by `vibest run` or bare `vibest` and ended only by `vibest archive`. The harness session underneath it (the carrier) can be replaced with `vibest handoff` while the id and the conversation stay. The core defines no orchestration patterns and no roles. Every session is controlled by the session (or the user) that started it. A flow over several subagents is a skill the entry session follows; there is no workflow engine or program controller. Plugins observe, refuse and transform; they never start sessions or hand them off.                                                                                     |
| D4  | `vibest` runs inside a Project directory and starts an entry session in the current terminal; `--continue` and `--resume <id>` reopen an earlier one, and a Project may have several. `vibest run` starts subagents, and any session can run it (a terminal that is not a session is refused): a subagent may start its own subagents. A result reaches the creator only when the subagent sends it with `vibest send`; `vibest result` shows a session's latest execution status and the most recently ended execution's reply, if any.                                                                                                                                                                                                                                                |
| D5  | Plugins follow OpenCode V2: `{ id, effect }` or `{ id, setup }` with Promises.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| D6  | Products are composed per host from shared packages; hosts are fully isolated (no shared vibestd, database, or sessions). The Herdr TUI product comes first; the herdr-core desktop application comes after the base capabilities.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| D7  | Environment and multi-repository Project dimensions exist from the first commit; one environment and one repository are special cases. Several repositories are composed by copying them into one directory, never by symlinks (Node and other toolchains break on symlinked folders).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| D8  | In scope now: delegation (entry session and subagents); the `pipeline` skill (plan → implement → review → pull request); running sessions in other environments (one owner per session, §12); handing a session off to another harness, provider or model. Other multi-agent flows (committee, racing, advisor, …) are added later as skills, by us or by the user, without core changes. Out of scope: DynamicWorkflow and any workflow engine, work-item intake, several accounts per CLI (each CLI's own login is its one Subscription for now).                                                                                                                                                                                                                                     |
| D9  | Names are spelled out (`repository`, never `repo`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| D10 | vibest keeps a **Subscription** for every supported harness in each environment, with its usage limits, and hands the current set to plugins in `session.start.before`, where they can route new sessions ([§9](#9-harness-choice)). After a usage limit the creator agent or the user decides; switching is an explicit `vibest handoff`, and vibest never switches on its own. Usage limits come only from official or CLI-provided sources; a Subscription is per (harness, provider, machine), provider empty for a single-login harness (Claude Code, agy, Grok Build) and set for Pi; vibest does not read a harness token or call a usage API, so a harness that offers no limits keeps an empty list (unknown, not full). Any vibest plugin may report a Subscription's limits. |
| D11 | Information comes through the best channel each CLI offers: hooks forward events and results where a CLI has them; an agent's own `vibest send` carries what it decides to say; reading the screen is last.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| D12 | Where omac's implementation is good, vibest copies its code and tests and refactors them instead of designing again.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| D13 | The engine knows one kind of session, described by an agent definition (§1). The code has no branch on one: how agents work together is their prompts, the skills and plugin policy.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| D14 | vibest is not bound to herdr. Core, schema, protocol, server, clients and harness integrations use the [runtime port](runtime-port.md#3-the-interface), not herdr types or SDKs. A built-in plugin registers a [`Runtime.RuntimeDefinition`](../../packages/plugin/src/builtin/runtime.ts) from `@vibest/plugin/builtin`. Core routes by runtime id and treats the [`TerminalTarget`](../../packages/schema/src/terminal.ts) as opaque. Supporting another terminal product requires a plugin, not a core change.                                                                                                                                                                                                                                                                       |

## 1. A multi-CLI agent engine

vibest is an engine that runs many CLI agents (Claude Code, Pi, agy, Grok Build, …) side by side, in terminals you can
watch and step into. How those agents work together is agent definitions, skills and plugins, never a branch in the
core.

The survey groups orchestrators by the unit above a single agent. All of them need only "start an agent, prompt
it, see it go idle, read its result, message it"; they differ in that upper unit and in who decides the next
step. vibest gives every type the same engine:

| Type                         | Examples                                                                                | Unit above the agent | In vibest                                                                           |
| ---------------------------- | --------------------------------------------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------- |
| A. Direct launch             | Paseo, hcom, DMux, Autonomous Harness                                                   | none                 | a root session that starts no others                                                |
| B. Entry session with a team | CAO, OpenRig, Shogun, oh-my-claudecode, ClawTeam, Squad, Paradev MCP, WSP               | a team               | the daily experience above, nested leads included                                   |
| C. Work-item driven          | Gas Town, Cyrus, Machinist, Emdash, Orchestrator.inc, Kandev, Cezar                     | issue or card        | out of scope: work-item intake is a plugin or an outside client                     |
| D. Workflow / pipeline       | CAO workflows, Prowl, herdr-orch, obra, Fusion, Raven, Cotal Lang, pi-dynamic-workflows | workflow run         | a skill; no engine                                                                  |
| E. Message mesh              | hcom, Agmsg, Cotal, Block Buzz, herdr-msg, Concord                                      | channel              | peers: linked sessions that `send` to each other                                    |
| F. Racing / best-of-N        | Orca, Uzi, Pragma, Claudexor                                                            | attempt group        | fan-out: one parent runs N sessions and compares ; gathering is a skill or a plugin |

**What the engine knows.**

- **One kind of session**, described by an **agent definition**
  ([`AgentDefinition`](../../packages/plugin/src/domain.ts)). The builtin plugin `vibest.agent` registers `coordinator`,
  `general`, `explorer`, `planner` and `reviewer`; other plugins and the user's agent files add more.
- **One inbox per session**, and one delivery path for entry sessions and subagents alike, locked per recipient (§3.2).
  What a typed message does to a person's draft is in [inbox S80](../features/inbox.md#s80-a-typed-message-does-not-clear-the-box-first).
- **Delivery is by recipient.** `vibest send <id>` from the user reaches any unfinished session of the same project, the entry session included. A session reaches only sessions it has a directed `session_edge` link to; when its creator has ended, a message goes to the nearest session above it that is still running, locally or back to the origin. An execution end writes `session.execution.completed` (or `session.execution.failed` / `session.execution.interrupted`), and the completed event carries the reply
  text, read as `execution.reply` with `vibest result`. vibest's own notices say only what an agent could
  not say itself, and go to its nearest living creator (its parent, else the parent's parent and so on; a creator in another environment through the
  outbox; none left, only the user reads it): its harness exited, its execution ended in an error, it never started, it waits on a permission. An
  undeliverable message goes back to its sender. Completed and interrupted executions send nothing, and nothing says an
  agent went idle.

- **Provenance and links.** `parent_session_id` records a local creator. A remote start records the origin
  environment, project and session. Management belongs to the nearest living creator. Messaging links are
  directed `session_edge` rows, with both environment and session IDs at each end. A run links creator and child;
  `--from`, `--to` and `--with` accept additional full session references. `vibest session link` / `unlink` change
  mutual, directed or chained edges. Cross-environment writes are not one transaction.
- **User-opened root sessions** (`parent_session_id IS NULL AND origin_environment_id IS NULL`): see
  [entry](../features/entry.md). No message falls back to a root session.
- **Harnesses registered by plugins**: a builtin plugin adds a `HarnessDefinition` with
  `context.harness.transform((editor) => editor.add(definition))`, like a runtime with `context.runtime.transform`.
  The shipped harnesses are the builtin plugins `vibest.harness-pi`, `vibest.harness-claude`, `vibest.harness-agy`, `vibest.harness-grok` and `vibest.harness-opencode` in
  `packages/plugin-harnesses`, loaded first; registering one runs nothing, and whether a machine can start it is
  checked only when it is asked for. Their integration files stay in `packages/harness-*`. A harness id is
  a plain string: a harness the database names but no plugin provides is unavailable ("no plugin provides harness
  X; loaded: …"), never a decode failure.
- **Integrations** talk to vibestd over HTTP on `$VIBEST_HOME/vibest.sock`; the harness adapter decodes the raw event in
  vibestd.

## 2. Layers

**Packages.** [pnpm-workspace.yaml](../../pnpm-workspace.yaml) lists the pnpm workspaces. Packages under
`packages/<name>` use the name `@vibest/<name>`. Most export `./*` → `./src/*.ts`, so an import names the module
(`@vibest/core/database/database`); `plugin`, `plugin-builtins`, the herdr SDKs export named entries
(`@vibest/plugin/builtin`, `@vibest/plugin/testing`; host-side helpers that vibestd and the builtin plugins share, such as `capture` and `isLimited`, are on `@vibest/plugin/host`, off the plugin API). A module imports a name from the module that defines it (no re-exports of other
modules' names, except a domain facade re-exporting its own domain, see below).

| Package                  | Role                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `util`                   | Pure leaf Effect utilities (`bounded.ts`, `keyed-mutex.ts`, `layer-node.ts`); depends only on `effect`, zero workspace imports.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `schema`                 | Browser-safe contracts: branded ids, domain structs and errors, unified `Event` definitions (`event.ts` and domain `*-event.ts` modules), the layout, `PROTOCOL` and `VERSION` (`version.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `a2ui`                   | The attention ui: the components and functions a ui may use, the compile from A2UI Express to A2UI v1.0 messages (`compile.ts`, run in a Bun Worker by vibestd), and the generator of `skills/a2ui` (its `codegen` task). `skills/attention` is the hand-written workflow. Zero workspace imports.                                                                                                                                                                                                                                                                                                                                                                                                   |
| `plugin`                 | The plugin authoring API: the published one (`src/public/`) and the one for builtin plugins (`src/builtin/`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `protocol`               | The single `HttpApi` (`effect/http-api` in `api.ts` and `groups/<domain>.ts`), caller and peer headers, tagged errors, the OpenAPI contract in `openapi.json`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `client`                 | The Effect `HttpApiClient` with the per-command preflight and auto-start and the Unix HTTP connector (`unix-http.node.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `core`                   | The agent engine: persistence and the event log, the Bus, sessions and their executions, the inbox, the plugin host, harness, runtime and agent catalogs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `server`                 | vibestd: the `HttpApi` handlers (`handlers/<domain>.ts`), admission, the service graph roots (`services.ts`, `app.ts`), its two listeners (the Unix socket and the TCP listener), the transport to other environments (`environment/`: the line over SSH or iroh, forwarding and the event relay), the hourly update check (`update-check.ts`).                                                                                                                                                                                                                                                                                                                                                      |
| `plugin-builtins`        | The builtin plugins in load order (`pre`): the agent definitions, the guard, the harnesses, the runtimes, runtime choice, agent files and the optional plugins.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `plugin-idle-stop`       | Shipped optional plugin `vibest.idle-stop`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `plugin-report-reminder` | Shipped optional plugin `vibest.report-reminder`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `cli`                    | The pure Bun server (`libexec/vibestd`): its entrypoint (`src/main.ts`, `src/vibestd.ts`), its composition root and Bun adapters (`src/vibestd/`: `bun.ts` holds the `Host` and the `replacements`; `*.bun.ts` the SQLite, process, plugin loading, attention ui, HTTP server and environment transport adapters; `embedded-assets.ts` and `assets.ts` unpack the embedded harness and skill archive), the hourly update check (`update-check.ts`), and the build/pack scripts (`script/build.ts`, `script/pack.ts`, with `script/assets-archive.ts` packing that archive and `script/platform-target.ts` the platform target definitions) that pair the Go `bin/vibest` with Bun `libexec/vibestd`. |
| `plugin-harnesses`       | The builtin harness plugins `pi`, `claude`, `agy`, `grok` and `opencode`: one `HarnessDefinition` per CLI.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `runtime-herdr`          | The Runtime port on herdr (`terminal-runtime.ts`, `pool.ts`) and herdr's saved machines.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `runtime-herdr-core`     | The Runtime port on herdr-core (hc).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `runtime-rex`            | The Runtime port on Rex.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `mcp`                    | The MCP client: connections, sign-in and the metadata cache.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `codemode`               | The sandbox CodeMode programs run in.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `app-api`, `state`, `ui` | What the web UI, the phone app and the herdr-app mods are built from: the API client, client state and components.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `herdr-sdk`              | Effect client for the herdr socket API.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `herdr-core-sdk`         | Effect client for the herdr-core socket API.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `harness-claude`         | The vibest Claude Code plugin (one hooks module), loaded with `claude --plugin-dir`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `harness-pi`             | The vibest Pi extension, loaded with `pi -e`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `harness-agy`            | The vibest Antigravity CLI plugin (hooks posting to `vibest.sock`), registered once in `~/.gemini/config/plugins.json` by `vibest harness setup`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `harness-grok`           | The vibest Grok Build plugin (hooks posting to `vibest.sock`), loaded with `grok --no-leader --plugin-dir`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `harness-opencode`       | The vibest OpenCode plugin (`server.mjs` reports, delivery and guard; `tui.mjs` submits the launch prompt), loaded through `OPENCODE_CONFIG_CONTENT`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Top-level `skills/` (`@vibest/skills`) holds the builtin Agent Skills (`a2ui`, `attention`, `automation`, `brainstorm`, `bug-hunt`, `core`, `deep-research`, `delegate`, `mcp`, `pipeline`, `swarm`); platform packages (`@vibest/cli-<os>-<cpu>[-musl]`) are generated dynamically at pack time by `packages/cli/script/pack.ts`.

**Dependencies.** Oxlint's [`vibest/package-imports`](../../tools/oxlint/imports/package-imports.mjs) checks static
imports, re-exports, dynamic `import()` and type queries against its dependency map. Its relative path check covers
`src/` and `fakes/` in mapped packages, only part of the [workspace rule](../../.agents/rules/packaging-and-platforms.md).
See the [rule catalogue](../../tools/oxlint/README.md) for coverage and the [Bun runtime boundary](../../.agents/rules/bun-runtime-boundary.md)
for platform access.

**Core layout.** As OpenCode lays out `packages/core/src`: a domain with several files has a root facade beside a
folder of the same name, and the facade re-exports its own domain's names; a one-file domain stays at the root.

`database/` knows no domain. `plugin.ts` holds the active plugins and the decisions Dispatch asks of them, below Dispatch;
`plugin/host.ts` builds each plugin's context and runs the supervisor, above Dispatch.

## 3. Core domain

| Concept          | Meaning                                                                                                                                                                                                                                                                                                                                                        | Key fields                                                                                               |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| **Project**      | The directory vibest starts in. A single repository is a Project as it is. Several repositories become one Project with `vibest project create`, which makes a directory and copies each repository into it as a folder (`app/`, `sdk/`, each a local git clone). Only git repositories are composed; a plain directory can still be a Project, used in place. | `projectId`, `directory`, `repositories[] { path, identity }`, `archivedAt`                              |
| **Harness**      | Adapter for one CLI, implementing the Harness contract (§8). The runtime maps its id to its own agent kind (herdr's kind for herdr).                                                                                                                                                                                                                           | [`HarnessDefinition`](../../packages/plugin/src/builtin/harness.ts)                                      |
| **Subscription** | A harness's login and usage limits in this environment.                                                                                                                                                                                                                                                                                                        | `harness`, `provider`, `account`, `limits`, `updatedAt`, `error?`                                        |
| **Environment**  | One persistent execution context per Vibest home, with its own vibestd, database and UUID. A saved peer has an address, over SSH or iroh, and a connection state.                                                                                                                                                                                              | `environmentId`, `name`, `target`, `status`, `why?`, `kind?`, `version?`, `runtimes?`, `here?`, `notes?` |

- **Subscriptions in the routing hook.** `session.start.before` receives the current Subscriptions (Claude's 5-hour and weekly windows, …). The core only gathers and hands them
  over; plugins decide which harness to use and when to hand a session off. Waiting for a slot is Dispatch's
  admission limit (§3.2), not a plugin decision: a session with pending input and no live process starts in
  `created_at` order once the limit has room.
- **Conversations.** Each entry session has its own conversation. Knowledge belongs to the Project, so every entry session
  and every subagent sees the same preferences and memory index.
- **Project folder** (`projects/<project id>/`, named in each session's Session section): `preferences.md` (how the user likes work done), `notes.md`
  (the single living status brief of the Project, not added to the system prompt), `memory/`, and `artifacts/` (reserved strictly for human-facing deliverables: agreed `pipeline` plans, UI mockups/playgrounds, diagrams, acceptance reports, explicit user-requested reports), read and written by every Agent of the Project with its own file tools. `preferences.md` is added to every agent's system prompt (16,000 characters).
  `memory/MEMORY.md` is the curated memory index loaded into every session's system prompt (capped at 100 lines and 8,000 bytes on a line boundary, with a truncation warning to compact under 70 lines; when `MEMORY.md` is missing and `memory/` holds `.md` topic files, vibest bootstraps `MEMORY.md` once newest-first up to 70 lines and 5,600 bytes). Topic files `memory/<name>.md` are not enumerated into the prompt; they are read and searched on demand with file tools. A subagent's `## Remember` section is a proposal: saving or updating a memory maintains both `memory/<name>.md` and its one-line entry in `memory/MEMORY.md`, updating or removing stale entries instead of only appending.
- **Issues and attention** live in the database as project facts, not in the folder. An issue (`vibest issue`, I-1, I-2, …) is one piece of work with a status, the sessions on it and its artifacts. The attention queue (`vibest attention`) holds what needs the user: every open is its own item, an item may carry a ui its agent wrote (A2UI Express, compiled in a Bun Worker that ends after each call), the user's answer (`vibest attention resolve <id> <message>`) reaches it as a user message, and an item resolves by itself when the user messages that session, when its issue closes or when its session is archived. So the four places split: issues say what is being done, `notes.md` says where the project stands, `artifacts/` holds what a person reads, attention says what waits on a person.
- **Project scratchpad** (named in each session's Session section, `<os.tmpdir()>/vibest-<uid>/<project-id>/scratchpad`, `0700` parent): temporary folder in OS temp scoped at the project level (mirroring the project folder) and granted in harness directory permissions alongside the project folder. Holds all temporary agent-to-agent handoffs, `--file` task briefs, review notes, repro scripts, and scratch files, plus the files vibestd writes for the project's sessions: inbox backlogs and oversized tool output (MCP results, CodeMode values and logs, binary media; an automation writes to the project of the session that created it, and a call with no session to `~/.vibest/tool-output`), both kept 7 days. `vibest archive` leaves the scratchpad intact in OS temp so parent agents and users can still inspect it after archiving (cleaned naturally by OS reboot).
- **Naming: session and harness session.** "Session" means only the vibest session (`ses_`), the one people and
  agents address. The harness's own conversation is always a **harness session** (a **carrier** in prose), never a
  bare session, in code, docs, help, skills and prompts. A carrier is the set of a session's process rows that share
  one `harness_session_id` (the column's name); a session has at most one live carrier, and a handoff replaces it
  while the session id, inbox, executions and edges stay.
- **Conventions (borrowed):** branded IDs with a type prefix and a sortable body (`prj_`, `ses_`,
  `evt_`, `att_`, `aut_`); archiving is a timestamp; `status` is the live state and `outcome` the finished one; every domain module exports its schema,
  events, and their inventory.
- **Not borrowed:** OpenCode's coding-agent domain (tool permissions, models and providers, message parts, token
  accounting, compaction, fork, revert). The CLI agent owns its conversation.

### 3.1 Lifecycles

**Agent status is `AgentStatus`.** It is what the harness last reported through OSC 7501, passed through by the runtime:
`idle | working | blocked | done | error`, and `unknown` when nothing was ever reported. It is one of two independent
fields with one writer each: `status` (OSC 7501) and the execution (the prompt hook opens it, the execution-end hook
closes it as `completed`, `interrupted` or `failed`). Neither writes or reads the other's field, and vibest does not
combine them; UI clients do.

**Idle:** vibest does not model the CLI agent's internal loop. A piece of work ends
when its integration reports the end of its work (Claude `Stop`, Pi `agent_settled`, …); that is when the execution ends
and the next message is delivered. Every harness
reports its execution end; none is ended by the runtime's status. A harness whose readiness is the runtime's is ready for a message once the
runtime shows its terminal at rest (`idle`, `done` or `error`; not blocked on a login or a dialog); until then its definition's startup step answers the dialogs it knows. An entry session whose harness does not pull its own inbox (agy, grok) takes
queued messages by typing, like any other session of that harness.

**Outcome of an execution:** `completed` or `failed` as its harness reports, `failed` also when its process exited with it
open, `interrupted` when it was stopped, `lost` when a stop or an archive closed it without the harness confirming the
interrupt, `not_started` when delivery could not be confirmed (§3.2). Text the user types into a subagent's pane is an
execution of its own.

**Answers** come through the best channel (D11): the integration sends its execution-end event to vibestd, which writes the agent's last reply (the `reply` of the `execution.end` body the Claude, Pi and OpenCode integrations write, agy the transcript step its `Stop` names) in `session.execution.completed`; the projection keeps it as `execution.reply`, read with `vibest result` and shown as the summary in `vibest ls`. agy's reply is empty when that transcript is missing or not in the shape vibestd knows, and the execution still ends. Nothing is sent to anyone: an agent that has something to say runs `vibest send <id>`; reading the screen (`vibest read`) is last.

The subagent's rules ask for a message whose first line is one sentence the recipient can relay, then the details, and an
optional `## Remember`. The recipient gets it as:

```
<vibest-agent-message>
<session-id>{sessionId}</session-id>
<environment-id>{environmentId}</environment-id>
<message>what the agent sent</message>
</vibest-agent-message>
```

### 3.2 Execution

- **Inbox.** One lock per receiver. A new row and the end of an execution wake a delivery; there is no timer. A `blocked`
  receiver gets nothing typed.
- **Pull or type is a property of the harness.** Every harness definition declares `delivery`: `pull` (Claude, Pi, OpenCode) or
  `typed` (agy, grok). Core reads only that field. How a pulling adapter fetches is its own business (the Claude
  plugin holds an `inbox.wait` over HTTP on `vibest.sock` that vibestd answers when a batch can be taken or after 25 s, the Pi extension and the OpenCode plugin follow an SSE stream); the integration asks
  for the next batch with `take` only while its session is idle, or for steered messages while a turn runs. The subscription stream carries `wake` and `interrupt`,
  and a held `inbox.wait` answers `interrupt` the same way. The interrupt names the execution it is for: while
  `vibest interrupt` (or archive, stop or steer) waits for a session whose definition says `interrupt: "integration"`,
  vibestd tells each stream and wait that session holds, and one it opens meanwhile while that execution is still the
  open one, at most once per process. The integration aborts only the turn of that execution and ignores an interrupt
  for any other; it learns each turn's execution from the answer to its prompt report (`{ executionId }`, for a typed
  prompt as for a taken batch). An interrupt that arrives before its execution's turn has started is kept and stops that
  turn when it starts. vibestd confirms by the interrupted execution end as for keys; an integration that holds neither
  a stream nor a wait, or a turn that never starts, gives "did not stop".
  Any other harness is typed into through the runtime's `send`. Entry sessions and run sessions follow the same rule.
  `take` runs in one transaction: with a claim outstanding, or an execution open and no steered message asked for, it answers empty; otherwise it claims
  the batch (`delivering`, no execution) and returns it with its ids. A claim is not an execution. The integration
  accepts the claim by those ids when the batch reaches the model: vibestd delivers the rows into the execution open
  then, or opens one, and answers its id, which the integration's end report names. A prompt typed while a batch is
  claimed is an ordinary prompt and opens its own execution. A claim not accepted within the confirmation timeout of
  the session being idle ends in a `not_started` execution that holds its rows (still `delivering`) with the usual
  notice; vibestd does the same at start to every claim it finds. A refused submit is reported by the claim's ids, and
  vibestd types that batch into the terminal once. A
  process vibest starts, whatever its delivery, takes its first message in its launch argv (a new session's task, or the
  queued messages that resume a session with no process); pull and type are only for a process already running.
- **Typed input** goes in once, text unchanged. An execution the prompt hook does not accept within 8 s ends
  `not_started` with a notice.
- **Failure.** A Message that cannot be delivered is finalized `failed` and its text returned to the sender as a
  notice, once. A Message found `delivering` after a restart is finalized as "may have been delivered": never
  replayed blindly. A runtime unreachable before handover leaves it `pending`.
- **Exited agent.** Sending to a session whose process exited makes the message pending input, and Dispatch
  resumes its harness session with the adapter's resume arguments in its existing worktree.

Session work lives in `packages/core/src/session/`, one `Context.Service` per module, each depending only on the ones
below it and subscribing to the events it handles itself.

`packages/core/src/session.ts` (`Session`) is the facade the server calls: it delegates to these modules and to Dispatch.

Starting, queueing and handing off live in `packages/core/src/dispatch/`, above the session modules.

How these modules keep the rules:

- Every operation on one session runs under that session's lock; different sessions proceed in parallel. A
  session directory has its own lock (`directory:<path>`), which an archive holds while it decides whether the
  directory goes and a `--worktree` run holds while it joins it. Per-session flags live in memory and are dropped once
  the session is no longer live and nothing is in flight on them (`forget`, under the lock).
- An archive closes the execution and marks the session archived and exited under its lock. The execution
  end its interrupt causes, landing during the interrupt or after the archive, writes nothing: an interrupted end
  with no open execution is dropped (`db.session.endObserved`).
- Ready for typed input: [Typed.awaitReady](../../packages/core/src/session/typed.ts) waits for the process's ready report.
  For a harness that does not pull its inbox, `idle` also suffices. Without `agentStatus`, the current session can use
  its recorded status; a handoff candidate cannot inherit that status. `open` alone never proves readiness.
  While waiting, core retries every 500 ms and runs the harness's startup step if present. After 60 s it fails with
  `NotReady`. Screen contents are not logged; use `vibest read <id>` to inspect them.
- Handing over an execution: the execution opens after the wait for ready, right before the text goes, so a session
  that never gets ready leaves no execution and takes no rows; one already open when the lock was taken is reused, and
  one a prompt typed during the wait opened is not, so the text waits for it to end. A refused text undoes the execution
  unless the integration wrote a result anyway; a broken connection is not a refusal (the text may have arrived), so the
  execution stays.
- Dispatch (`dispatch/dispatch.ts`) has one rule: a session owned here that is not archived, has
  pending input and has no live process gets its current choice (`session.harness`, `provider`, `model`,
  `runtime`) started, or resumed on the latest harness session it had on that harness and provider, within the
  admission limit. Pending input is an inbox row that is not delivered, failed or dropped and was enqueued after the
  session's latest `process.ended {reason: stopped}`, so a stop holds back what came before it and the next send
  wakes the session; an unexpected exit fails the queued sends (below), so it restarts nothing until the next input.
  The entry session is opened by the user in a terminal and bypasses Dispatch, except that a `CONTINUE` or
  a message after `vibest upgrade` stopped it resumes it the same way. Nothing about waiting is stored: the wait queue is that query ordered by
  `created_at` (`waitQueue`, served by the partial index `session_waiting`), so after a vibestd restart
  sessions start in their original order with their original choice. Dispatch walks it at boot, on every
  `process.ended` (a freed slot, an exit), on every new inbox row (a send, a handoff input, an update's
  `CONTINUE`, the first input of a run started by another environment) and on a limit change; the walk admits in order
  and stops at the first session that does not fit, and launches outside the transaction.
- The admission limit (`dispatch/admission.ts`, fed by the plugin supervisor's reads of `vibest.json`
  `concurrency`) caps live harness processes in this environment. The count is read from the database on every start:
  each session's current process not ended (`LIVE_PROCESS_COUNT`, served by the partial index `process_live`). A
  process row is written when its start begins, so starts in flight count, and a failed start or an exit ends it and
  frees the place; this vibestd records only the processes it owns. The check and the insert of the new process
  row run in one transaction (`admitProcess`), so concurrent starts cannot pass the limit. Entry sessions are never
  held back, but their processes count. A handoff candidate takes no slot of its own: it borrows its session's.
- `vibest run` (`Dispatch.run`) validates, runs `session.start.before` ([§9](#9-harness-choice)) and preflight,
  creates the worktree at the pinned commit (or joins `--worktree`'s) and copies the files, and only then writes `session.created`, the first
  inbox input and the edges (and, with `--issue`, the issue's new session) in one transaction; a refusal before that
  removes what it made and writes nothing. A queued start therefore only opens a terminal in an existing directory.
  `--env` is never stored, so a run with `--env` that would have to wait is refused ("no free slot; --env cannot be
  kept for a later start"). A waiting session holds no lock and no fiber, so interrupt, archive and a vibestd stop
  never wait on it, reconcile has nothing to check for it, and a running session takes messages without any check.
  `vibest stop` of a session with no live process is refused ("not running; archive it to cancel the queued start").
- A check decides nothing for an exited session (the next Message resumes it) or an archived one. A delivery already waiting on that session does not resume once the exit has failed its
  queued sends; it decides only after that, and the next message is what resumes it. A delivery that finds the
  terminal gone before any exit was recorded records that exit first (the check), so only a recorded exit is ever
  resumed. An interrupted execution end reported once the session's terminal is closed is the harness aborting as it
  exits (Pi aborts its execution on SIGHUP before it shuts down): it is not written, and the check records the exit
  in its place, so the result does not depend on whether the report or the runtime's exit event comes first.
  Unreachable or `unknown` status is no answer. No agent, while that terminal's process is
  running, is not an exit: the shell may still be starting it. That keep arms one re-check after the start
  timeout; the re-check does not arm another, and it still exits only if the runtime then reports the process gone.
  A harness whose reported
  pid has died is an exit even when that report still says the terminal is running: a launch herdr has not finished
  keeps saying so after the process was killed. A terminal the runtime cannot
  find is. A terminal's exit and state events are bound, as vibestd receives them from the runtime, to the
  processes vibestd had recorded at that terminal (`terminal.exited` and `terminal.state` carry them). Ending a process
  names the process it means (`endProcess` does nothing once another process is the session's current one): a terminal
  event only wakes a check, a check woken by a bound event checks only that process, and an exit a check records passes
  the process its session snapshot read. An entry session's exit goes the same way, through the check, which ends its
  process only on the runtime's current state or the harness-reported pid and, in the same transaction, drops the
  messages queued for that session (`SessionStore`), never ones queued after a newer process started; the
  check leaves an entry session alone while it moves. The event or the check is handled later, and by then `vibest`
  typed in the same pane may have started the entry session again, whose new process must keep running. A late exit bound to a
  process just started there only wakes that check, which finds the new harness running. An execution counts
  as worked when its prompt hook accepted it or it was typed. One the prompt hook never accepted ends `not_started` after the confirm timeout; a status report never closes one. A prompt that failed part way closes the execution so the queue moves again.
- A Message stays queued only for what a retry can fix (the runtime unreachable, vibestd stopping); a refused start
  is final. A message to a session whose process is recorded as ended is pending input that Dispatch resumes it with; no runtime state is read to decide that.
- Launching a start (`session/launcher.ts`): the session's `process.start` is written before its terminal exists, so what the
  harness reports while it starts (ready, its pid) belongs to it; a terminal that never opens ends it as
  `launch_failed`. The worktree comes first, made at acceptance (`dispatch/start.ts`): the terminal's cwd is in it, the argv names it, and the
  `.worktreeinclude` files are in place before the harness starts. It is detached and made by vibest (a linked
  worktree of the main checkout would group away from the project's terminals); a multi-repository project gets one
  detached worktree per repository. A failed launch undoes its steps in reverse order, uninterruptibly, before the
  failure becomes a notice: the terminal and the launch files. The worktree stays for `vibest archive` or a
  later start; the input ends `not_started` (a first task) or `failed` with the reason, so Dispatch does not retry it. A failed
  resume closes its terminal too. A terminal opens beside `--split`'s, else beside the entry session's when that runs in the same runtime. When a
  project's last live session ends, the entry session's terminal publishes the workspace alone; without a stored
  project directory its name cannot be given again and is left as it is (a known gap).
- Starting the entry session (`entry.ts`): every check that can refuse the launch (harness, provider, binary, plugin,
  temporary directory) runs before anything is recorded.
  A failed start closes the terminal it opened. `VIBEST_HOME` is set last in its
  environment, so a caller's `--env` cannot point that shell at another vibestd.
- On start: subscribe before writing anything, settle the deliveries a stop cut off, label terminals again (the
  runtime does not keep labels), then check every live session once. The same reconcile runs when a runtime
  registers or comes back, and finishes archives a stop cut off. Only a process an earlier vibestd started (one not
  ended when this vibestd's launcher was built) is ended as cut off for having no terminal, and only such a process
  is ended as the stray of a handoff a restart cut off. A process this vibestd started belongs to its start until it is
  placed or ended: no check ends it, however its start and the startup check interleave.

How an execution ends:

- An execution end the harness reports (`db.session.endObserved`) is written as it arrives, without the session lock, in one
  transaction: the `session.execution.completed` with the reply, and a `process.updated` when the conversation changed, the session idle, and, for a session that is not a root, the error notice for a
  failed end (for a usage limit, the limit and its reset time). It is ignored for a harness the session no longer
  runs, before the current process's ready report when its harness reports ready, and when it names no execution and the session has none
  open. vibestd's own closes (`lost`, `not_started`, `interrupted`, an exit) are conditional on the
  execution they decided about still being open (`db.session.closeExecution`), so an observed end that came first wins and the close
  writes nothing, notice included. A reply that arrives after vibestd closed the execution as `lost` is recorded on that
  same execution. A usage-limit end closes its execution `failed` with failure kind `limit` (§9) and starts nothing else.
- Reports from a harness carry the process id vibestd started it as, and an execution end or start from an earlier
  process of the session is dropped (schema.md). An end that arrives while the open execution is not accepted yet is
  earlier activity and changes nothing.
- Queued Messages: one wake is one delivery; the batch goes pending, delivering, delivered, or failed with the owner
  told. A batch is every queued message up to the first one of the other kind: the user's own messages (sent bare) or
  every other sender's (wrapped), never both. Steered messages go first, in the order they were sent, in the same batch; while a turn runs a harness that takes its inbox takes only them. A batch of three or more wrapped messages, or of two over 16 KiB, is
  written to one `inbox-<session>-<first inbox id>.md` file in the project scratchpad and delivered as one `<vibest-message>`
  naming the file with a one-line index (`Inbox.render`, used by typed and pulled delivery alike); a failed write
  delivers it inline. A broken connection before the handover leaves it pending for the next check; after it, the text may have
  arrived, so it is not sent again and the owner decides.
- Text the user types while no execution is open opens one (no inbox row). It is stamped when the hook arrives, before
  the session's lock is taken: the lock can be held for seconds (a delivery, an interrupt, an archive) and the typed
  execution may already be over when it frees, and a later stamp would drop that execution's reported end. vibest's own paste
  sets a flag around its send, so that echo is no execution and the hook cannot deadlock on the lock the paste holds. A
  execution that opened after the read is not recorded twice.

### 3.3 Ending and cleanup

`vibest interrupt` interrupts as the harness definition says (its interrupt keys, or an interrupt to its integration on
the inbox stream) and waits 10 s for the execution to end; the session and its terminal stay. What `vibest stop` and
`vibest archive` end and keep is in [cli.md](cli.md#lifecycle). An archive removes a worktree only when vibest made it,
it is a listed worktree, no process works in it, `git status` is clean and HEAD is on a branch or remote ref;
`git worktree remove` runs without force, and branches are never deleted.

How `packages/core/src/session/release.ts` and `processes.ts` keep this:

- Every fact that guards a destructive step is asked right before that step, never reused from earlier: git state
  and who else still works in the directory are read again right before `git worktree remove`. Only a directory under vibest's worktrees root
  (`~/.vibest/worktrees`, or the `worktree.directory` parent in vibest.json, as `WorktreeLocation.managed` decides) is removed; a row with no directory recorded closes nothing and removes nothing.
- vibest never signals a process it found or recorded. The runtime's close sees a terminal's processes off (by
  contract; vibestd still proves it by cwd before the worktree goes), and a close that failed proves nothing. The
  only signal vibest sends is SIGTERM to one harness pid it was told (a restart, an entry session
  moving terminal), never its group. A reused pid reads as alive, which can only keep more.
- Before that close, on this machine only, the session's process tree is read (`ps -x -o pid=,ppid=,comm=`): the
  harness pid recorded for the session, its descendants, and the shell that is that pid's parent (not the shell's
  other children). After the close those pids get 10 s to exit, by the liveness probe only. A tree `ps` could not
  read is not waited on. A process that is not in the tree is not waited on either: the one cwd listing below keeps
  the worktree as soon as it names one.
- The cwd check is one lsof run (`lsof +w -a -u <uid> -d cwd -FpRcfn0`, no shell) in its own process group, cut off
  after 10 s, then SIGTERM and SIGKILL 1 s later; a helper stuck in uninterruptible I/O holds the run until it
  returns. The listing is trusted only when lsof exited 0 with nothing on stderr (warnings mean a partial listing),
  every set is well formed, no name is lsof's `(readlink: …)` or `(stat: …)` diagnostic, and vibestd's own process
  is in it with its cwd (a sanity check, not a proof of completeness). One exception keeps Linux hosts with a systemd
  user manager answerable: that manager (`systemd`, started by pid 1) and its `(sd-pam)` child run as the user but no
  one can read their cwd, so their `/proc/<pid>/cwd (readlink: …)` names are skipped; any other unreadable cwd, a
  `(stat: …)` name, or one of them without its command and parent still makes the listing unknown. Ceiling: a program
  of the same user that names itself `systemd`, is reparented to pid 1 and turns itself non-dumpable could hold the
  worktree unseen. A name lsof printed with escapes, or a
  `(deleted)` cwd, counts as a holder of anything in the worktree it could stand for.
- An entry session stopped so it can start in another terminal (`stopSession` in `session/entry.ts`): its row leaves its place
  first, so the harness's exit drops nothing, and from there to the answer the stop is uninterruptible, so a Ctrl-C
  cannot leave the row detached while the harness runs. It is signalled while the runtime sees an agent in that
  terminal or, when the runtime does not know, while its process is still open in vibest and the pid its harness
  reported is alive; a harness still there after 10 s gets its row back. Ceiling: local machine only (a pid names a
  process on vibestd's machine; a remote one needs a runtime operation), and a pid reused by another program before
  vibest saw the harness exit would get the signal.

Rows are never deleted. `vibest ls` lists the sessions whose process has not ended or that wait for a slot;
`vibest ls --stopped` adds the ended and the archived ones, and `vibest result <id>` still shows them.

An archive marks the session archived before anything is closed, so from then no Send, check or resume brings it
back. A session keeps at most one terminal, closed when its harness exits
([S68](../features/herdr-core.md#s68-a-terminal-belongs-to-its-harness-run)); a resume opens a new one. A terminal that
a live process runs in is not closed for an ended one, and an archive holds a lock on the terminal that an entry session
starting in place also takes, so the terminal cannot change hands while it closes. A start whose harness
has an integration but never reported ready fails like a launch that could not open (its terminal closed; the worktree
stays) instead of leaving a session that never ran. `vibest run` reserves its worktree name with an atomic `mkdir` at
acceptance, and a refusal before the session is written removes it; a start cut off before its terminal was recorded
ends its process `launch_failed`, and the session's current process is again the one before it, if any.

## 4. Patterns

The core knows no patterns. The one controller is the entry session, in the conversation with the user:

- **Delegation** is the product: a session runs subagents with `vibest run`, and they message it with what they found.
- **Flows over several subagents** are skills (§4.2): instructions the entry session follows with the same commands
  (`run`, `send`, `read`, `stop`, `ls`), so the user sees and can step into every step.
- **Rules that must hold every time** are plugins on hooks (§4.3), not programs: they refuse, transform or
  decide at one hook point.

There is no workflow engine. Someone who wants a fixed script writes it outside vibest, as an ordinary client of
the CLI.

### 4.2 Skills

A skill is a `SKILL.md` instruction document for an Agent. vibest has only builtin skills, in
`skills/`; it loads no skill directory of the user or of a Project. The build copies them into each harness's vibest plugin,
which every session loads; a Grok Build agent reads them with `vibest skill get <name>` (§8). Skills the user installed in
the CLI itself stay the CLI's own. The skills that run a flow:

| Skill         | The entry session…                                                                                                                                                                                                                                                                                                                             |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| delegate      | splits work, runs subagents, keeps talking with the user, checks each result when it arrives, reports                                                                                                                                                                                                                                          |
| pipeline      | runs a read-only planner; shows the plan to the user and waits for agreement; passes the plan, verbatim, to an implementer; runs a read-only reviewer linked with the implementer, and the two work directly until the reviewer approves or the user decides (at most three reviews by default); then has the implementer open a pull request. |
| deep-research | splits a large question between agents that are not linked; then links them and has them check each other's findings; writes the answer                                                                                                                                                                                                        |
| brainstorm    | asks several planners the same question from different angles, not linked; shows the user the differences and one recommendation; the user chooses                                                                                                                                                                                             |
| bug-hunt      | gives each agent one possible cause of a hard bug and links them; a second agent checks a proof before it counts; then one agent fixes the bug                                                                                                                                                                                                 |
| swarm         | gives each writer its own files and an interface, links all agents with each other, names one that merges the branches and runs the tests; steps in only for a decision, a blocked agent and the final check                                                                                                                                   |

**Three ways to use them**, most used first:

1. Just say what you want; the entry session picks a skill from its description.
2. Name it: invoke the skill in the CLI (`/pipeline …`) or say "do it as a pipeline".
3. Rules that must hold every time go in plugins (§4.3).

**Adding a flow** (racing, an advisor) is a new builtin skill in `skills/`. It needs no core
change, because every flow uses the same commands.

### 4.3 Rules (hook plugins)

A rule is an ordinary plugin on one hook (§7), installed in the vibest home.

## 5. Service composition

- Each module exports itself as a namespace (`export * as Inbox from "./inbox.ts"`) holding its `Service` (a
  `Context.Service` class), `Interface`, `layer`, `node` and, with options, `configured`, as OpenCode does. The
  rules are in [`.agents/rules/effect.md`](../../.agents/rules/effect.md). A host input the module needs (such as
  `Identity.HostFacts`) keeps its own class with a `<name>Node` beside the module's service.
- Services are assembled from a **service graph**: each entry is `{ service, layer, deps }`. The graph compiles to one
  `Layer`.
- Configuration replaces entries at the composition root (`PlatformNode.sqlClientLayer.replace(…)` in
  `packages/cli/src/vibestd/bun.ts`).
  Product identity and runtime are replacements, which is how one core yields several isolated products.
- Implemented with `LayerNode` (`packages/util/src/layer-node.ts`, ported with its tests from OpenCode's
  `packages/util/src/effect/layer-node.ts`, MIT, Copyright (c) 2025 opencode; `unbound` is infallible).
  Its release tracking is kept: `LayerNode.Releases` records each node whose layer is still releasing, and when
  shutdown passes its deadline vibestd prints them (`server/src/serve.ts`, `server/src/shutdown-deadline.ts`). Each service has a `node` listing its `deps`; what the host supplies
  (the platform services, vibestd's identity) is an unbound node. The SQL client, the HTTP server and the TCP
  listener can fail to open, so the host supplies each as an infallible layer token (`SqlClientLayer`,
  `HttpServerLayer`, `ListenerLayer`: an unbound node whose value is a `Layer`), and a real provider node
  consumes the token and carries the failure (`DatabaseOpenFailed`,
  `SchemaMismatch`, `SqlError`, `ServeError`) in its type; a host that omits a token is
  refused when the graph is compiled. The roots are `services` (`packages/server/src/services.ts`) and `server`
  (`packages/server/src/app.ts`), which adds the HTTP server and the TCP listener. vibestd compiles `server` with host
  replacements. Integration tests can compile `services` with their own replacements. vibestd's composition root
  (`packages/cli/src/vibestd/bun.ts`) exports `replacements` for everything it supplies
  (platform services, sqlite, the sockets, the environment transport, the plugin loader, the builtin plugins, the host
  environment, the process platform, the host facts); its `Host` keeps only `lock`, which runs
  before the graph is built. vibestd adds its `Layout`, `Identity` and `Shutdown`. The vibestd identity is the first root, so a malformed identity file stops vibestd before the database is opened. Dependencies of one node build concurrently and a group's roots build in order; a replacement drops
  the replaced node's own dependencies.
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

The tables are in [schema.md](schema.md).

- SQLite, WAL, STRICT tables, all SQL in one service. The database carries an `application_id`, the catalog version
  that last wrote it and the migrations applied to it; a file that is not vibest's, or written by a newer catalog, is
  refused before any writable open (`SchemaMismatch`), leaving it untouched. Pending migrations run in order when it
  opens (schema.md, Opening and migrations).
- The check runs on a read-only connection, which sees committed WAL frames and does not checkpoint, so a refused
  database and its WAL keep their bytes (the WAL index, `-shm`, may still change). WAL mode stays off until `Database.Service`
  accepts the file. A missing database is created mode 0600, and each accepted open forces 0600 on the database and any
  existing `-wal` / `-shm` (SQLite copies the database's mode onto those it creates later). Closing the last
  connection may delete `-wal` / `-shm` (SQLite's default, as on Linux) or keep them (Apple's system SQLite), and two
  first opens of a missing file at once fail with `SQLITE_CANTOPEN`. A writable transaction
  is `BEGIN IMMEDIATE`, with a 5 s busy timeout.
- The read-model tables (`project`, `session`, `process`, `execution`, `inbox` and the environment tables) are the
  working state; each fact is appended to the `event` log of `docs/design/schema.md` and projected into them in the
  same transaction. A migration changes the tables directly and never rebuilds them from the log.
  An Agent's status is live from the runtime (memory only). Facts are never deleted.
- Files keep one writer each and are written to a temporary file and renamed (omac write model): launch files
  (`first-input.md`, `launch.sh`) by vibestd; never the user's harness configuration.
- Not stored: worktree branches and dirty state (asked from git), terminals and their states (asked from the runtime).
- Events reach the reactions through one in-memory Bus (`core/bus.ts`): the Bus itself appends facts (`Bus.publish` inside `Bus.transaction`), applies each through the projector its domain registered
  (`bus.project`, from `project/`, `session/` and `remote/` `projector.ts`) and publishes a committed transaction's facts
  in seq order, and observations the schema does not store (signals: `terminal.*`, `runtime.changed`, `session.changed`, `project.changed`) are published only. `bus.subscribe(definitions)` enqueues only the requested types, in publish order across them; `bus.subscribe()` takes every event. A waiter subscribes before
  the action whose consequence it waits for (`awaitEvent` before its first look), so an event in between is not lost.
  The Reactor (`core/reactor.ts`, a scoped constructor each reacting service calls: `reactor.on([definitions], handler)` hands the handler the typed event) knows events, not sessions or projects: each handler runs in a fiber of its own, a
  failing one is logged and stops nothing else, and none depends on the order events arrive in. Each re-derives what
  to do from storage under its session's lock, so a late or repeated event finds the work done or redoes it once.

## 7. Plugin architecture

**Two contexts.** A user plugin is `{ id, effect }` or `{ id, setup }` from `@vibest/plugin`
(`packages/plugin/src/public/`), the only published entry point, as OpenCode has both forms: `effect` gets the public
`Context` and runs with only its `Scope` (plus the logger and tracer) in its context, and `setup` gets the same members
as Promises through an adapter over it. The public `Context` (`options`, `session.hook("start.before")`, `session.list`,
`get`, `send`, `event.subscribe`, the experimental `agent` and `tool` hooks and `experimental.session`) has
types picked from the schema package (`packages/plugin/src/public/events.ts`). vibest's built-in integrations are
`{ id, effect }` from the workspace-only `@vibest/plugin/builtin` (`packages/plugin/src/builtin/`), whose `Context`
also has the harness, runtime and agent transforms, the environment hooks, subscription reporting and the rest of
`session`. Core builds the built-in context only for the static built-in list (`Builtins`); the loader wraps a
user plugin from a file, folder or config source with `toBuiltin`, and
`packages/plugin/src/public/adapter.ts` (`fromPublic`) builds the public context from the built-in one, supervises
the plugin's fibers (a failed one counts in `crashed`), so both
share one loading, failure and reload path. The public hook events are sealed views decoded from the picked schemas:
a write outside the writable fields throws, and the writable fields are decoded when the callback returns, naming the
field on a wrong value. `VIBEST_TEST_BUILTINS` (test tooling only) names folders whose plugins load as built-ins, so
E2E can exercise built-in behaviour through file plugins. The `vibest/plugin-builtin` lint rule keeps the built-in
context out of every other package and out of `src/public`.

**Two capabilities**, as OpenCode V2: `transform(editor)` with a synchronous editor (`add`, plus `update` on the harness editor), and `hook(name, callback)` for live interception. Both return
a `Registration` (`{ dispose }`) owned by the plugin's scope: unloading the plugin disposes everything it registered,
and `dispose` may be called earlier (a second call is a no-op). Registries are `packages/core/src/plugin/registry.ts`, a port
of V2's `State`: transforms apply in registration order on a lazy rebuild, a plugin's setup runs in one `group` (a
throwing transform disables the whole plugin and removes its earlier registrations; a disabled plugin is not set up
again until its own revision or options change), and an activation runs in one
`batch` (one rebuild and one notification however many plugins changed). Removing a plugin's transform restores the
definitions it changed or removed. Editor callbacks are synchronous: load effectful data before registering a
transform.

**Context domains** (`packages/plugin/src/builtin/index.ts`):

| Domain         | Members                                                   | Edits                                                               |
| -------------- | --------------------------------------------------------- | ------------------------------------------------------------------- |
| `options`      | the plugin's options                                      | —                                                                   |
| `session`      | `hook`, `list`, `get`, `status`, `sentIn`, `send`, `stop` | `start.before`                                                      |
| `agent`        | `hook`, `transform`                                       | `experimental.choose.before`; `AgentDefinition`s                    |
| `tool`         | `hook`                                                    | `experimental.execute.before`                                       |
| `environment`  | `hook`                                                    | `connect.after`, `remove.after`                                     |
| `runtime`      | `transform`                                               | `RuntimeDefinition`s by `id`, each with its optional `caller` (§10) |
| `harness`      | `transform`                                               | `HarnessDefinition`s by `id` (§8)                                   |
| `subscription` | `report`                                                  | one `(harness, provider)` row's limits                              |
| `event`        | `subscribe`                                               | — (observes the event log's facts)                                  |

**Observing facts.** `ctx.event.subscribe({ types? })` is a `Stream` of the event log's public facts (`PublicDurableEvent` in
`@vibest/schema/durable-event-manifest`), taken from the post-commit `Bus`.
A plugin observes public domain facts (`PublicEvents`), while `process.*`, internal bookkeeping/transport facts, and runtime signals are filtered out, and it still gets no SQL, no
`Bus.publish` and no projector of its own.
`types` omitted or empty means every fact; an unknown type is logged once per call and ignored, and a non-empty list
of only unknown types is a stream that never emits. Delivery: this environment only, only after the commit, live from the
moment the stream is run (no replay, no cursor, no ack); a replaced or unloaded plugin's stream ends with its scope,
and facts committed between that and the next revision's subscription are not delivered to it; the queue is the
`Bus`'s unbounded `PubSub`, so a slow consumer never holds up a commit but its backlog has no bound; each plugin gets
its own copy of a fact. A plugin runs its consumer in its own scope (`Effect.forkScoped`); the 5 s setup bound covers
starting it, not its life.

**Hooks** (OpenCode V2 semantics: `<domain>.hook("<action>.<phase>")`, the domain the product noun, the action the verb the CLI and HTTP use, the phase `before` (may change the event or refuse) or `after` (observes); an experimental hook starts with `experimental.`):

| Hook                                       | Changes / Refusal                                                                                          | Runs                                                                                          |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `agent.hook("experimental.choose.before")` | `agent`; refuses with `SessionRefused`                                                                     | once per new session with no agent named, where it starts                                     |
| `session.start.before`                     | any of `prompt`, `harness`, `provider`, `model`, `environmentId`, `runtime`; refuses with `SessionRefused` | before every new Agent session starts, the entry session included; not on a resume or handoff |
| `tool.hook("experimental.execute.before")` | read-only event `{ session, tool, input, cwd }`; refuses with `ToolRefused`                                | before a harness runs a tool call (`Integration.guard`)                                       |

`agent.hook("experimental.choose.before")` carries only what every environment knows when it starts a session: `directory`, `parentSessionId`, `prompt`,
`files` and `issues`; it is not asked when the caller named an agent, which is final. For a bare `vibest` root session the event's `agent` starts as `defaultVibestAgent` from `vibest.json` (any other start's, including a session dispatched from another environment, starts unset), and the builtin `vibest.agent` sets `general` when it is unset. When no callback leaves an `agent`, the start fails with "no plugin chose an agent; name one with
--agent". The chosen agent's definition applies as in [§9](#9-harness-choice).
`session.start.before` reads `agent` without changing it. For a bare `vibest` root session `prompt` is the text after `--` (empty without it), and the prompt as decided is the session's first input. Every `session.start.before` event carries the Project, the caller and the current Subscriptions. `session.start.before` also carries `files`, the absolute paths of the copies of the files attached with `vibest run --file`; it is read only. A callback returns
nothing and changes the event by assigning to its fields (OpenCode's shared mutated event). Each callback gets its own
copy of the event as decided so far and core copies the changed fields back only when the callback succeeded within
its deadline, so a callback that times out, fails or writes after its deadline leaves no partial or late write. Callbacks
run sequentially in plugin order, so a later plugin sees (and may override) what an earlier one decided. On
`session.start.before` an assigned `undefined` unsets `harness`, `provider`, `model` or `runtime`, and is ignored for
`prompt` and `environmentId`; fields outside that list are not copied back. This hook runs on the owner; changing the field does not route the session elsewhere.
The trace attributes each field to the plugin that changed it
last. On `session.start.before`, `Effect.fail(new SessionRefused({ reason }))` stops the chain at
once, nothing is inserted and nothing starts; a defect or a timeout there is also a refusal (`plugin <id>
crashed: ...`, `plugin <id> timed out after 5s`), and the caller sees the plugin id and the reason. On `tool.hook("experimental.execute.before")`,
each callback gets a frozen deep clone of `{ session, tool, input, cwd }` and runs sequentially in load order; `Effect.fail(new ToolRefused({ reason }))` (or throwing `new ToolRefused({ reason })` in a Promise plugin) stops immediately and returns `reason` to the harness pre-tool hook, while a crash or timeout is logged, counted, and skipped so a broken plugin does not brick tool calls. The builtin `vibest.guard` enforces only protocol self-protection (`VIBEST_SESSION_ID` tampering and direct `vibest.sock` requests).

**Default harness.** No builtin chooses or refuses a harness by quota. Core applies `defaultVibestHarness` from `vibest.json`
after the hooks of a new session; there is no built-in default ([§9](#9-harness-choice)).

**Plugin API facts** (`@vibest/plugin`): vibestd maps this module and `effect` to its own instances when it loads a
plugin, so a plugin imports both normally and bundles neither. A plugin's `effect` runs once per load in the plugin's
own scope; what it registers and acquires lasts until unload, and a hook name
not in `Hooks` fails its setup. An `effect` or a hook callback that throws instead of returning an Effect counts as that
plugin's failure (a failed setup, or `plugin <id> crashed: ...`), never as a defect of the activation or the call. In `subscriptions`, `provider` is empty for Claude Code, agy and Grok Build and set for Pi; empty `limits` means
unknown, not unlimited, and a login is limited when any of its usage windows is. `subscription.report` replaces one `(harness, provider)` row's limits until the next usage
poll of a harness that reads usage.

**Counters and traces** (omac `plugins.ts`): per plugin and hook, calls, changes, crashes, timeouts, refusals,
and the last error, shown by vibestd's plugin list (`GET /api/plugin`); every trace entry is `{ plugin, hook, ms, outcome:
"ok" | "refused" | "crashed" | "timeout", changes }`, where `changes` is what that callback changed, field by
field, with the value it replaced.

**Dispatch:** sequential in plugin order; each callback gets a copy of the event as decided so far, committed only on success; every
callback is bounded by a 5 s timeout (waiting on its fiber, so an uninterruptible region still returns on
time).

**Registry and supervisor:** identity `(id, revision)`; reactivation keeps the longest unchanged prefix and
rebuilds the rest in order inside a batch; a new revision that fails to import with unchanged options leaves the
running one as it is (not torn down or set up again, and neither are the plugins after it) and vibestd's plugin list (`GET /api/plugin`) shows
both revisions, while with changed options it is failed and the old one is not restored; one whose setup fails falls
back to the previous one; neither is retried until it changes; a plugin file found in the plugins
directory and named in `vibest.json`, or named there twice, is one plugin, at its first place with the options of its
last mention; an activation latch gates `session.start.before` and `tool.hook("experimental.execute.before")`. It waits up to 10 s
for the pending generation; if it is still not active `session.start.before` fails with `PluginsNotActive`, naming the
plugins still loading, and `tool.hook("experimental.execute.before")` refuses the tool call, naming the plugins still loading, rather than running on the plugins already active. The hooks for that call are the ones
active at the gate, so a reload during the reads that follow does not change them. Vibestd's plugin list (`GET /api/plugin`) waits at the
same gate for at most the same 10 s, then answers with the plugins active by then. Environment hooks keep their current reads. Builtin plugins activate while vibestd's layers are built, before it listens, so a request
that routes to a builtin runtime never finds it unregistered. User plugins activate afterwards, in the background,
and a start during that activation is refused rather than admitted without them. Choosing a place and reading the
caller's runtime do not wait, so the first start waits once, at this gate. A builtin plugin's setup must not do I/O (it connects lazily, as `vibest.runtime-herdr`
does), because every builtin setup runs before vibestd listens and a slow one would push startup past the
client's `SERVER_START_TIMEOUT` of 10 s; triggers are configuration changes and module file changes, debounced by
100 ms.

**Loading and watching:** local plugin changes reload without repeating unchanged imports; failed revisions keep
the previous one. See [loading and watching](plugin-loading.md#loading-and-watching) for watch and reload details.

**Loading on Bun:** plugins share vibestd's `effect`, `@vibest/plugin`, `@vibest/plugin/builtin` and `@vibest/plugin/host` instances while local modules reload.
See [loading on Bun](plugin-loading.md#loading-on-bun) for resolution and module lifetime details.

**Order:**

```
builtin plugins         `@vibest/plugin-builtins` `pre`: vibest.agent, vibest.guard, vibest.harness-pi, vibest.harness-claude,
                        vibest.harness-agy, vibest.harness-grok, vibest.harness-opencode, vibest.runtime-herdr-core, vibest.runtime-herdr,
                        vibest.runtime-rex, vibest.runtime-choice, vibest.agent-files
user plugins            the plugins directory (sorted by name), then `vibest.json` `plugins`, in order
```

**Shipped opt-in plugins** (flat under `packages/plugin-<name>`, `@vibest/plugin-<name>`, id `vibest.<name>`):
each is a package `packages/plugin-<name>` named `@vibest/plugin-<name>` with plugin id `vibest.<name>`, bundled into
vibest through `pre` in `packages/plugin-builtins` but marked optional, so it is not loaded. A user turns one on by writing its
id in `vibest.json` `plugins` (with options, `{ "plugin": "vibest.<name>", "options": { … } }`); it then loads in its
place among the builtins, and `"-vibest.<name>"` turns it off again. Today that is `vibest.report-reminder`: when a
subagent's execution completes without the subagent sending a message, it sends the subagent's creator one message
(request `vibest.report-reminder:<session>:<execution>`), and on activation it checks each session's latest execution.
`vibest.idle-stop` looks at the running sessions when it activates and then every few minutes (option `idleMinutes`,
default 30): it stops each subagent of a creator in this environment idle that long with nothing waiting
(`session.stop` with `idleSinceAt`, checked again under the session lock) and tells its creator when it stopped it.

**Extension places and rules.** An extension is one of three kinds:

| Kind     | How                                                                    | Examples                                     |
| -------- | ---------------------------------------------------------------------- | -------------------------------------------- |
| provider | `transform` adds or changes a definition                               | harness and runtime definitions              |
| decider  | `hook`: core asks, waits up to 5 s, and uses the answer                | `session.start.before` routing               |
| reaction | `event.subscribe` plus `session.list`/`get`/`send`/`stop`; nobody asks | `vibest.report-reminder`, `vibest.idle-stop` |

1. Only core writes the event log, through its commands. A plugin changes state only through what the context offers;
   a plugin send is recorded with the plugin as its sender (`{ type: "plugin", plugin }`), filled in by vibestd, never chosen by the
   plugin.
2. An extension holds no authoritative memory. `event.subscribe` is live and best effort (no cursor, no durable
   delivery, no plugin storage): a reaction covers reloads and restarts by a pass over current state when it activates,
   and makes its sends idempotent with `request`.
3. Core asks: a hook. Nobody asks: a reaction.
4. Engine or policy: if removing an extension would make an accepted command silently do nothing, it is engine and
   lives in core; otherwise it is policy and may be a plugin.

Core never awaits a plugin reaction while it holds a session lock: reactions run on the Bus after the fact commits, and
a plugin send goes through the inbox like any other send.

**Where plugins live**: only in the vibest home (`VIBEST_HOME`, by default `~/.vibest`), in `vibest.json` and the
`plugins/` directory. There is no project tier: a Project directory adds no plugins and no configuration.

**Plugin entries** (as OpenCode's `plugins`): the ordered `plugins` list of `vibest.json`.

| Entry                                 | Meaning                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"./plugins/x.ts"`                    | add a local plugin: a `.ts`/`.js` file or a directory, by a path starting with `/` or `file://` (absolute, taken as is) or `./` or `../` (resolved from the vibest home)                                                                                                                                                                                                                      |
| `{ "plugin": "…", "options": { … } }` | add a local plugin with options; the key is `plugin`, whether the value is a path or a builtin id                                                                                                                                                                                                                                                                                             |
| `"vibest.report-reminder"`            | the id of a shipped opt-in plugin turns it on                                                                                                                                                                                                                                                                                                                                                 |
| `"@scope/vibest-plugin-x"`            | any other string is not an entry: npm plugins are not loaded, and `vibest doctor` names the entry. The `vibest.` prefix is only for builtins                                                                                                                                                                                                                                                  |
| `"-check"`                            | remove the plugins added before it whose id matches, builtins included (a builtin only by exact id; `*` and `prefix.*` match user plugins only, `*` also failed ones). Builtins are kept or removed from the config text at every activation, so removing and restoring one needs no restart. Example: `"-vibest.runtime-choice"` drops the builtin that runs a child in its parent's runtime |

Files and directories in `~/.vibest/plugins/` are added without an entry, before the entries. A plugin reads its
options from `context.options` (V2's `PluginOptions`) and they reload live. This router follows [§9](#9-harness-choice):

```ts
export default Plugin.define({
  id: "route-children",
  async setup({ session, options }) {
    await session.hook("start.before", (event) => {
      if (event.parentSessionId === undefined) return
      if (typeof options.harness === "string") event.harness = options.harness
    })
  },
})
```

`vibest.json` is one JSON document, comments and trailing commas included. Its keys are `plugins`,
`concurrency` (a list of `{ "max" }` rules), `defaultVibestRuntime` (the CLI's runtime for a `vibest` from a plain terminal,
runtime-port §4), `defaultVibestHarness` (read by core at each new start, [§9](#9-harness-choice)), `defaultVibestAgent` (the agent a new root session starts from in `experimental.choose.before`; default `general`), `providers` and `codemode`. A key vibest does
not know is named by `vibest doctor` and ignored. A provider field OpenCode defines and vibest does not read is named the same way, without its value, and the rest of that provider still applies. A section that does not decode is named from the file as it is now,
and the other sections still apply. `plugins` and `concurrency` keep the last value that decoded. `codemode` keeps the
last allowlist that decoded. `providers` fails that call (`InvalidRequest`) and does not apply the bad value.
`defaultVibestHarness` is treated as unset ([§9](#9-harness-choice)). A missing file is an empty config,
and `codemode` then uses its default allowlist. Any other read error keeps the last `plugins`, `concurrency` and
`codemode` values and fails the `providers` call. An edit applies without a restart. `vibest config set` writes `defaultVibestRuntime`, `defaultVibestHarness` or `defaultVibestAgent`, and bare `vibest` the runtime and harness it chose, keeping the other
keys; a file with comments is never rewritten. Peers are not configuration: `vibest environment add` and `vibest environment remove <uuid>`
record them in the event log (`environment.added`, `environment.removed`). Agent definitions come from plugins and agent files,
not `vibest.json`. Skills are builtin (§4.2).

## 8. Harness adapters

The runtime runs the process; the adapter knows how this CLI wants to be started and told things (launch side) and
loads vibest's plugin into the CLI so its work comes back as events (integration side). The contract is
`HarnessDefinition` in `@vibest/plugin` (`packages/plugin/src/builtin/harness.ts`); `packages/plugin-harnesses` implements
Claude Code, Pi, agy, Grok Build and OpenCode as the builtin plugins `vibest.harness-claude`, `vibest.harness-pi`, `vibest.harness-agy`, `vibest.harness-grok` and `vibest.harness-opencode`, each adding its
definition with `context.harness.transform`. Core and the CLI hold no adapter: vibestd answers `harness.list` (each
row with its `binary`) and the guard (`hook.guard`) from the registered definitions. Only a builtin plugin adds a harness or
`update`s one. Each CLI runs as installed on
the machine, with its own login.

**Launch side:**

| Capability     | Adapter provides                                                                                                                                                                         | Fallback                     |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Launch         | arguments for model, autonomy level, and initial prompt; startup dialogs to answer (trust prompts)                                                                                       | none                         |
| Environment    | variables the CLI needs to load vibest's plugin; the start command sets them last, so they override the same variable from the caller's `--env`, and `VIBEST_*` overrides `--env` too    | none                         |
| Instructions   | the native channel (system prompt flag, instruction file, skill or extension)                                                                                                            | sent as the first prompt     |
| Command access | how `vibest` commands run without an approval prompt                                                                                                                                     | the user approves once       |
| Resume         | arguments to resume the conversation its integration reported                                                                                                                            | a new conversation           |
| Usage          | reads this CLI's usage windows into its Subscription                                                                                                                                     | none: plugins see only exits |
| Availability   | the CLI on PATH and its plugin folder; `preflight` adds its model list (a success cached 5 minutes, a failure never)                                                                     | none                         |
| Interrupt      | how the agent's current work is stopped: `interrupt: { keys }` sends a key sequence, `interrupt: "integration"` puts an interrupt on the session's inbox stream for the harness's plugin | none                         |

**Integration side: plugins embedded in the binary and loaded at launch, never installed.** vibest's plugin for each harness (`harnesses/<harness>`, `script/build-harnesses.ts`) and `skills/` are packed into one deterministic archive and embedded inside the compiled `vibest` binary at build time. On `vibestd` startup, embedded assets are materialized idempotently to `<VIBEST_HOME>/cache/assets/<version>-<hash>/`; source runs fall back to looking beside the binary. The adapter loads the plugin into each session it starts: Pi `-e <dir>/extension.mjs`, Claude Code `--plugin-dir <dir>`, Grok Build `--no-leader --plugin-dir <dir>`, OpenCode `OPENCODE_CONFIG_CONTENT` naming `<dir>` as a plugin package. agy cannot load a plugin's hooks at launch: vibestd keeps `<VIBEST_HOME>/harnesses` a link to the current `harnesses/`, and `vibest harness setup agy` registers `<VIBEST_HOME>/harnesses/agy` in `~/.gemini/config/plugins.json` after the user confirms the shown diff.
Each of these adds to what the harness loads; the user's own plugins, extensions and hooks keep loading beside it
(checked against Pi 1.4 and Claude Code 2.1.316). Why not install into the harness's config:

- scope: an installed plugin runs in every session of the user, not only vibest's (a fail-closed guard of a broken
  vibest would block the user's own sessions of that harness);
- version: the plugin always matches the binary it ships with; there is no `outdated` state, update step or marketplace;
- no writes to the user's config, so no diff, backup or uninstall leftovers.

The cost: a harness started by hand does not load it, which is the intent. vibest never writes into a harness's config. `preflight` refuses a harness whose plugin directory is missing: results come only from the plugin's execution-end hook.

vibest's Claude plugin uses the hooks module's native `turn.complete`, `prompt.submit` and `tool.call`, not the
classic `Stop`, `StopFailure`, `UserPromptSubmit` and `PreToolUse`: Claude fires no `Stop` for an execution stopped with Esc,
and `prompt.submit` names its origin. `turn.complete` carries no API error kind (`StopFailure`'s `rate_limit`, ...),
so a Claude usage limit is a failed result without failure kind `limit`. Claude's definition interrupts by the integration:
the plugin holds `inbox.wait` during turns as well (re-held every 25 s, inside the hooks module's 30 s fetch limit), and on
its `interrupt` answer ends the turn of the named execution with `$.turn.abort` (the launch execution's turn at its
`turn.start` when the interrupt came first). That turn's `aborted` end and an Esc's both map to one
interrupted execution; the typed fallback after Claude refuses a plugin submit stays, because a person's Esc still causes
that refusal.

**Claude Code: the plugin only.** vibest writes nothing into `~/.claude/settings.json`. The plugin
is a hooks module (`hooks/hooks.json` → `register.mjs`, no command hooks, no shell) whose native
listeners report ready, prompts and turn ends, judge tool calls and take messages from the inbox, over
`$VIBEST_HOME/vibest.sock`.
Claude's trust and bypass menus are answered in the pane, one key per tick, as CAO does: Down until the accept option
is under `❯`, then Enter (the trust menu preselects "No, exit"; no flag or setting skips it). The project folder's
permission rules are `Read(//<dir>/**)` and `Edit(//<dir>/**)`: Claude matches file tools only against Read and Edit
rules (an Edit rule covers Write), and `//` starts an absolute path. A user prompt is a `prompt.submit` from origin
`composer` or `bridge` (Remote Control); a task notification, a scheduled trigger, a peer or a plugin's prompt is not
the person. An aborted `turn.complete` is a result only while vibest's execution is open, so `vibest interrupt`'s own Esc
is none. vibest does not read Claude's session files. A subagent is resumed with `--resume` once Claude has taken an
input in that conversation (an execution that was accepted or has ended); before that it starts with `--session-id`. An entry session is resumed when the harness
reported that conversation (`process.updated`); a missing transcript then
fails the resume, which is rare. Its models come from
the stream-json `initialize` control request (the Agent SDK's `supportedModels()`; the list's `default` entry is
Anthropic's recommendation, not the user's setting, and is dropped) and `get_settings` (`applied.model`, what it
runs), under `--safe-mode` so no hooks or plugins run (`--bare` would skip OAuth and return a short list).

**Grok Build: hook files.** `@vibest/harness-grok` is a grok plugin folder (`plugin.json`, `hooks/hooks.json`,
`hooks/vibest.sh`) loaded for the process with `--plugin-dir`, which grok trusts and enables without writing to
`~/.grok`. grok 2.0 loads only a `--plugin-dir` folder's hooks (not its skills, commands, agents or MCP servers), so
the grok plugin ships no skills; a grok agent reads vibest's skills with `vibest skill get <name>`. grok holds the hooks
back in a folder it does not trust, so every launch passes `--trust`, which grok records in
`~/.grok/trusted_folders.toml` without a dialog; `--no-leader` keeps the session out of grok's background service,
which would drop `--plugin-dir`. grok refuses `--add-dir` (a session works only in its cwd), so the launch adds no
folder for the project folder or scratchpad. The hooks run `sh` with the
script under `${GROK_PLUGIN_ROOT}`: `SessionStart` records the process's own grok session id and reports ready,
`UserPromptSubmit` is a typed prompt, `PreToolUse` is the fail-closed guard (`{"decision":"allow"|"deny"}`), and
`Stop` (reason `end_turn`), `StopFailure` and `StopCancelled` end the execution as completed, failed or interrupted
(`cancelledBy: user`). A turn end whose `promptId` started before the newest `UserPromptSubmit` (grok can report a
cancelled turn after the next prompt) is not posted. Prompts and turn ends of another session id (grok's subagents) are not posted, and a report
naming `subagentType` is ignored. Every hook but the guard prints nothing and exits 0, because grok reads a printed
decision or exit 2 as a block. vibest gives the session its id with `-s` and resumes it with `-r`; messages are
typed without clearing the box first. `Ctrl+A Ctrl+K` follows the tracked open execution (`Typed.prompt` or `openFirst`) after an observed stop (that execution completed, failed, or was interrupted through its end hook within the stop wait; the terminal status is not read) from interrupt, a steered send, stop, or archive, and can erase a draft typed during that execution; an unobserved stop sends no keys (`Esc Esc` opens grok's rewind picker). Not clearing first does not keep a draft unsent. `Ctrl+C` interrupts.

**OpenCode: a server plugin.** `@vibest/harness-opencode` is an OpenCode 2.4.5 plugin (`server.mjs`, `{ id, setup(ctx) }`)
that every launch names in `OPENCODE_CONFIG_CONTENT` with the session's OpenCode id, the system prompt as its
`systemBase64` option, base64 so OpenCode's `{env:…}`/`{file:…}` substitution never touches it (the plugin pushes it as one fixed text part onto every request's system on OpenCode's `context` hook),
the plugin's `skills/` and the chosen model; OpenCode merges it over the user's own config, so vibest
writes nothing under the user's OpenCode folders. vibest gives the session its id (`--session ses_<uuid>`) and resumes it
with the same flag; `--standalone --auto` keeps the process out of OpenCode's background service and its approval
prompts. The plugin reports ready and its pid, maps the `prompt` hook to accepted or typed input, reports
`session.execution.completed`, `failed` (naming the error) and `interrupted` with the last reply, judges each tool call
in `execute.before` (fail-closed, a refusal throws so the tool does not run), and takes delivered messages from the
inbox with `ctx.session.prompt` (pull delivery). Prompts of a child session (OpenCode's subagents) are ignored. Its
definition interrupts by the integration: on an `interrupt` from its inbox stream for the execution it is running the plugin calls
`ctx.session.interrupt` for the session it follows (no key, so OpenCode's `Esc Esc` take-back, which reverts the prompt and races the next delivery, is
not used). The plugin's TUI part (`tui.mjs`, same folder) submits the launch's `--prompt` itself: OpenCode 2.4.5's
TUI can leave a resumed session's `--prompt` in the input box unsent. It dispatches `prompt.submit` only while the shown
route is the launch's session, the focused editor is OpenCode's prompt holding exactly that text, and the location's agents
and models are loaded; a key or paste from the person, or any other text in the box, ends it. These checks read OpenCode
TUI internals verified on 2.4.5; when they never hold (another version), the prompt stays unsent in the input box and the
execution ends `not_started` after the ready timeout, as for any harness that never starts its first message. OpenCode's
TUI picks the model for a new session from its loaded config and falls back to a recent or the first catalog model while
the config list has not loaded, so its own `--prompt` submit can run before the configured model is known (first launch,
under load or a cold start). The server part therefore pins the launch prompt in its `prompt` hook, which OpenCode awaits before
admission (the runner reads the session's model at request time): to the model vibest names (the plugin option `model`), else,
for a new session only, to `ctx.model.default()`. A resume (plugin option `resume`) with no named model is not pinned: in
2.4.5 `ctx.model.default()` without a configured model is the model of the most recently updated session anywhere, and the
resumed session keeps its own stored model. Delivered messages never go
through the input box (`ctx.session.prompt` queues them), so a person's draft is never touched.

**Pi: one extension.** vibest loads one extension per session for inbox delivery, execution reports and the guard.
It draws a delivered message through Pi's message renderer and does not change how Pi draws tool calls or user
messages. Only the root TUI session participates; child modes do not. See the
[Pi integration](../../packages/harness-pi/README.md) for the adapter.

**Arguments and models.** Pi and Claude take the system prompt as `--append-system-prompt` text and grok as
`--rules`; herdr refuses launch arguments with newlines, so a runtime that types the launch writes it into `launch.sh`
(see runtime-port.md). agy gets it in front of its first prompt. A harness lists its models from the user's home, not the
caller's directory (a worktree may be gone since). With a request the listing keeps stdin open, since a server may
exit at EOF before it answers, and stops at the first output that holds a list. A model's provider null is the
harness's default provider; `default` marks what it runs with no model given, as its own settings decide.

**Nested conversations are filtered** (omac `integration.ts`): events carrying `agent_id` (the CLI's own
subagents) are ignored; an execution end that names another conversation records that id as the session's
conversation.

## 9. Harness choice

**Who decides harness, provider and model.** The three fields are one group: whoever sets the harness owns provider
and model too, and no source contributes only part of another source's group. One function in core
(`Plugins.start`) applies the order below for `vibest run`, the entry session and `vibest handoff`.

A **new session** (`vibest run` or a new entry session, root or child):

1. **Flags.** `--harness`, `--provider` and `--model` (or the API fields) are fixed; no hook changes them.
2. **Candidate.** The first source that has a harness fills the fields the flags left: the agent definition
   ([S62](../features/sessions.md#s62-an-agents-own-harness)), then the parent session's group (children only). A
   flag harness takes no candidate (its provider and model are only the flags'); a flag provider that differs from the
   candidate's drops its model.
3. **`session.start.before` hooks** run in plugin order and see the candidate. They may change any field that is not
   fixed. A hook that changes the harness clears provider and model, and one that changes the provider clears the
   model, unless that same hook sets them (or they were flags).
4. **Default.** With no harness yet, a bare `vibest` root session (the entry start, not a run or a session dispatched
   from another environment) takes `defaultVibestHarness` from `vibest.json`; a saved harness that cannot start fails with
   its status message, with no fallback. With none saved the start fails before anything opens, and the CLI asks on an
   interactive terminal ([S69](../features/entry.md#s69-the-first-run-asks-only-what-it-needs)). Any other start takes no default. There is no built-in default harness. This is a core step, not a plugin, and cannot be removed. Nothing left fails with `NoHarnessChosen`.
5. **Preflight.** The harness is available and accepts the provider and model.

A **resume** (`vibest --continue`, `--resume`, the restart of an existing session) keeps the stored group; a
**handoff** (`vibest handoff`, or a root session's `--resume --harness`) applies its flags to the stored group:
missing provider and model keep the stored ones only when the harness is unchanged (and the model only when the
provider is too). Neither runs `session.start.before`; the runtime is the request's or the session's last one.
Preflight as above.

`decisions` records who set each field: `flag`, `agent:<id>`, `parent`, `plugin:<id>`, `default` or `stored`.

Validate the choice rather than silently replacing an invalid one. `vibest run` checks harness availability and the
offered models ([§8](#8-harness-adapters)); opening a project checks availability only. Reopening a session keeps
its recorded harness, provider and model by the same group rule: `--harness` naming another harness keeps none of
them, and `--provider` naming another provider keeps no recorded model
([H6](../features/harnesses.md#h6-which-harness-vibest-starts)).

A usage limit is not a routing decision: vibest never moves the work to another harness or login on its own;
the creator or the user does, with `vibest handoff <session> --harness/--provider/--model`.
The execution the
limit ended closes `failed` with failure kind `limit` and, when the harness's Subscription row reports an exhausted
window with a reset time, its `resetAt` (the earliest one); the creator gets one notice naming the limit and the
reset time, and the harness process stays as it is, so the next send resumes the same session on the same harness. A
limit at launch (the harness dies in its terminal on a usage-limit error) is a launch failure with the same failure
kind. Whatever follows a limit is the creator agent's decision; a user who wants it automatic writes a plugin that
reacts to `session.execution.failed` with failure kind `limit` (for example, waits for `resetAt` and sends the session a
message to continue).

## 10. Ports

| Port                      | Contract                                                                                                                                                                                                                                        | Herdr implementation                                                                                           |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Runtime**               | The plugin owns terminals and reports observations through [`RuntimeDefinition`](../../packages/plugin/src/builtin/runtime.ts). Core owns session state. See [runtime-port §3](runtime-port.md#3-the-interface) for the contract and fallbacks. | [herdr runtime](../../packages/runtime-herdr/src/terminal-runtime.ts)                                          |
| **Harness**               | §8                                                                                                                                                                                                                                              | `plugin-harnesses`                                                                                             |
| herdr connection          | one client per herdr session (current session inside herdr, a named headless session started by vibest outside it), protocol pinned in `@vibest/herdr-sdk` and checked by `ping` on every connect                                               | `packages/runtime-herdr/src/pool.ts` (omac `herdr-pool.ts`)                                                    |
| **Environment transport** | Reach another vibestd through core's `Link` interface                                                                                                                                                                                           | `packages/server/src/environment/line.ts`, over SSH or iroh (`dialed.ts`), independent of the terminal runtime |

## 11. Herdr TUI surface

The Herdr TUI product projects vibest state onto herdr through herdr's APIs (herdr 0.9.5).

- **Presenter** (the runtime's `present`) projects vibest events onto herdr:
  - pane metadata: `display_agent` (`reviewer · claude`), `state_labels` (`blocked` → `waiting for you`),
    the session title, tokens `$definition` and `$session`;
  - workspace tokens: `$project` (its name) and `$agents` (the count of live sessions), filling the gap that herdr groups
    only by Repository.
- **Sidebar rows** show these tokens only when the user adds them to their herdr `config.toml`; vibest does not write it.
- **Mirrors** use herdr saved machines for terminal visibility only. Their labels are not Vibest routing IDs.
- **Limits:** one agent view at a time for the whole server; at most 32 tokens per pane and 80 characters per
  value; no non-terminal UI.

## 12. Multiple environments

One Vibest home owns one UUID, independent of hostnames and runtime labels. A registers B with
`vibest environment add <name>`, over [SSH](multi-environment.md#registration-and-transport) or with an
[invite code](multi-environment.md#invite-codes-and-iroh) from B, and discovers its ID in `vibest environment ls`. A
runtime can mirror terminals, not transport requests.

`vibest run --environment-id <uuid> -- <prompt>` sets placement in the local `session.run` body. B receives
`remote.run`, checks its registered repositories and pinned commits, and owns the new session. A keeps links
and issue membership, not a replica. Session references are `{ environmentId, sessionId }`. Operations on B use
the bare session ID and route by `vibest-environment-id`. A linked queued send back to the sender's origin uses the
outbox, even with reciprocal registrations. See [Multiple environments](multi-environment.md).

## 13. Surfaces and protocol

The commands, who calls them, and the lifecycle verbs are in [cli.md](cli.md).

**Conventions for agents** (omac `cli.ts`): queries print one JSON document on stdout; errors print
`<Tag>: <message>` on stderr; exit codes 0, 1 failure, 2 usage, 130 interrupted; text is a literal argument or
`-` for stdin, empty text is `EmptyInput`, `@file` is not expanded.

**Protocol** (`packages/protocol/src/api.ts`, `groups/*.ts`, `protocol.ts`): unified `effect/http-api` over the Unix socket (`vibest.sock`), with SSE (`text/event-stream`) for streaming endpoints (`event.subscribe`, `inbox.subscribe`) and the same API on vibestd's TCP listener (`127.0.0.1:<port>` with `authorization: Bearer <token>`). Request headers are declared once in `HEADERS` (`packages/schema/src/headers.ts`) and follow [identity-context.md](../../.agents/rules/identity-context.md) rule 2: the caller kind follows from `vibest-session-id` and `via`, structured values follow RFC 9651, and `authorization`, `user-agent` and `via` keep their RFC 9110 meaning. Local callers send `vibest-protocol`, with match exceptions for `server.ping`, `server.stop` and `hook.executionEnd`; peers send `via` and `vibest-generation` instead. Each command pings once first and stops with `IncompatibleServer` on a mismatch; the package version is informational. HTTP paths carry no version. An additive feature does not bump it,
and no feature flag marks it: Ping's `capabilities` keeps the eleven flags of 0.0.2-beta.17, all true, for older
callers, and nothing decides on them; a matching `PROTOCOL` says what vibestd serves. `session.send` and `session.run` take an
optional `requestId`: `vibest send` and `vibest run` make one per invocation and send a call whose connection
dropped once more with it, and vibestd answers a repeat as the first; never after an answer, a refusal included. A mismatch is
answered with HTTP 409 and what vibestd speaks (protocol, package version), a message and the command to run (`protocol.ts`
`protocolMismatch`, the command from `mismatchAction`): an older agent is told to run
`vibest server restart --agents`, which restarts it on the running version, a newer caller that vibestd is older and to run `vibest upgrade`. The ACCESS table (`packages/protocol/src/access.ts`) gives
every endpoint its access level (`packages/protocol/src/endpoint.ts`), checked at compile time. Socket mode 0600 is
the authentication; roles prevent mistakes, not attackers.

**Endpoints.** The groups in [`packages/protocol/src/groups/`](../../packages/protocol/src/groups) define each endpoint
with its input, answer, errors and access; `packages/protocol/openapi.json` is generated from them. What they do not say:

- Whether a person has looked at a finished turn is UI state: a client keeps it; vibest neither computes, stores nor
  reports it.
- `event.subscribe` (optional `types`) is a live stream. Every HTTP envelope names its source `environmentId`.
  `server.connected` carries the stream ID in its data. Read that owner's lists, buffering events until the
  lists arrive. A user stream can relay peers' events; a relayed `server.connected` means refresh that peer.
  The local `environment.updated` describes a peer, not the source of a relayed event. These streams are not
  replayed. `experimental.session.log` reads stored facts by `seq` from the session's owner, even after it ends.
- `server.stop` (the CLI, naming the instance from Ping): accepted, not exited; a client sends it once and
  watches Ping. `vibest upgrade` and `vibest server restart` replace vibestd with it: the old vibestd never starts the
  new one; the CLI starts it once the old one has stopped answering.
- `hook.ready` is the integration saying the harness takes input, with the harness's own `pid` (which a restart signals), or
  with the conversation id a harness made for the session, the last report wins. vibestd hands over a first or restarted
  execution only after it. It answers with the session's current process id, which the integration sends with its later
  reports, and with `executionId`, the execution the launch of that process opened while it has not started: the
  integration binds its first turn to it. A user prompt the integration reports while that execution has not started
  starts it and is answered with its id, so a lost answer to `hook.ready` does not leave it waiting. A late one from an
  earlier process changes nothing.
- How an agent moves onto another vibest is in [server.md](server.md#session-requests) and
  [U6](../features/update.md#u6-restarting-agents-onto-another-vibest).

**Client** (`packages/client`). One short connection per command; the Ping preflight is the only Ping, and the
call itself carries its headers. An incompatible vibestd that `vibest
server restart` cannot replace is stopped by the user: vibest prints the PID check and `kill -TERM`, and never
signals it.

**Server:** any caller's CLI starts vibestd, with the environment of [server lifecycle](server.md#lifecycle-and-replacement); replacement drains vibestd operations, not running agents.
See [server lifecycle and replacement](server.md#lifecycle-and-replacement).

**Server start:** a start lock serializes startup; a successor never removes a live vibestd's socket.
See [server start](server.md#server-start).

**Admission while draining:** new changes are refused while already-started work can settle.
See [drain admission](server.md#admission-while-draining).

**Session requests:** each request is checked against its session and Project; entry session starts are serialized
per Project. See [session requests](server.md#session-requests).

**Integration hook and inbox routes** (on the same `vibest.sock` `HttpApi`): what harness integrations call directly (`$.http.fetch`, `"$VIBEST_CLI_PATH" harness hook`, or in-process HTTP/SSE). Their inputs and answers are in [`hook.ts`](../../packages/protocol/src/groups/hook.ts), [`inbox.ts`](../../packages/protocol/src/groups/inbox.ts) and [`session.ts`](../../packages/schema/src/session.ts). `inbox.wait` takes nothing and answers after 25 s at the latest. `vibest harness hook <route> [header: value]...` (handled natively in Go by `go/hook` inside `bin/vibest`) posts stdin to the route with the session headers from the environment plus the given ones, prints the answer of a 2xx, and otherwise exits 1 with the reason on stderr (`vibestd unreachable`, or `vibest harness hook failed (<HTTP status or error code>)`) and appends the details to `vibestd.log`. Like the `curl` it replaces (some endpoint protection kills `curl` at random), it retries only what vibestd never handled: no connection and HTTP 503, four attempts 0.1, 0.3 and 0.9 s apart, each with a 5 s timeout.

**Distribution:** install.sh and npm ship the same compiled binary; updates use the original install method.
Installs stay outside the data home. See [distribution](distribution.md) for packaging, launchers and update checks.

## 14. Home layout

`~/.vibest` already holds data from an earlier project (`logs/`, `pty/`, `storage/`); vibest never touches
those. The vibest install itself is not here: install.sh puts it in `~/.local` (see [distribution](distribution.md)),
npm in its prefix. Its own entries:

```
~/.vibest/                   (VIBEST_HOME overrides)
  vibest.json                the plugin list and defaults (§7); only the CLI writes it (bare `vibest`, `vibest config set`)
  plugins/                   plugin files and directories (§7), read only
  mcp.json               the MCP servers (secrets.md, mcp.md)
  agents/                agent definition files
  vibest.db                  the event log and read model (with its -wal and -shm files)
  identity.json              this environment's UUID, initial name and host fingerprint (machine_id)
  iroh.key               this environment's iroh key, 0600, made on first use (multi-environment.md)
  secrets.enc  secrets.key  the stored secrets and their key (secrets.md)
  vibest.sock                vibestd's unified HttpApi Unix socket (0600)
  vibestd.json  vibestd.log   vibestd's start lock and record, and its log (bounded in place; see logging.md)
  cache/  harnesses      the unpacked harness plugins and skills, and the link agy loads them by (§8)
  tool-output/  heap/    oversized output of calls outside a session, and heap dumps
  projects/<project id>/     the project folder: preferences.md, notes.md, memory/, artifacts/
  worktrees/<repository>/<name>/   a session's worktree (omac naming, `.worktreeinclude` copied); `worktree.directory`
                                   in vibest.json moves new ones to <directory>/<repository>/<name>/
```

The system prompt each harness gets is not stored by vibest. It is generated again from the session's row and the
Project's files on every harness start (new, resume, restart, handoff to another harness) and handed over as text:
Claude and Pi with `--append-system-prompt`, grok with `--rules`, OpenCode as its plugin's base64 `systemBase64`
option, agy in its first message; no harness reads it from a file. A launch's own files (`first-input.md`, which holds
agy's prompt with its first task, and `launch.sh`, which a typed launch quotes it in) go in `$TMPDIR/vibest-<uid>/<session id>/`
(`/tmp` without TMPDIR), the same private root as the project scratchpads and the agy and grok hook files, a directory
that must be the user's own with mode 0700 and no symlink, checked with one `lstat` that does not follow a link, so
nothing can be swapped between two checks. Archive removes the session's directory once its processes have exited;
the system cleans the rest.

Everything vibest adds to the system prompt sits in one `<vibest>` block: a one-line intro, then one `##` section
per source. `## Role: <agent id>` holds the agent definition's prompt, its headings shifted so the shallowest is `###`.
`## Session` holds `### You` (its id, the session that started it with the exact `vibest send` command for its report,
the active issues it is linked to as `Issue: I-<n>`, its links), `### Where you work` (its directory, the project folder,
scratchpad and codemode paths), `### Messages` (what each message wrapper means) and a pointer to the `core` skill.
`## User preferences` and `## Project memory` hold the `preferences.md` snapshot and the `MEMORY.md` index. Lists that
change (the project's issues, attention items, agents, MCP servers) and how-to prose live in the `core` and `mcp` skills
and the commands they name. Every harness but agy gets the current prompt again on each start.

`vibest project create` (`core/project/create.ts`) checks everything before it writes anything, and on failure or
interruption removes only what it created. Each copy is independent (`--no-hardlinks`, no alternates), on the
source's branch, with the source's origin, `origin/*` refs and upstream; the local path it was cloned from is not
kept as a remote, and uncommitted changes are not copied. A directory is a multi-repository project when it is not
itself in a git checkout and its direct children are main checkouts; the project of a directory of linked
worktrees is the shared parent of their main checkouts (one level).

A session's worktree (`core/worktree.ts`) is one detached worktree per repository; no branch is created, so a
leftover `refs/heads/vibest/<name>` cannot fail it. A worktree is recorded before `git worktree add`, so a failure
or interrupt during the add still removes what git left. `.worktreeinclude` (gitignore syntax, the Claude Code
convention) copies only paths git ignores both in the main checkout and in the worktree (a rule only the main
checkout has would leave the copy untracked); git does the matching, and a nested repository is never included. A
symlink is recreated as the same link, never followed; a path that exists in the worktree or lies under a link there
is left alone (git check-ignore fails on a path beyond a symlink). Nothing is recorded in git.

## 17. Open questions

- The single herdr agent view: how vibest shares it with other herdr plugins.
