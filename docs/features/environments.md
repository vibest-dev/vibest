# Environments

An environment is one Vibest home with its own vibestd, database and stable lowercase UUID v4. A and B below
are environments, not necessarily separate hosts. See [Multiple environments](../design/multi-environment.md).

## M1. Adding an environment and running there

`vibest environment add <name> --ssh <address>` connects A to B over SSH; `vibest environment add <name> <address>` means
the same. B records A as a remote. Two environments may
share a display name; adding B twice fails with `EnvironmentAlreadyAdded`. `vibest environment ls` returns A's
`environmentId` at the top level and only its peers in `data`. Commands take B's name or its UUID from that list, never its SSH target. When
several environments have the name, the command asks which one in a terminal, and otherwise fails and lists them with their UUIDs.

From a session on A, `vibest run --environment <environment> -- 'Check the build'` starts a session on B. The result
identifies it by B's `environmentId` and its bare `sessionId`. A's project list of sessions includes it once. A message
back carries separate `<session-id>` and `<environment-id>` tags.

Both sides pick a network fetch URL (GitHub CLI default, then `upstream`, then `origin`, then the others by name).
Matching handles different URL forms, case, ports, `www.`, SSH aliases and the SSH-over-443 hosts for GitHub,
GitLab and Bitbucket. A checkout with no network remote cannot be used for a remote run.

## M25. Letting in an environment or a phone with a code

For a phone, and for two environments with no SSH between them. The user runs `vibest environment invite` on B. In a
terminal it prints a QR code for a phone, then one command for another environment,
`vibest environment add <B's name> --invite <code>`, and a line saying that it gives control of B. A script reading the
output gets the command alone. The link in the QR code is `url` in the answer of `vibest api environment.invite`.
The desktop client shows the same QR code and link from Settings → Environments → Devices ("Connect…") or "Connect a
phone" in the command palette, counts down to its expiry, closes once the phone connects, and lists and removes devices
there.

For an environment, the user runs that command on
A and B is added as in M1, connected, over an encrypted peer-to-peer connection ([iroh](https://www.iroh.computer/)):
direct when the networks allow it, through a relay server otherwise. `vibest environment add <name>` alone asks
for the code in the terminal, so it stays out of the shell's history; without a terminal it fails. A code given as an SSH
address is refused, and so are an address and a code together.

- It works once, within 10 minutes, and only while B's vibestd keeps running. The code for an environment and the one for
  a phone end together: using one ends the other. A used, expired or wrong code is refused.
- It pairs one direction: A reaches B. For the other direction, invite from A as well.
- Only the user can invite or revoke. An agent's session, a CodeMode script and another environment are refused.
- `vibest environment ls` on B lists A under `guests`, by the name B gave it with `vibest environment add`, else by A's own;
  `vibest device ls` says the same name. `vibest environment revoke <environment>` there forgets A, closes its
  connection at once and refuses the next one; A then shows B as `unreachable` and stops trying.
  `vibest environment remove <environment>` on A forgets B only on A.
- `vibest device ls` on B lists every computer, phone and tablet that came in by a code and whether it is connected, a phone
  or tablet with the day it was last used. `vibest device remove <device>` ends the access of any of them, as a revoke does.
  Only the user can run them.
- After either side restarts, A reconnects by itself and queued messages arrive as in M2.
- `vibest environment upgrade <environment>` works while B's vibestd runs (M21). `vibest environment login` and `--install` work over
  SSH only and say what to do instead.
- vibest adds a machine to A's hc or herdr over SSH only. B's hc terminals show on A once A's hc has that machine; herdr
  cannot show them. `vibest read --environment <environment>` shows a session's screen either way.
- vibest must already run on B: after B reboots, start it there first.

`"relays": ["https://relay.example.com"]` in `vibest.json` limits this environment to the listed iroh relays. Vibest
reads the list when it opens the endpoint. Restart vibestd to apply edits to an active endpoint. If the other
environment uses a relay outside the list, the connection fails and the error names that relay. Add it to the list,
or set the same relays on both machines and pair again. Without `relays` this side dials any relay. The public iroh
relays and lookup service see both machines' public keys and network addresses, never the content.

### A phone

The Vibest app scans the QR code or takes the pasted link; the phone's own camera opens the link in the app, which asks
before it uses it. The app connects to B's public key and gives the code and the phone's name. B writes the phone's public
key down, and from then on that key lets the phone in: there is no account, no token and no other program, and no port is
open on either side. The phone makes its key pair once, for all its environments, and keeps the secret half in its key
store. Letting the same phone in again changes its name and keeps its place in the list.

- The phone is in when the app shows B's projects, and when the same link is refused the second time.
- It stays in over restarts of vibestd and of the phone. 30 days without use end it, as `vibest device remove` does.
- It acts as the user on B, as the web UI does ([D18](server.md#d18-web-ui-sign-in)), and also reaches the environments
  that B reaches. It gets no page and no sign-in link of the web UI: that sign-in stays on B, as it would outlive the removal.
- Removing the environment on the phone ends the phone's own place in B's list. When B does not answer then, the app says
  that B still lists the phone and how to remove it there.
- A phone that is removed says that it was signed out, in one sentence, and stays signed out until it scans a new code.
  When another environment of the phone reaches that one, the phone goes on showing it through there, and says both.
  Removed while it is offline, it learns that when it connects again. When vibestd was restarted in between and nobody
  else is left who may connect, vibestd no longer listens, and the phone says that the environment does not answer.
- The app holds one connection per environment and one event stream in it. It ends the stream when the app goes to the
  background and connects anew when it is back. A connection without a sign of life for 45 seconds is replaced. While it
  cannot connect it tries again every 3 seconds, later every 30, and at once when the phone's network is back. It says
  why in one sentence: the environment is asleep or offline, the phone has no internet, or the versions differ.
- The chat needs an operation that Vibest has since 0.0.9. An older environment can be opened, and its agents' pages name
  the version it needs.

vibestd loads iroh and opens its network socket only when it has a guest, a phone, a live invite or an environment added
by code. Checked by `packages/cli/test/integration/server/environment-invite.test.ts` and `phone.test.ts` over a fake iroh
network; no test in the repository contacts a relay.

## M8. A remote execution end sends nothing

An execution ending on B queues no message for A. `vibest result <id> --environment <environment>` reads the reply from B.

## M2. Messages survive a lost connection

A session B runs for A can return a queued message to a linked recipient on A even while A is down.
B uses its outbox for that origin even if B also has a connection to A. A accepts the message once after
reconnecting. A normal forward in the other direction needs a live connection: A does not save it to send later.
`--steer` requires a live management call; it is not an outbox delivery mode.

## M3. Two origins on one B

B separates the sessions that call it by environment UUID, even when their names or session IDs match. A session on A can
manage work it started on B; an explicit messaging link does not grant management. A accepts a return only if the recipient
has a link to B or the sender has a link to that recipient. It logs a missing grant and tries to notify the sender
of a rejected send. A request from a peer cannot be forwarded to a third environment.

A person is not separated: at every environment connected to B they see and manage the sessions of B as at B itself,
whoever started them. With C also connected to B, `vibest ls --environment <B>` on C lists the agents A started there, and
`result`, `read`, `send`, `stop` and `archive` reach them. An agent on C gets `SessionNotFound` for them.

## M4. Removing and re-adding an environment

`vibest environment remove <environment>` stops A's connection without ending B's agents. Re-adding the same UUID under a
different name lets A receive a pending return once. A different environment with the old name does not inherit it.

## M5. Clear failures

A missing identity beside existing database data, a different database owner or a different readable host fingerprint blocks
startup. A fresh home gets its own UUID. Copying a home to another host does not create a second environment.
See [identity and storage](../design/multi-environment.md#identity-and-storage).

An unknown name or UUID gives `EnvironmentNotFound`. A malformed target ID fails rather than running locally. Adding self
fails. A failed handshake can report `EnvironmentIncompatible` or `EnvironmentUnavailable` before B's UUID is known.
The SSH command looks for vibest on the interactive login shell's PATH, allowing 8 seconds for that shell.

The five connection states are `connecting`, `connected`, `needs_login`, `needs_upgrade` and `unreachable`. A different
UUID answering at the saved target is `unreachable`, not a replacement. A retries a dropped connection immediately,
then backs off from 250 ms to 30 s. A login failure waits 2 minutes, then 5, then 10 between retries. After 45 s of
silence the pipe closes. Ordinary calls wait up to 30 s while connecting; otherwise an offline peer fails at once.
`vibest environment login <environment>` lets SSH ask the person for a password or code in the terminal, shares the login
for 10 minutes of disuse and requests an immediate reconnect. When the screen is unlocked or the computer wakes
unlocked, the desktop app requests an immediate reconnect for every peer that is not connected, and vibestd also asks
herdr-core to dial its mirror when it is still waiting.

## M11. A project of several repositories in another environment

`vibest run --environment <environment> -- <prompt>` from a project of several repositories (a folder of git repositories) starts the session in B's
one project that holds exactly those repositories, in one worktree with A's folder names, each repository detached at
A's commit. B lacking one of the repositories refuses naming it and `vibest project add`; B lacking a commit
refuses naming the checkout and the commit; several such projects on B are listed and refused; nothing is started on
B for a refused run, and A handles the refusal as in M17. A reads the folder at each run, so a repository cloned beside a running project is included. Folder
names that would collide on B's file system are refused. A single-repository project runs as in M1, at A's commit
even when B keeps that checkout inside a project folder.

## M12. Different releases

A connects to a different release if B speaks the same generation and offers the required link operations.
Otherwise a saved B is `needs_upgrade` in `vibest environment ls`. For a generation mismatch, `why` names B's
release and the next step: `vibest environment upgrade <environment>` when B is older, `vibest upgrade` here when B is
newer, or install one release on both environments when the versions match. A missing optional operation fails
only that call. An incompatible run starts nothing. A keeps trying and reconnects when B becomes compatible. An event
A does not know yet is skipped on A's own stream, and the web UI, the phone app and the desktop app skip an event or a
message part they do not know; everything else keeps arriving, a known one with new fields included. A direct read of a
named environment (`--environment`) keeps unknown events and message parts. The CLI prints what A returns.
Checked by `packages/cli/test/integration/server/environment-releases.test.ts` against a fake B that answers `server.ping` with
another generation and version; no E2E check builds a second release for it.

## M21. Updating B from A

### B added with an invite code

`vibest environment upgrade <environment>`, run by the user (an agent session is refused), asks B's vibestd to upgrade itself
to A's exact version, also when B speaks another generation. The command and A's vibestd must be the same version;
otherwise nothing is sent and the command says what to run first. In a terminal it asks first whether to restart the
agents running on B, where Enter means yes. B downloads that version from where its own vibest was installed (GitHub
releases, or its npm registry) and replaces its vibestd as `vibest upgrade` there does; the connection drops, and A
waits up to 90 seconds for B to answer with this version, then up to 30 seconds for the connection; the command fails
and says which of the two is not confirmed. On success it prints the environment, connected, as one line of JSON. When B
cannot upgrade (no published release, a development checkout, no free space), nothing else changes and the command shows
what B said; `upgrade.log` in B's vibest home (`~/.vibest` by default) keeps the whole output. A B on a newer vibest is
refused with `vibest upgrade` here as the next step. B must be online with its vibestd running: only a B added over SSH
can be upgraded without that. Only an environment B accepted can ask, and only for a newer release from B's own source.
Checked by `environment-releases.test.ts` and `environment-invite.test.ts` in `packages/cli/test/integration/server/`,
and `go/cli/upgrade_test.go` for the install on B.

### B added over SSH

`vibest environment upgrade <environment>`, run by the user, brings B to A's exact version over B's saved ssh target, also
when B speaks another generation or B's vibestd does not answer: A sends B the published release archive for B's
platform, B checks its SHA-256 against the release's before anything is replaced, B's vibestd is replaced as by
`vibest upgrade` there, and, once it was replaced, the command asks in a terminal whether to restart the agents running
on B ([U23](update.md#u23-restarting-every-agent)), where Enter means yes; after a no, or without a terminal, they keep
running. Then A reconnects at once, so `vibest environment ls` shows B connected on this version when the command
returns. An upgrade run on B itself ends the same way: A sees B's vibestd stop, shows B `connecting` and reconnects by
itself. Checked by `packages/cli/test/integration/server/machines-connect.test.ts`. A version with
no published release (a development build), a B on a newer vibest and a B whose version cannot be read are refused, and
nothing is changed on B.
B keeps exactly one vibest install. A B with no vibest, or whose one vibest is where install.sh puts it
(`~/.local/bin/vibest`), gets the archive as above. A B whose one vibest is a link into a bun or npm install
is upgraded the way it was installed: B's package manager installs this exact version from the npm registry B reaches,
nothing is sent from A, and the command says so before it runs it; when that fails, the command shows what the package
manager said and names the other way (remove that install there, then run again to send the archive). A B with several
vibest installs on `PATH` is refused, naming each on its own line with its version (or that it cannot be read) and the
command that removes it: with `sudo` where the user on B cannot write, and also removing a link somebody made by hand
(an entry that is no link, a wrapper script or a copy, is named as managed by another tool instead). So is a B whose one
vibest is neither of the two kinds, which includes one reached through a wrapper script (pnpm's, a version manager's
shim): nothing is changed there, vibest does not choose which install to keep, and the message says to
upgrade that vibest there the way it was installed or remove it and run again.
`vibest environment add <name> --ssh <address> --install`, when B has no vibest or an older one, installs this version on B the same
way and adds B, connected, also when B already speaks this generation and a plain add would connect on the older
release. Without `--install`, an add that cannot connect because B has no vibest or an older one fails without a
terminal naming `--install` and records nothing; in a terminal it asks first. A B with a newer incompatible vibest
gets the message to update this environment, with no install offer.
M21 uses the published build pinned by `OLDER_VERSION` in `e2e/src/world/release-build.ts`. It runs in release and
manually started E2E jobs, not on pull requests.

## M24. hc for a B with no terminal runtime

After `vibest environment add <name> --ssh <address>` connects, a B that reports no terminal runtime online (hc, herdr or Rex)
can get hc from A: in a terminal the add asks `<name> has no terminal runtime. Install hc there? [Y/n]`, where
Enter means yes, and `--install` answers yes without asking, as it does for vibest itself. Yes runs `hc machine add --name <name> --install
<address>` on A, which copies A's hc there and starts it, so B's hc comes online and A shows B's terminals as in M6.
A B with a runtime online gets nothing installed, and nothing is ever installed on A. Without a terminal and without
`--install`, or on a no, the add still succeeds and a note names `hc machine add --name <name> --install <address>`. When
A has no hc to copy, nothing is installed and the note says to install herdr-core on A first. A note on either side
suggests `hc server start` only where hc is installed; where it is not, it names hc's installer.
Checked by `go/cli/environment_test.go` and `packages/runtime-herdr-core/test/runtime-herdr-core-errors.test.ts`; no
E2E check runs hc's own install over ssh.

## M13. Choosing B's project

When B has several projects holding A's repositories, B refuses `vibest run --environment <environment> -- <prompt>` listing each with its id and
folder and saying to pass `--project`. `vibest run --environment <environment> --project <project> -- <prompt>` runs in
that project (ID, unique ID prefix of at least eight characters or folder name), which must still hold exactly A's repositories at A's commits; another project's URL spelling does not
affect it.

## M14. Cloning a project

`vibest project clone <url> --environment <environment>` clones the repository on B into `~/code` of B under the repository name, or into
`--directory`, an absolute path on B, shows git's progress, and prints the new project of B.
Without `--environment` it clones here, and a relative `--directory` is from the caller's folder. The user or an agent may run it; vibest never clones by itself. A folder that is
not empty is refused. It clones the default branch: a run on B still needs A's commit there.

## M9. Listing another environment's harnesses and models

`vibest harness ls --environment <environment>` asks B each time, including plugins available only there, and
`vibest harness models <harness> --environment <environment>` lists B's models for that harness, so a run on B can name
`--model`. An unknown or disconnected peer gives an error, not a local or empty list.

## M6. B's herdr-core terminals on A

When both sides use hc, the runtime plugin mirrors B's core as an hc machine. A can show B's terminals under
their hc addresses and follow a rename; a run on B repairs a missing mirror, while listing and reading only note it. Typing there starts an execution on B.
While A's herdr-core does not run or does not reach B's, such as when it needs a login, `vibest environment ls` and the
clients say so with the command that helps. They stop saying it once herdr-core is back or has reached B again, without a
restart.
Removing B drops a mirror no other environment needs. The hc name and address never route a Vibest call.

## M23. B's runtime status follows B

`vibest environment ls` shows each of B's runtimes as B reports it now. B pushes a change of a runtime's status
(online, offline or blocked, with a reason) over the open link, so a runtime that starts or stops on B after the link
opened shows on A without reconnecting. When B's hc comes online, A mirrors B's core and a session's row gets A's hc
address; when it goes offline, A lists it offline and the row keeps B's address. A lost link leaves B's last reported
statuses; the environment's own status shows the link.

## M26. What the apps show of a disconnected environment

While B is not `connected`, whatever the reason, herdr-app's vibest layout, the web UI, the phone app and the desktop app
keep the attention items and automations they last read from B, also on a project's Overview. Each is grey and says
`disconnected`, still counts as waiting for the person, and cannot be answered, dismissed, paused, resumed, run or
removed until B is back. Removing B takes its items and automations away. herdr-app offers Open session only for a
terminal it can still show. In the web UI and the phone app a session of B stays readable; sending to it, Stop and
Archive are off until B is back, and what was typed stays. herdr-app shows no live state for an agent of B and dims
it, and the start page of a project on B says that B is disconnected. The rule is `isDisconnected` in
`packages/state`; the `live` fixture keeps the desktop's Rust copy equal ([client state fixtures](../testing/client-state-fixtures.md)).

## M10. Environment load

`vibest status` reports local load. `vibest api experimental.environment.load --environment-id <environment-id>` asks B for
its usable cores, CPU utilization over 200 ms, total and available memory, and working executions. Agent sessions
can read both. B has 3 s to answer; an unavailable or incompatible peer is not reported as idle. Local status returns
`load: null` on failure or after one second. Readings are reused for 5 s, not stored or polled. On macOS available memory
includes free, inactive and speculative pages. Linux uses MemAvailable, CPU affinity and the tightest cgroup
limits up to the root, counting reclaimable page cache as available.

## M7. B's herdr sessions on A

For herdr, a remote run opens in B's `default` session. A's plugin saves a herdr machine for it on the first `vibest run --environment` (or a connect), not on a listing. The profile
survives B's detached server restarting; a server that is not its own session leader gets a restart note instead.
Typing there runs the agent on B. `vibest run --environment` repairs a missing profile, `vibest ls` only notes it; removing B removes the matching profile.

## M15. Host kind

Each vibestd detects its host kind once at startup and keeps it in memory: `server`, `cloud`, `linux`, `desktop`,
`laptop`, `mac-mini` or `mac-studio`. `server.ping` reports it as `kind` (`server.kind` in `vibest status`).
B reports `kind` in `remote.hello`. A exposes it when known in `environment.updated`, `vibest environment ls` and
`vibest ls` (`environments`). It identifies neither the environment nor a runtime.

## M16. A session belongs to the environment that runs it

B stores and dispatches the session. A stores no replica. A keeps its messaging links and, with `run --issue`, a
reference on A's issue. B does not receive that issue. `vibest issue get <n>` can show
B's session. A project-scoped `vibest ls` gives each peer 3 s to supply its rows and reports connection states
separately. Equal session IDs in different environments stay distinct across pages.

Use a bare ID or unique prefix within the chosen environment: `vibest send --environment <environment> <id> -- 'Hi'`,
`result`, `read`, `interrupt`, `stop` and `archive`. Without a target, lookup is local. Links and issue membership
take the full ID alone: the CLI looks for the session here first, then in each connected environment (S67, P10).

A lost answer is not proof of failure. Check B before repeating a write. Retrying the same admitted run or send
with the same request ID does not create another session or message.

## M17. B refuses a session

A missing repository, project, commit, runtime or agent prevents a start and reaches A as a failure. A does not
record a successful run. A failed reply after admission is different (M16).

## M18. B restarts with a session waiting

A session admitted on B but waiting for a slot starts after B restarts and a slot opens, without another run from A.
Its message reaches A once.

## M19. Archiving a session on B

`vibest archive <id> --environment <environment>` archives the session on B. If B is disconnected, A cannot archive it
locally or schedule the archive. A user can also route `project.archive` to B by UUID; a session on A cannot
archive a project outside its own environment.

## M22. Routing a call to another environment

On Unix and authenticated TCP, `vibest-environment-id` selects the destination by UUID. Omission or self means
local; unknown, malformed or conflicting targets never fall back to local execution. A peer applies its own access
checks to the forwarded caller. The header selects B for operations such as `issue.list`, `attention.resolve`
and `experimental.environment.load`. HTTP event envelopes identify their source with `environmentId`,
including each `server.connected`. Read that source's lists again on reconnect, and only that source's: a client whose
read of one environment is slow or fails retries that read alone and keeps following the events of the others.

`session.run` rejects the routing header, even for self. It runs on A and takes placement from `environmentId` in
the body. The CLI's `--environment` sets that field for `run`. Process-local calls (including `server.ping`,
`server.stop`, `server.upgrade`, `hook.*`, `inbox.*`, `session.attach`, `session.claim`, `debug.heapDump`,
`experimental.agent.restart` and `experimental.codemode.execute`)
and link management (`environment.add`, `environment.invite`, `environment.revoke`, `environment.connect`,
`environment.upgrade`, `environment.remove`, `device.*`, `remote.*`) are not forwarded.

## M20. A handoff stays in the owning environment

`vibest handoff <id> --environment <environment> --harness <h>` asks B to change the carrier of a session on B.
It does not move a session from A to B. Without a target the command looks up the session locally.
