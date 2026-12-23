# Update and restart

How vibest updates itself and moves running agents onto a new version. Each capability below says what
it is and when it counts as working.

## U1. Where the latest version comes from

`vibest upgrade` reads the latest version from where vibest was installed: for an npm, pnpm or bun install, from the
registry that package manager is configured to use (the same one the install uses, including a mirror); for an
install.sh install, from the GitHub releases. It follows the channel of the running version: a stable vibest (`x.y.z`) takes the
newest stable release, a beta (any other version) the newest release of either channel, beta or stable; `--stable` and
`--beta` choose the channel instead, and both together are refused. When the chosen version is not newer than the
running one, it says vibest is up to date, names the newest release of that channel when it differs, and installs
nothing. A build from source says it cannot update and installs nothing.

It says within a second that it is checking for a newer version. On a terminal each stage (checking, downloading with
its percent when the source gives a size, verifying, installing, replacing vibestd) rewrites one line, and only the
outcome stays: the version installed and the one it replaced, and that vibestd was replaced. Elsewhere it prints one
line per stage and no percent. Errors are printed in full. It downloads the new version once: the copy it verified is
the one it installs. The download has no total time limit. An install either
links the new version, a complete copy that runs, or leaves the old install as it was; a directory of the new version
left by an earlier attempt is replaced by the copy just downloaded.

`vibest upgrade` does not depend on the directory it is run from, and it never looks up a project. Every process it
starts runs in the install's own directory or in the vibest home: the version query and the package manager in the
directory the install owns (bun's `install/global`, `PNPM_HOME`, the npm prefix), everything else (the new vibest
it hands over to, version probes) in the vibest home. A `package.json`, `.npmrc` or `bunfig.toml` in the directory it
is run from changes neither the version it finds nor what it installs.

## U2. Updating with a Pi root session mid-execution

`vibest upgrade` replaces vibestd with the new version and then asks once whether to restart the running agents (U23). No
keeps them running; `vibest server restart` offers it again later. A restart ends an old Pi root session that is
mid-execution: its harness process ends, the open execution ends interrupted, and vibest queues a message telling it to
continue ("This agent was restarted by vibest; …"), which resumes the same session and conversation with a new harness process, in a new terminal (the old one closed with its harness, S68); the next
execution takes that message and continues the work, and messages still arrive.

## U3. A refused stop leaves the old vibestd serving

When the old vibestd refuses to stop, it keeps serving as before and no new vibestd is started. When it stopped but the
new one did not come up, `vibest upgrade` says so; for an `install.sh` install it rolls back (U16), otherwise it names
`vibest server start` to start one.
Database schema changes are applied atomically in one SQLite transaction when the new vibestd starts. The database of
any release since 0.0.2-beta.17 ends with the tables of a new one (`packages/core/test/released-upgrade.test.ts`).

## U5. A usage limit fails the execution

When a harness hits its usage limit, that execution ends failed with failure kind `limit` and, when the harness's
usage reading reports one, the time the limit resets. The creator gets one notice naming the limit and its reset time.
Nothing else starts: the same harness process stays in its pane, and the next message to the session resumes it on
the same harness. Moving the work to another harness or login is the creator's decision, or a plugin's.

## U6. Restarting agents onto another vibest

`vibest server restart` onto another vibest replaces vibestd, then asks once and restarts the running agents in
place: each harness process ends. The question counts the working agents, which the restart interrupts, and the idle
ones; Enter means yes, also when agents are working. A working agent, a root session or a subagent,
gets the same continue message as in U2 and resumes on it; an idle one gets none and resumes on its next message. Either
resumes in a new pane on the same conversation, with a new harness process and the new integration version.

## U23. Restarting every agent

Agents restart one way, offered by `vibest upgrade` and `vibest server restart` once they replaced vibestd:
every running agent in place, whatever its integration version, the way U6 does: the same conversation, a new harness process, and the continue message only for an
agent that was working. A person restarts the agents of every project; when an agent session runs it, the agents
restarted are those of that session's project. It asks once for the agents, counting those that are working, whose turns the restart interrupts. `--agents`
answers that question yes, and `--yes` skips every question; with no terminal and neither flag no agent is restarted, and one line says so. An agent that cannot be restarted in place (its conversation id is not known, or its harness has no
integration that reports its pid) keeps running; one line gives the number of such agents and their harnesses. With no agent running it says so. A
`vibest upgrade` that finds vibestd
already on that version asks nothing and leaves the agents alone.

## U11. An older release moves onto this version by install.sh

An older release, installed with `install.sh`, with vibestd and Pi agents running, moves onto this version by
`install.sh` of this version and then `vibest server restart`: the restart asks the older vibestd to stop with
`server.stop` and starts this version's; vibestd answers with the new version, the root
session and the subagent restart in new panes with their session and conversation and a new harness process,
sessions are still listed, and so are the issues the older release made. The older release is the last release a
user updates from: its published GitHub release assets and npm tarballs, installed with its own install.sh or npm. A release older than
0.0.2-beta.17 is not updated from: such a machine installs 0.0.2-beta.17 once, then runs vibest upgrade.

The checks that need a release newer than this one (U14 to U19) use a build of this checkout labelled 99.0.0. The
older release (`OLDER_VERSION` in `e2e/src/world/release-build.ts`) moves to each new release once
it is published.

## U13. Installing a channel

`install.sh` installs the newest stable release; when there is none it installs nothing and its message names
`--beta`. `install.sh --beta` installs the newest release of either channel, beta or stable. A first
install ends with `Run vibest in a Git repository to start.`; one that replaces a version does not print it. Checked by
`packages/cli/test/install-sh.test.ts` against a release list on disk.

## U12. This vibest replaces an older release's vibestd

One `vibest upgrade` run by this vibest, while vibestd is an older release installed with `install.sh` whose link already runs this vibest (as an update leaves it), replaces that
vibestd and restarts the running agents: the root session and the subagent keep
their session and conversation, with a new harness process in a new pane, and the new vibestd is no child of a vibest process.

## U14. A download that fails installs nothing

When the new version cannot be downloaded, `vibest upgrade` exits 1 and says the new version cannot take over and that
nothing was installed: the link still runs the version it ran, no new version directory is left, and vibestd keeps
running untouched.

## U15. An archive is installed only when SHA256SUMS lists its SHA-256

`vibest upgrade` and `install.sh` check the archive's SHA-256 against the release's `SHA256SUMS` before anything is
unpacked. When it does not match, or the release publishes no `SHA256SUMS`, or it lists no line for the archive, they
exit 1 naming the checksum and install nothing: the link, the version directories and vibestd stay as they were.
`install.sh` is checked by `packages/cli/test/install-sh.test.ts`. An npm, pnpm or bun install relies on the package
manager's own integrity check (U18).

## U16. A new vibestd that does not start is rolled back

When the new version is installed and the old vibestd stopped, but the new vibestd exits without coming up, `vibest
update` (an `install.sh` install) puts the old version back by itself: the link runs the old version again and the old
vibestd is started again. It exits 1 saying the new vibestd did not start, where its log is, and that it rolled back.
When the old vibestd does not start either, it says so and names `vibest server start`. A new vibestd that is still starting
when vibest stops waiting is not rolled back: `vibest upgrade` exits 1 saying it may still be starting and names the
command that links the old version by hand.

## U17. An install the user cannot write is stopped before the download, with the command that fixes it

For an `install.sh` install, `vibest upgrade` stages the new version beside the installed ones (in `versions/`) and
checks that it can write there and in the link's directory before it downloads anything. When it cannot, it exits 1
naming the directory and the exact command that makes it writable (`chmod u+w <dir>` for a directory the user owns,
`sudo chown "$(id -un)" <dir>` for one another user owns, `-R` for the version directories), and the install.sh line
that installs vibest again elsewhere; the link, the version directories and vibestd stay as they were.

## U18. An npm, pnpm or bun install is updated by its package manager

When a newer version is out, `vibest upgrade` on a vibest that npm, pnpm or bun installed runs that package manager once to
install exactly that version (`npm install -g --prefix <prefix> @vibest/cli@<version>`, `pnpm add -g
@vibest/cli@<version>`, `bun add -g @vibest/cli@<version> @vibest/cli-<target>@<version>`), so the new version is
downloaded once. It runs the package manager that lives beside the install when there is one and otherwise the one on
`PATH`, so an npm prefix set with `npm config set prefix`, which holds no npm of its own, is updated in place. Then the
vibest it installed takes over the update: vibestd answers with the new version and the agents restart, as for an
`install.sh` install. When the package manager fails, `vibest upgrade` exits 1 with its output, says which version the
installed vibest reports, and leaves vibestd running; when it was refused permission (an npm prefix such as `/usr/local`
that root owns), it also names the command to run (`sudo` followed by that install), and then `vibest upgrade`. When it succeeds but the vibest it links does not report the new version (it
put it somewhere else), `vibest upgrade` says so and does not touch vibestd. Checked for npm with node's own prefix, npm with a prefix of its own, pnpm
and bun, on the npm install of `pnpm verify`: each is skipped without this build's npm tarballs, when that package
manager is not on `PATH`, and (npm with node's own prefix) when node has no npm of its own.

## U19. One update at a time

`vibest upgrade` holds a lock in the vibest home for its whole run. A second `vibest upgrade` started meanwhile says it is
waiting for the one running (naming its pid), waits for it to end, and then runs the vibest now installed, which
normally says vibest is up to date; the first installs the new version and replaces vibestd as if it ran alone, and the
new version is downloaded once.

## U20. An older npm install moves onto this version

An older release installed by `npm install -g`, with vibestd and Pi agents running, is moved onto this version by
`npm install -g` of this version and then `vibest upgrade`: it exits 0, vibestd answers with the new version, and the root
session and the subagent restart in new panes with their session and conversation and a new harness process.

## U21. A turn that ends before the restart keeps its reply

After `vibest upgrade` replaced vibestd and the agents on the older integration were not restarted (the person answered
No, or there was no terminal and no `--yes`), an agent on the older integration that ends its turn has its execution
completed with its reply, readable by its creator; the end is not refused for its older protocol and the execution is not closed as lost. A
later `vibest server restart --yes` restarts that agent.

## U22. Each release carries the herdr-app mods that match its vibestd

Each release carries `vibest-herdr-app-layout-<version>.tar.gz`, listed in its `SHA256SUMS`: vibest's herdr-app mods
(`mods/vibest-*`), layout (`layouts/vibest.*`), themes (`themes/vibest-*`) and `keys.json`, built from the same
commit as that release's vibestd, so they send the protocol it accepts. Neither `install.sh`, npm nor `vibest upgrade`
touches the herdr-app home. When vibestd refuses the mods' protocol, the sidebar notes "The vibest layout needs updating
to match vibest" and shows an Update layout button in its footer, next to Settings. Clicking it reads `vibest --version`,
downloads that release's archive and `SHA256SUMS`, checks the checksum, replaces every `vibest-*` mod, `vibest.*`
layout and `vibest-*` theme in the herdr-app home whole, deletes the ones the archive no longer has and merges the
archive's `keys.json` keeping the person's bindings; herdr-app reloads the mods. It never touches `settings.json` or
anything not named vibest. While it runs the button shows progress; a failure shows one short line under it. A first install comes from herdr.dev (`herdr.dev/layouts/vibest-dev/vibest-herdr-app-layout`, the repository vibest-dev/vibest-herdr-app-layout, which each release updates); a copy older than the installed vibest shows the same note and button.
