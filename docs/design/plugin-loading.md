# Plugin loading

Implementation notes for the [plugin architecture](architecture.md#7-plugin-architecture).

## Order and boundary

Builtin plugins load first, in the order of `pre` in `packages/plugin-builtins/src/index.ts` (`vibest.agent`, `vibest.guard`, `vibest.harness-pi`, `vibest.harness-claude`,
`vibest.harness-codex`, `vibest.harness-kimi`, `vibest.harness-agy`, `vibest.harness-grok`, `vibest.harness-opencode`, `vibest.harness-copilot`, `vibest.harness-kilo`, `vibest.harness-qwen`, `vibest.harness-vibe`, `vibest.runtime-herdr-core`, `vibest.runtime-herdr`,
`vibest.runtime-rex`, `vibest.runtime-choice`, `vibest.agent-files`, then the optional `vibest.report-reminder` and `vibest.idle-stop` when `vibest.json` names their ids), then the plugins
directory, then
`vibest.json` in the order written. Registration order is detection order for runtime callers, the order of `transform`s on a registry and the order hooks run in. Only the builtin context has `transform`: a
user plugin cannot change a builtin definition; its hooks run after the builtin ones.
Vibestd's plugin list (`GET /api/plugin`) lists them in that order.

Builtin plugins and harness integrations are written like a user plugin: `packages/plugin-harnesses`,
`packages/runtime-herdr`, `packages/runtime-herdr-core`, `packages/runtime-rex` and `packages/harness-*/src` import only `@vibest/plugin`,
`@vibest/schema`, `@vibest/protocol`, `@vibest/client` and the herdr SDKs (`@vibest/herdr-sdk`, `@vibest/herdr-core-sdk`), and `packages/plugin-builtins` never imports core, server or the
CLI. `.oxlintrc.json` enforces it with the `vibest/package-imports` rule (`tools/oxlint/imports/package-imports.mjs`; static, type-only and dynamic imports alike),
and `vibest/no-restricted-disable` reports a disable comment for that rule. What a builtin needs from the platform
(child processes, files, HTTP) it provides itself from `@effect/platform-node-shared`.

## A builtin that reads files

`vibest.agent-files` reads `~/.vibest/agents/*.md` when it activates and registers each file through
`ctx.agent.transform`; core knows only the agent registry and checks each added definition
(id, description, prompt, `provider`/`model` only with `harness`). It sits after `vibest.agent`, so a file replaces a
builtin of its id. To pick up an edited file without a loop of
its own, a builtin may give its revision as an effect (`revise`) that answers the revision together with the plugin
built from what it read: the plugin scan, which reads the sources again after a notice of the watch and every 5 s, runs it (here one read of the
folder, hashed; `agents/` is watched like `plugins/`) and reactivates the plugin when the revision changes, so the registered definitions are always the bytes
that were hashed. Reactivation restarts the plugins after it in load order, as any changed plugin does. A file that cannot be registered goes to
`editor.invalid({ id, source, error })`, which removes an earlier definition of that id, and which `vibest agent ls`, `vibest doctor` and the refusal of
`vibest run --agent` report.

## Loading and watching

In `plugin/sources.ts`: a `vibest.json` entry is a folder or a single file (single files are also discovered in the plugins directory), and `file://` entries are decoded as URLs. A half-saved `vibest.json` keeps its last parsed plugin list. A plugin directory whose
`package.json` has a `name` and `exports` loads, as OpenCode's `Host.resolve`, the first existing file `exports` maps
for `./server`, then for `.` (taking the first of the `bun`, `import` and `default` conditions), and nothing else; the
mapped files are watched until one exists. vibest reads the map itself, because Bun's resolver keeps a lookup that
failed once (for example while `package.json` was written before its entry), so a self-reference resolution would stay
failed until vibestd restarts. Without `exports` it loads `server.*`, else `index.*`. An
entry is imported by its real path, so imports resolve next to the real file and Bun never sees two paths for one
module (its resolver keeps failing for files added later under a symlinked directory, such as /var on macOS); a
dangling link is watched at its target until it appears. Imports are cached by the digests of the entry's local
graph and of the listings of its unresolved import directories: an unchanged graph is not imported again, failed or
not, so unrelated saves never repeat a broken plugin's import-time effects. An import that never settles times out
like a setup. A package a plugin imports that does not resolve is watched at `node_modules/<package>` in every directory
from the importing file up to the plugin's package root (the nearest `package.json`) or the user home, never `/`,
and an installed folder that does not resolve yet (an install still writing) stays watched, so installing it imports
the plugin again; `effect`, `@vibest/plugin` and their subpaths are supplied by vibestd and never watched; a package that resolves is neither watched
nor evicted, and an upgraded package already loaded needs a vibestd restart. `vibest.json`
and `agents/` are among the watched paths; nothing else watches them. After a new watch opens the plugins are read again, because a change made before it began is not reported. The watch only makes a change show up fast; it is not what makes it show up at all: vibestd also
reads the plugins again every 5 s, and an unchanged read imports and sets up nothing. That read alone finds a change
to a file elsewhere that `vibest.json` or an agent file links to, and a folder higher up that was renamed and
replaced. On macOS Bun serves every
`fs.watch` of a process from one FSEvents stream and rebuilds it, from "now", whenever a watch is added or closed, and
under load FSEvents drops events outright (Bun does not pass on its "dropped, rescan" flags): a write can go unreported
for good, while the next unrelated write is reported. The periodic read bounds that loss to about 5 s. A teardown that times out is left
running, so an old revision's finalizers can overlap the new setup.

## Environment hooks

Built-in `ctx.environment.hook("connect.after" | "remove.after", callback, { runtime? })` subscribes to `environment.connect.after` and `environment.remove.after`
and returns a `Registration`; `{ runtime: id }` scopes the hook to one runtime (`Plugins.environment(hook, event,
runtime?)`: with a runtime, the hooks scoped to it plus the unscoped ones run; without one, all of them). Unlike
`agent.experimental.choose.before` and `session.start.before`, every subscriber runs, one after another, even after one crashed or timed out; each is bounded by 30 s (hc's
own dial goes over ssh), not the 5 s host default. Each callback gets a frozen event and returns its notes (an array of
`{ message, fix? }`, or void); the notes come back tagged with the plugin, and a crash or a timeout becomes a note of
its own (`plugin <id> crashed: …`, `plugin <id> timed out after 30s`). Each commit of the
runtime registry publishes the ids of the runtime definitions it added or replaced (`Runtimes.added`), and `connect`
fires for each of them on every connected environment, so a runtime plugin loaded later catches up. When they fire:
[multi-environment.md](multi-environment.md#terminals-in-other-environments). `@vibest/plugin/testing` `environmentHooks(plugin)`
fires a plugin's environment hooks in its own tests.

## Running hooks

`plugin/hooks.ts` is the host's one hook registry (the `Hooks.node` service): it registers and runs the plugins' hooks. Every registration is keyed by the activation that made it and removed with that activation's scope;
dispatch takes the registrations of the active activations in plugin load order, and in registration order within one
activation, so a late registration or a retired revision whose teardown overran its deadline never changes the order
or runs beside its replacement. `Hooks.run` bounds one call and counts it in the
plugin's stats, and `Hooks.dispatch` runs `agent.experimental.choose.before` and `session.start.before` one after another on a copy of the event and commits each
copy; `tool.experimental.execute.before` runs in `Plugins.guard`. `plugin/host.ts` builds the context one plugin's setup receives; `plugin/service.ts` holds the `Plugins` interface and tag.
Every hook runs in the host's scope, not its plugin's,
so a reload or a disabled plugin never cuts short a call in flight: it finishes on the plugin snapshot it started with
and is only interrupted by its own timeout or by vibestd shutting down. Setups, teardowns and hook calls are bounded by
`timeoutWithoutWaiting` (`packages/util/src/bounded.ts`), not `Effect.timeout`: `Effect.timeout` interrupts the late effect and waits for
it to stop, which never happens for plugin code that is uninterruptible or ignores interruption, so the helper returns
at the deadline and leaves the interrupt to a detached fiber (effect has no `Effect.disconnect`).

## Loading on Bun

In `packages/cli/src/vibestd/plugin-loader.bun.ts` and `plugin-source.bun.ts` (after OpenCode V2's `source.bun.ts`): inside the
compiled binary nothing resolves a plugin's `effect` and `@vibest/plugin` imports, and a copy beside the plugin would
be a second effect instance, so `Bun.plugin` maps them to vibestd's own modules (`effect/X` is `effect.X` for every
top-level module the root namespace exports). A plugin's graph is its entry and the local files it imports,
transitively, outside `node_modules`; a local import that does not resolve yet adds its directory to the watched
ones. Bun remembers a package lookup that failed (the directory without `node_modules`, the missing package
folder) for the life of the process, so once the graph finds a package installed it makes Bun forget the directory
holding that `node_modules` and the package folder, by resolving a missing absolute path in each (a miss makes Bun
drop the directory's cached listing and retry); without that the plugin's next import fails again until a restart.
`packages/cli/test/plugin-source.test.ts` fails when Bun changes this. Each load builds every local file of the plugin's graph on its own with `Bun.build`
(CommonJS, every import external, so the file's own `__dirname` and `import.meta` are kept) and compiles it with
`vm.Script`, whose `importModuleDynamically` serves the file's dynamic `import()`. Each file runs with its own module
wrapper and a `require` (with `require.resolve`) that returns vibestd's own `effect`, `effect/<Module>` and
`@vibest/plugin` (plus the built-in modules for an entry under the test built-in folders), refuses any other `effect`
or `@vibest/plugin` path, runs a local file (and reads a local JSON file) once per load, builds a file reached by a computed `import()`
together with its own static imports, and resolves anything else with `Bun.resolveSync` (the
`import` conditions, so an ESM-only package loads) before requiring it. Nothing of a revision is kept in a module
registry, so a reload frees it: Bun never frees an ESM record, nor a CommonJS one dropped from `require.cache`, and a
re-import per revision grew vibestd by about 1.2 times the plugin's size each time. `packages/cli/test/plugin-source.test.ts`
holds WeakRefs to every reloaded revision's exports and to the module each one imported lazily and fails unless all
are collected after `Bun.gc(true)`; it also checks dynamic import, ESM-only dependencies, per-file `__dirname` and
`import.meta`, and `require.resolve`. `node_modules` is required normally, so it is shared and never reloaded.
Top-level `await` cannot build to CommonJS; the import error names the file and line and says to move it into
`effect` or `setup`. On Linux a watch stays with a directory that is deleted, renamed or replaced, and Bun
reports it as a "rename" with the directory's own name: the watch then says "look again" and ends, and that read watches
what stands there now. On macOS a watch goes by the path.
