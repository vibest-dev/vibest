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

When the user accepts the agent restart after `vibest upgrade` (U23), a working Pi root’s execution ends interrupted.
Vibest queues a message telling it to continue ("This agent was restarted by vibest; …"). The next execution takes
that message on the same conversation in a new terminal (S68). Messages still arrive.

## U3. A refused stop leaves the old vibestd serving

When the old vibestd refuses to stop, it keeps serving as before and no new vibestd is started. When it stopped but the
new one did not come up, `vibest upgrade` says so; for an `install.sh` install it rolls back (U16), otherwise it names
`vibest server start` to start one.
Database schema changes are applied atomically in one SQLite transaction when the new vibestd starts. The database of
any release since 0.0.2-beta.17 ends with the tables of a new one (`packages/core/test/released-upgrade.test.ts`).

## U5. A usage limit fails the execution

When a harness hits its usage limit, that execution ends failed with failure kind `limit` and, when the harness
reports one ([H26](harnesses.md#h26-used-quota-and-reset-times)), the time the limit resets: the last one when several windows are used up. The creator gets one notice naming the limit and its reset time.
The same harness process stays in its pane, and the next message to the session resumes it on the same harness. Moving
the work to another harness or login is the creator's decision, or a plugin's.

The time of the reset is the harness's report, or else what its error says: a clock time or a span. When neither gives
one, the execution only fails. A clock time without a zone is in the machine's zone.

When the reset is at most 24 hours away, vibestd makes the session go on by itself: it creates a one-time
[automation](automation.md), named `Go on at the reset: <title>`, that sends the session one message a minute after the
reset. The session itself is its creator, and a session has one at a time. The notice then ends with
`It goes on by itself then.` An execution the session starts before that time, whoever caused it, removes the
automation; so does removing it, by "Don't go on" in the conversation or `vibest automation remove` (the Automation page only
pauses and resumes it). A paused one does not stand in for the next limit. A session archived by then is not woken: the automation
pauses as any with an unreachable target does ([AUTO10](automation.md#auto10-paused-automations-are-repaired-by-the-agent-that-created-them)).

Claude Code can go on by itself: on a claude.ai plan it waits in the open session and continues the task after a reset
less than 24 hours away. That is Claude Code's own setting, "Continue automatically at usage limit" in its `/config`, on
by default; `esc` in its terminal cancels one wait. Vibest does not change it; when Claude Code goes on first, the
execution it starts removes Vibest's automation.

## U6. Restarting agents onto another vibest

An agent restarted after `vibest server restart` (U23) resumes the same conversation in a new pane, with a new
harness process and the new integration version. If it was working, it gets the continuation message in U2. If it
was idle, it is opened again at once and stands idle: it gets no message, starts no execution and asks its model nothing.
An agent started by another agent opens after the one that started it, in the same place as after a message. A limit on
running harnesses ([S9](sessions.md#s9-a-limit-on-running-harnesses)) holds: interrupted work comes first,
and an idle agent for which there is no room right then stays closed until its next message. An agent that was stopped
before the restart stays stopped.

## U23. Restarting every agent

After replacing vibestd, `vibest upgrade` and `vibest server restart` offer to restart an agent only if its loaded
integration pulls messages, its harness reported a process id and Vibest knows the conversation id. The integration
version does not matter. Other agents, including agy and Grok Build, keep running. Vibest reports their count and
harnesses and says when no agents are running.

A person can restart agents across all projects. An agent can restart only those in its project. The question counts
eligible working and idle agents (U6). Enter means yes. No leaves them running. `--agents` confirms only the agent
restart. `--yes` also skips the earlier question about replacing vibestd on `server restart`. An upgrade without a
terminal leaves agents running and says so unless either flag is set.

`vibest upgrade` keeps a running vibestd only when its version, protocol and launch command all match the target.
In that case it asks nothing and leaves agents alone.

## U11. An older release moves onto this version by install.sh

Install this version with `install.sh` over an older release, then run `vibest server restart` and accept both
confirmations (U23). The old vibestd stops through `server.stop` and the new one reports this version. The Pi root and
subagent resume in new panes with their sessions and conversations intact. Existing sessions and issues remain listed.

For versions older than 0.0.2-beta.17, install 0.0.2-beta.17 once before running `vibest upgrade`. The checks use the
published assets and npm tarballs pinned by `OLDER_VERSION` in `e2e/src/world/release-build.ts`. Checks needing a newer
release use this checkout built as `99.0.0`.

## U13. Installing a channel

`install.sh` installs the newest stable release; when there is none it installs nothing and its message names
`--beta`. `install.sh --beta` installs the newest release of either channel, beta or stable. A first
install ends with `Run vibest in the folder you want to work in.` (or `Then run vibest in the folder you want to work in.` after the `PATH` line); one that replaces a version does not print it. While its
bin folder is not on `PATH`, it prints the line that adds it for the person's zsh, bash or fish and says to open a new
terminal; it never writes a shell file itself. Checked by
`packages/cli/test/install-sh.test.ts` against a release list on disk.

## U12. This vibest replaces an older release's vibestd

If the `install.sh` link already points to this version but the old vibestd is still running, one `vibest upgrade`
replaces it. The new vibestd is not a child of a `vibest` process. Accepting the agent restart (U23) preserves the root
and child sessions and conversations in new panes.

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

If the new vibestd exits before it is ready on an `install.sh` install, `vibest upgrade` restores the old link and
restarts the old vibestd. It exits 1 with the startup failure, log location and rollback result.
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
new CLI takes over: vibestd answers with the new version and agent restarts follow U23. When the package manager
fails, `vibest upgrade` exits 1 with its output, says which version the
installed vibest reports, and leaves vibestd running; when it was refused permission (an npm prefix such as `/usr/local`
that root owns), it also names the command to run (that install with `sudo`, and with the package manager's own
`bin` in `PATH`, which `sudo` does not search by itself), and then `vibest upgrade`. When it succeeds but the vibest it
links does not report the new version (it put it somewhere else), `vibest upgrade` says so and does not touch vibestd.
Checked for npm with node's own prefix, npm with a prefix of its own, pnpm and bun, on the npm install of `pnpm verify`: each is skipped without this build's npm tarballs, when that package
manager is not on `PATH`, and (npm with node's own prefix) when node has no npm of its own.

## U19. One update at a time

`vibest upgrade` holds a lock in the vibest home for its whole run. A second `vibest upgrade` started meanwhile says it is
waiting for the one running (naming its pid), waits for it to end, and then runs the vibest now installed, which
normally says vibest is up to date; the first installs the new version and replaces vibestd as if it ran alone, and the
new version is downloaded once.

Only the command that replaces vibestd starts the new one. `vibest upgrade` and `vibest server restart` hold a second lock
from before they stop vibestd until the new one answers, or the old one again after a roll back. While it is held and no
vibestd answers, every other command that would start vibestd, and a linked environment that connects again over ssh, waits
for the one it starts. A command that is cut off gives the lock up, and the next command starts vibestd. Before the
replacement nobody waits: when no vibestd runs, a command started during the download starts one at once, and the upgrade
then replaces it. Two cases are not covered: the first upgrade of an `install.sh` install onto the release that brings this
lock, because the older vibest does the replacing, and an upgrade over ssh (`vibest environment upgrade`), which itself
starts vibestd in the ssh login. Checked by `go/cli/server_test.go`.

## U20. An older npm install moves onto this version

Install this version with `npm install -g` over an older npm release and run `vibest upgrade`. It exits 0 and vibestd
reports the new version. Accepting the agent restart (U23) preserves the Pi root and child sessions and conversations
in new panes with new harness processes.

## U21. A turn that ends before the restart keeps its reply

After `vibest upgrade` replaced vibestd and the agents on the older integration were not restarted (the person answered
No, or there was no terminal and neither `--yes` nor `--agents`), an agent on the older integration that ends its turn has its execution
completed with its reply, readable by its creator; the end is not refused for its older protocol and the execution is not closed as lost. A
later `vibest server restart --yes` restarts that agent if it is eligible (U23).

## U22. Each release carries the herdr-app mods that match its vibestd

Each release carries `vibest-herdr-app-layout-<version>.tar.gz`, listed in its `SHA256SUMS`: vibest's herdr-app mods
(`mods/vibest-*`), layout (`layouts/vibest.*`), themes (`themes/vibest-*`) and `keys.json`, built from the same
commit as that release's vibestd, so they send the protocol it accepts. Neither `install.sh`, npm nor `vibest upgrade`
touches the herdr-app home. The archive's mods carry that release's version; mods built from the repository carry none.

The sidebar shows an Update layout button in its footer, next to Settings, when the running vibestd is newer than the
installed layout or refuses its protocol. The first is the ordinary case after `vibest upgrade`: the button appears once
the new vibestd answers, without a restart of herdr-app, and its tooltip names both versions ("Layout 0.0.5, vibest
0.0.6"). For a refusal the sidebar also notes "This layout doesn't match your Vibest". An accepted layout as
new as vibestd or newer, or one without a version, shows no button. vibestd's version is the one it says itself, in
`server.ping` or in its refusal; no `vibest` has to be on `PATH`.

Clicking the button downloads the archive and `SHA256SUMS` of the running vibestd's release, checks the checksum,
replaces every `vibest-*` mod, `vibest.*` layout and `vibest-*` theme in the herdr-app home whole, deletes the ones the
archive no longer has and merges the archive's `keys.json` keeping the person's bindings; herdr-app reloads the mods. It
never touches `settings.json` or anything not named vibest. While it runs the button shows progress; a failure shows one
short line beside it.

A first install comes from herdr.dev (`herdr.dev/layouts/vibest-dev/vibest-herdr-app-layout`, the repository
vibest-dev/vibest-herdr-app-layout, which each release updates); a copy older than the running vibestd shows the same
button.
