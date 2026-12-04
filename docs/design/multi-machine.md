# Multiple machines

Every machine runs its own vibestd. vibest mirrors herdr-core: each vibestd has its own id and name (hc `core.json`).

## Identity: `<home>/identity.json`

```json
{ "id": "6f1c…-UUIDv4", "name": "mac-mini", "machine_id": "CE07E143-6F61-59EE-8C81-950A88D74A2A" }
```

- `Layout.identity` is `<home>/identity.json` beside `vibest.db`, so `VIBEST_HOME` moves it. It is state, not
  configuration: `vibest.json` stays the config, and nothing reads identity from it.
- `id`: UUIDv4, what this vibestd presents to another one. `name`: the host name without a domain suffix when the id
  was made, fixed afterwards. `machine_id`: the host's hardware id when the id was made, or `null` when it could not be
  read.
- vibestd reads it at start while holding its start lock (`host.lock(layout.serverInfo)` in `serve.ts`), before it
  opens the database, so two starts at once never both make one. Writing is a temp file in the home
  (`identity.json.<pid>.tmp`, fsynced) renamed over `identity.json`, so a reader sees the old file or the new one. A
  file that exists but does not parse, or has no valid UUID `id`, stops vibestd with "<path> is not a vibest identity
  file: move it aside and start again"; vibest never rewrites a file it cannot read.
- It survives restarts and `vibest update`. Replacing `vibest.db` alone keeps the identity; deleting
  `identity.json` gives a new one at the next start.
- The host id is read by the platform layer (`packages/platform-bun/src/bun.ts`): on macOS `IOPlatformUUID` from
  `ioreg -rd1 -c IOPlatformExpertDevice` (the value hc stores); on Linux the first line of `/etc/machine-id`, else of
  `/var/lib/dbus/machine-id`. Anything else, a read that fails, is empty or takes more than 2 s: unreadable.

| stored `machine_id` | host id read now | what happens                                                                                                |
| ------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------- |
| (no file)           | any              | the file is made: a new id, this host name, the host id read (`null` when unreadable)                       |
| X                   | X                | nothing                                                                                                     |
| X                   | Y, different     | a new id, this host name, `machine_id` Y; the warning "this home came from another machine: a new identity" |
| `null`              | readable         | `machine_id` is filled in, the id kept                                                                      |
| any                 | unreadable       | nothing; the id is kept and vibestd logs "host id unreadable: identity kept"                                |

A home copied or restored onto another host gets a new id at its first start there, so two hosts never present the
same id, except where neither can read a host id (a container without `/etc/machine-id`). Data is kept: the new id only
changes what this vibestd presents to others.

## The remote caller and `vibest connect`

Machine A's vibestd reaches machine B's vibestd through one long-lived pipe: `ssh <target> … vibest connect` on B
joins its stdin and stdout to B's vibestd socket, starting B's vibestd when it is not running. Over the pipe A speaks
the ordinary RPC protocol (`packages/client/src/pipe.ts`: a socket over the child's stdin and stdout, pinged every
5 s, dead after 10 s without a frame, no reconnect of its own).

Every request on the pipe carries `vibest-caller: remote`, `vibest-remote: <A's identity id>` and, when it acts for a
project, `vibest-remote-project: <A's project id>`. B refuses every remote request except `Ping` and `Remote.Hello` until
that id has a `remote` row, and refuses every method not in `REMOTE_CALLS` (`packages/protocol/src/access.ts`). A forwarded
call (`FORWARDED_CALLS`: `List`, `Get`, `Send`, `Interrupt`, `Stop`, `Archive`, `Peek`) also carries `vibest-remote-by`, which is
`user` or the id of the session on A that made the call, and B refuses it without that header. A session `X` reaches
on B only the sessions whose `origin_session` is `X` (`List`, `Get`, `Send`, `Interrupt`, `Stop`, `Archive`, `Peek`), and what it
sends them is signed with `X`; `user` reaches every session A's project started there. This
scopes by mistake, not by trust: whoever can run the ssh command already acts as that user on B.

`Remote.Hello { id, name, callsMe }` answers B's `{ id, name, version, kind?, runtimes? }` and upserts the `remote` row with `id` and `name`
(not for B's own id: A refuses dialing itself; `callsMe` is not stored). As in herdr-core, B has no command to show
or forget the vibestds that dial it: the `remote` table is the line's own record, and the user manages machines from A (`vibest machine`).

`vibest connect` and `vibest machine` are the user's: `userOnly` refuses them for agents, and the
guard refuses them in an agent's shell.

## Machine kind

Each vibestd detects its own machine `kind` once in memory at startup (`packages/server/src/machine/kind.ts`, platform probe in `packages/platform-bun/src/host-kind.ts`) and caches it for the lifetime of vibestd. Nothing is stored in the database or event ledger.

Canonical kinds (`MachineKind` in `packages/schema/src/machine.ts`): `server`, `cloud`, `linux`, `desktop`, `laptop`, `mac-mini`, `mac-studio`.

- **`VIBEST_MACHINE_KIND`**: when set to one of the 7 canonical kinds (case-insensitive, trimmed), wins over OS detection without running probes. Invalid values are ignored.
- **macOS (`darwin`)**: probes `"product-name"` from `/usr/sbin/ioreg -rd1 -n product` (2 s timeout), falling back to `/usr/sbin/sysctl -n hw.model` when `ioreg` yields no recognized model: `Mac mini` / `Macmini*` → `mac-mini`, `Mac Studio` → `mac-studio`, `MacBook*` → `laptop`, `iMac` / `Mac Pro` → `desktop`, else `server`.
- **Linux (`linux`)**: kernel release (`os.release()`) containing `microsoft` (case-insensitive, WSL) → `linux`; else DMI `/sys/class/dmi/id/sys_vendor` or `product_name` matching cloud/virtualization markers (`amazon ec2`, `google compute engine`, `virtual machine`, `hyper-v`, `azure`, `digitalocean`, `hetzner`, `vultr`, `linode`, `alibaba`, `tencent`, `oracle cloud`, `qemu`, `kvm`, `vmware`, `virtualbox`, `innotek`, `xen`, `parallels`, `openstack`, `racknerd`, `ovh`, `scaleway`, etc.) → `cloud`; else Apple product-name match (e.g. Asahi Linux on MacBook/Mac mini/Mac Studio/iMac/Mac Pro); else SMBIOS `/sys/class/dmi/id/chassis_type` (portable/laptop codes `8, 9, 10, 11, 14, 30, 31, 32` → `laptop`, desktop/tower codes `3, 4, 5, 6, 7, 13, 15, 16, 35, 36` → `desktop`, server/rack/blade codes `17–24, 28, 29` → `server`); else `server`.
- **Other platforms or probe failures**: fall back to `server`.

Exposure:

- **Local machine**: `daemon.ping` (`machineKind`), `vibest status` (`server.machineKind`), and `watch.subscribe` `Snapshot` (`machineKind`).
- **Remote machines**: B reports its detected `kind` in `remote.hello`. A keeps the last reported `kind` in memory per machine entry (omitted when B has not yet connected since A started, or cleared when a `different` vibestd answers) and exposes it on `machine.add`, `machine.list` (`vibest machine ls`), `session.list` (`machines`), and `watch.subscribe` (`Snapshot.machines` and `Machine` events).

## Machines: A dials B

`vibest machine add <name> <ssh target>` (user only) connects once, with a 30 s limit: `Ping` (the protocol must be
this one, else `MachineIncompatible` "<name> runs vibest <v> (protocol <n>); run vibest update on <name>"), then
`Remote.Hello`. Only then is the `machine` row inserted, with B's identity id, and that first connection becomes the
supervised one (add dials once); a failure records nothing. It is refused when B answers this vibestd's
own id ("<name> is this vibestd") or an id another row already has (`AlreadyAdded`: "this is the vibestd already
added as <name> (<id8>); use that name"), decided from the result of the `INSERT … ON CONFLICT DO NOTHING`.
`vibest machine ls` shows each row with its connection state and its load, and `vibest status` shows this machine's load (`Machine.Load` with no machine). Another machine is asked over the remote link (capability `load`) and measures itself; one that is not connected, runs an older vibestd or does not answer in 3 s fails with `MachineUnavailable` or `MachineIncompatible`, which `machine ls` shows as `loadError` instead of `load`. A reading is cached for 5 seconds and not stored. `vibest
machine rm` stops the connection and deletes the row (`UnknownMachine` when there is none), with no checks: agents and undelivered messages stay on B.

The ssh command is `ssh -o BatchMode=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=3 [-p <port>] <target>
<line>` (`sshArgv`, `packages/server/src/machine/machines.ts`), found on vibestd's `PATH`; ssh resolves the target, so
`~/.ssh/config` applies, and a login that needs a password or a new host key fails with ssh's message. ssh runs the
line without a login shell, so its `PATH` lacks the user's directories: the line first asks B's login shell for its
`PATH` (`$SHELL -lc env`, whose banners and rc output stay in the capture and never reach the RPC stdout), puts
`$HOME/.local/bin` and that `PATH` in front of its own, and exports it, so `vibest connect`, the `vibestd` it starts and
that vibestd's harnesses and runtimes find what a login terminal finds. It then finds vibest with `command -v vibest` and runs `vibest connect`; exit 127 is reported as
"vibest is not installed on <name>". A name is letters, digits, `-`, `_`, `.`; a target has no `:` before `@` (a
password), no space, no leading `-`, no control character, at most 1024 bytes.

`Machines` keeps one connection per row, started when vibestd starts and when a machine is added; the child is spawned
by the platform layer (`MachineTransport`). Each connect runs `Ping`, then `Remote.Hello`, whose id must equal the row's
`remote_id`, then writes `connected_at`. A drop is retried on herdr's ladder, 0.5 s doubling to 120 s, reset after
60 s connected. A protocol mismatch or a different vibestd stops the retries until vibestd restarts or the machine is
added again: "<name> now answers as a different vibestd (<id8>): its database was replaced or the target points
elsewhere; remove the machine and add it again". `remote_id` is never updated in place. Connection state
(`connecting | connected | unreachable | different`, since, reason) is memory only, one entry per row.

Known limits: `vibest machine rename` and a "connect now" command are not built; a machine that stays unreachable
notifies nobody.

## B: agents for another machine

`remote.sessionSync` (`/api/remote/session/sync`, remote caller, with `vibest-remote-project` naming A's project) is the
one call that creates or changes a session for another machine. Only A, the machine that holds the session's record,
sends it, and B upserts by the session id, which is the same on both machines: A makes the id and B's replica keeps
it. It carries the session's agent, name and current choice (harness, provider, model, runtime), its `inputs` (every
input still pending in A's inbox for the session, oldest first with a handoff input ahead of them, each with a `key`:
the key it came with from another machine, else one unique to that row of A), its files, the edges from it, an optional
`handoff` (a new harness, provider and model to prepare), `wait`, `release`, `retired` or `archived`, and `start`,
A's record of where the session runs, pinned anew by each move: either one repository
(`repository`, `identity`, `commit`: a single-repository project) or `repositories`, one entry per repository of a
multi-repository project (`folder`, its folder name inside A's project, `repository`, `identity`, `commit`). A
multi-repository project is just a folder holding several git repositories, on both machines. B finds the one project
whose repositories are exactly that set, one to one, no extra and no missing repository. Within each project B
first pairs every entry with a checkout whose `remote_url` equals `repository`, then pairs the entries left with a
remaining checkout of the same repository identity as `identity`; another project's URL spelling never decides for
this one. A repository no project of B holds is refused naming it ("<B> has no checkout of <url>: … run vibest
project add …"); no project of exactly that set and several such projects are refused, the second listing them with
their ids and folders and a hint to pass `--project`. A single-repository request keeps the earlier rule: the projects
holding the repository (by URL when any checkout has it, otherwise by identity) must be exactly one, or it is refused
listing them, and that project must hold only that repository. Folder names that the file system of B would treat as
one (`Tools` and `tools` on macOS) are refused. `vibest run --machine <B> --project <p>` sends `project` in `start`: before any matching B narrows to
the one project whose id is `p`, whose id starts with `p` (at least 8 characters) or whose folder is named `p`,
refuses when none or several are, and still checks that its repositories are exactly A's; A refuses `--project`
without `--machine`.
Then B checks every commit before creating anything (`Git.hasCommit`: `git cat-file -e <sha>^{commit}`;
"<B>'s checkout <dir> does not have <sha>: push it and fetch it there", one clause per missing commit), and runs
`Session.run` with A's session id: a single repository whose checkout is the project folder gets the worktree detached at its commit;
a list, or a single repository inside a project folder, gets the multi-repository layout, one detached worktree per repository at A's commit under A's folder name, so paths in the task stay valid.
Folder names that are not safe directory names, or repeat, are refused. B never clones, fetches or pulls. B learns a checkout with
`vibest project add [dir]` (user only). The replica is an ordinary B session with no parent and no report-to: B's own
`session.start.before` hooks choose for it, B's admission limit queues it, and B starts it, and resumes it after its
own restart, as it does a local session. Who started it is the `origin` of its `session.created` fact (remote,
project, reportTo), kept in the session's `origin_*` columns (`reportTo` as `origin_session`): the session on A that
ran `vibest run --machine`, carried in `vibest-remote-by`, or none when that is `user`. B writes the edges the sync
names from the replica in the same call. A v1 `peer.start` event that did not decode was imported as a local session (the import counts it): its
notices go to B's own inbox delivery and no outbox row is written for it.

B handles one sync per session id at a time (`server/src/machine/inbound.ts`):

- Every input B takes is written with its `key` as the inbox `transfer_id`. B skips a key it holds in a row that is
  pending, being delivered or delivered, so a sync sent again never delivers an input twice; a key whose rows all failed
  or were dropped (a start that failed, an input handed back) is taken again as `<key>/<n>`. A takes inputs handed back
  to it by the same rule, counting its own row `<A>:<session>:<row>` as that key.
- A `handoff` only prepares: B matches and checks as above and makes the same agent, plugin, harness and runtime
  decision `Session.run` would (`Dispatch.check`), creates and starts nothing, and answers the choice or a refusal;
  the same request answers the same.
- An id B does not have: `archived`, `release` and `retired` change nothing. Otherwise B matches and checks as above and creates
  the replica with the first input (for a run the task, for a session handed over the handoff input) and takes the rest
  after it. With `wait` B answers only once the new process is ready, or with the reason it did not start.
- An id B has from another vibestd: refused ("<B> already has another session <id>").
- An id B has from A and carries: the new inputs are taken; a `handoff` to another harness, provider or model is B's
  own local handoff, make before break, and one to the current choice answers that choice. `release` (the session is
  moving away) records `session.handoff` naming A's machine and keeps the process running, and answers in `handback`
  every execution's outcome, reply and failure and every input it has not taken. Those inputs stay pending on the
  inert replica, which never delivers them, so a repeated handback returns them again; B drops one ("handed back to
  <A>") only when a later `release` or `retired` names its key in `acked`. `retired` first closes the terminal and
  ends the process with reason `handoff`, so the execution it interrupts is in the same handback; when the terminal
  cannot be closed the process stays live and the answer says so in `kept`, and each later `retired` or reconcile
  tries again. A replica whose machine is not B's own is inert, left out of B's listings and never started or delivered
  to. `archived` archives the replica.
- An id B has from A that is inert: a later sync brings it back. A plain sync to a released replica whose process
  still runs (a handoff that was rolled back) records `session.handoff` back to B's machine on that process and takes
  the inputs. Otherwise B allocates a new worktree at `start`, starts the carrier through `Session.handoff` with that
  placement and the first input as the handoff input, and takes the rest.
  A replica already archived answers `archived`, and refuses a `handoff` ("it cannot come back").
- The answer is `choice` (the harness, provider and model B's hooks chose, with their routing), `refused` with the
  reason, `archived`, or for `release` and `retired` the `handback` and `kept`. A takes every `handback` it gets:
  each execution it does not have yet as `session.execution.carried`, and the inputs into its inbox by the key rule,
  pushed on to the machine the session runs on now. Once they are in its inbox A acknowledges their keys with a
  `release` carrying `acked`; a lost answer or acknowledgement only means the next retire or reconcile hands them
  back again. A carried execution is history: it has no process on A, and it never counts as the
  session's latest result once an execution A ran ended or was booked after it. B's refusals, a failed match, a missing commit or a failed start included, are answers, not
  errors.

`remote.sessionReconcile { sessions }` names every session A has on B that is not archived; B retires each unarchived
replica from A whose id is not on the list (a replica a cross-machine handoff left behind, or one whose process it
could not close before) and answers `{ retired: [{ session, handback, kept? }] }`. A takes each handback and pushes
`archived` for each one without `kept` that A has archived, so a session archived on A while B was away is archived
on B too.

Every notice of a remote session with a `reportTo` goes to B's `outbox` as a `notice`, and every `vibest send` it makes to a linked remote session goes as a `send`; an execution end queues nothing. The item is written as `remote.outbox.queued` in the transaction that writes the row. A forward writes no local inbox row: the outbox item is the receipt, and it is not an inbox delivery. With no `remote` row nothing is queued. `Remote.Outbox` streams
the remote's rows in `seq` order, then each new one after its commit; an item over 1 MiB is sent cut with `cut: true`.
`Remote.Ack { ids }` appends `remote.outbox.acked`, which sets their `acked_at`; an acknowledged row stays, so a retry of the
same request id finds it and queues nothing. Archiving a remote session (`session.archived`) deletes its unacknowledged
rows.

`List`, `Get`, `Send`, `Interrupt`, `Stop`, `Archive` and `Peek` from a remote resolve a session id only among sessions whose
origin has that remote and that project; any other session is `NoSuchSession`.

## Cloning a project

`vibest project clone <url> [--machine <B>] [--dir <folder>]` (`Project.Clone`, the user or a session; a remote for its
own machine only) clones a repository and records it as a project, and is the only way vibest clones: `vibest run`
never clones, fetches or pulls. Without `--machine` it runs in this vibestd; with it, A forwards the call to B over
the machine's connection (a B without the `projectClone` capability is refused, "run vibest update on <B>"). The
machine that clones picks the folder: `--dir` (relative to its clone base, or absolute; the CLI makes a local one
absolute against its own directory), otherwise the repository name (the last path segment of the URL without `.git`)
under its clone base. The clone base is `cloneDirectory` in that machine's `vibest.json` (absolute or `~/…`),
default `~/code`. A folder that exists and is not empty is refused before git runs. It runs `git clone --progress --
<url> <folder>` (any URL git takes: ssh, https, git, any host; no terminal prompt), so it checks out the default
branch, then records the folder as a project as `vibest project add` does. `Project.Clone` streams git's progress
lines and ends with `{ projectId, directory }`; the CLI prints the lines on stderr and the result as JSON. A run on
B still pins A's commit and refuses when the clone does not have it.

## Repository identity

Which remote a checkout is known by is chosen the same way on both machines (`Git.remoteUrl`, `rankedRemotes` in
`packages/core/src/repository-url.ts`), from the remotes whose fetch URL as git resolves it (`git remote get-url`, so
`url.<base>.insteadOf` applies) has a network form (not a local path or a `file://` URL): the remote the GitHub CLI marked as default (`remote.<name>.gh-resolved`, only when present),
then `upstream`, then `origin`, then the others by name. A reads it from each checkout when it runs
`vibest run --machine`, B from each checkout of its projects when it answers, so a remote added or changed after
`vibest project add` counts; `remote_url` is recorded with the same choice. A checkout with no such remote is
refused for remote runs, naming it ("<dir> has no remote with a network URL"), on A; on B it matches nothing. The rule
is the same for every host: GitHub, GitLab with nested groups, Bitbucket, Gitea or a self-hosted server.

The same repository is often cloned with different URLs on two machines (`git@github-me:o/r.git` on A,
`https://github.com/o/r` on B), so B does not match `remote_url` as a string alone. The repository identity
(`packages/core/src/repository-url.ts`) is the host in lower case and the `owner/repo` path, without scheme, user,
port, a leading `~/` or `/`, a trailing `/` and a trailing `.git`: `github.com/o/r` for all of `git@github.com:o/r.git`,
`ssh://git@github.com:22/o/r`, `https://github.com/o/r.git` and `https://GitHub.com/o/r`. The host of an ssh form
(scp-like `host:path`, `ssh://`, `git+ssh://`) may be an alias from the ssh config; it is resolved to its real
`HostName` with `ssh -G <alias>` (the `RepositoryUrl` service: a successful lookup is cached per alias; a failure, a non-zero exit or the 5 s limit gives
the alias itself and is asked again next time)
on the machine that reads it: A resolves its own remote, B the remotes of its own checkouts. An https host is never
looked up, nor a bracketed IPv6 host or a one-letter host (a Windows path such as `C:/src/r`): those have no identity. A sends both the raw URL
and the identity; B pairs checkouts whose raw URL equals A's before it pairs by identity (see "B: agents for
another machine"; `ssh -G` runs on B for its checkouts at once), and every `NoProject`
message names A's raw URL. `remote_url` is stored unchanged.

Known limits of the identity: the user and a leading `/` or `~/` are dropped from ssh paths, so on a self-hosted plain
ssh server two different repositories (`alice@h:r` and `bob@h:r`, or `h:/srv/r` and `h:~/r`) get one identity; the
`HEAD` commit check then refuses most of them, but not a fork that has the commit. A `HostName` such as
`ssh.github.com` or `altssh.gitlab.com` is not mapped to `github.com` or `gitlab.com`, and paths are compared with
their case; either gives `NoProject`.

## A: remote sessions

`vibest run --machine <name>` (a session, the entry session included) needs the machine connected: one that is not is
refused at once and nothing is written. A pins `start` from the project: its one repository's `remote_url`, its
repository identity and its `HEAD` (`Git.head`); a project whose folder holds two or more repositories sends one such
entry per repository folder, with its folder name, and a folder holding one checkout sends that checkout as the
single-repository form; the folder is read at each run (not from A's database, so a repository cloned beside a running
project is sent). A repository without a remote is refused on A, naming it. `--env`, `--share` and `--session` are
refused with it ("… is not sent to another machine"), and the 1 MiB prompt limit is checked on A (`PromptTooLarge`).
The caller's environment (`callerEnv`) is not forwarded: it names the caller's terminal on A (a pane id, a socket
path), which means nothing on B. A sends a runtime kind instead. With `--runtime` it is that one; without it, the
runtime of the caller's terminal when the caller runs in one, else the runtime of A's entry session. B starts the session
in that runtime and refuses with `NoRuntime` (`<B>: the runtime "x" is not
loaded; loaded: …`) when it does not have it. With none of the three, B's own hooks choose, as for a local run.

`Dispatch.runAway` then writes the session on A in one transaction, as a local run does: `session.created` with
`machine` set to B, the current choice and `start` (only a session on another machine has one: a local run makes its
worktree before it is accepted), the first input in A's inbox, the edges `--from`, `--to` and `--with` name (sessions
this machine knows), and with `--issue` the issue's new session. A is the only writer of the session: its row holds the
current choice, and B's replica follows it. A then pushes `remote.sessionSync` and answers `{ id, machine, harness,
provider?, model? }`, with B's choice when B answered. When B's answer is not a refusal A drops the inputs it sent ("handed
to <B>") in one transaction, so they are never delivered on A. A refusal from B writes `session.inbox.failed` for the first
input with "<B> refused it: <reason>" and notifies the creator; the session stays, is never pushed again, and can be
handed off elsewhere or archived. A push that does not reach B leaves the session committed and the answer says
"<B> did not take it yet (…); vibest sends it when <B> is connected". A retry with the same request returns the
session as A records it now (its machine, harness, provider and model) and pushes nothing; reconnect is what sends a
lost first sync again.

A pushes, to one machine one at a time:

- at `vibest run --machine`;
- on every connect to B: each session A has on B that is not archived and whose first input B did not refuse, in
  creation order, then `remote.sessionReconcile` with their ids, then `archived` for each id B names that A archived.
  B answering `archived` archives A's row;
- at `vibest archive`, which writes `session.archived` on A and pushes `archived`; a push that fails is left to the
  next connect's reconcile;
- at `vibest handoff --machine` (below).

A push is idempotent, so a session B already has costs one round trip and changes nothing.

`vibest handoff <id> --machine <C>` (with `--harness`, `--provider` and `--model` as for any handoff) moves a session
between machines, in four steps. Prepare: A pushes a `handoff` to C, with a `start` A pins now when the session ran on
A (HEAD of the session's own worktree, each repository folder of it for a multi-repository session); a refusal changes
nothing on A. A session running on another machine B is then released: A pushes `release` to B and takes B's
handback, so A's records hold B's executions and A's inbox the inputs B had not taken; B's process keeps running. When
B is not reached the move goes on and the answer says what is missing. Ownership: under the session lock A writes
`session.handoff` with the new machine, choice and `start` (the projector replaces the session's `start` with it)
and puts the handoff input, built from A's records only, in A's inbox. Start: A pushes the current sync with `wait`,
so the handoff input and every input still pending travel to C, and C answers once its process is ready; only then
does A drop the inputs it sent. When C refuses, or does not answer within the start timeout, A pushes `retired` to C
(a failure is left to reconcile), writes `session.handoff` back to the previous choice and machine, whose process
never stopped, and drops the handoff input; the inputs still pending stay for the old carrier, and a released B gets
them in a plain sync that resumes it. The handoff fails with the reason. Retirement: then a session that ran on A
closes its terminal and ends its process with reason `handoff` (an open execution is recorded `interrupted`); when
the terminal cannot be closed the process is kept live and the answer says so. One that ran on B gets a `retired`
push, whose `kept` or failure the answer reports, and reconcile retries. From the commit of the move to its end or
rollback the handoff runs in a fiber of Dispatch's scope that the request only joins, so a client that goes away does
not cut it short. A handoff to the machine the session already runs on, changing only harness, provider or model, is
that machine's own handoff. `--machine` naming A itself brings a session back: A decides and preflights the harness
first, allocates the worktree for the attempt and starts the carrier, releases B, publishes the worktree only in the
switch transaction with the handoff input, and retires B's replica.

Every command on a session id goes where A's row says the session runs. `vibest result|send|interrupt|stop|peek <id>`
on a session on another machine forward `Get`, `Send`, `Interrupt`, `Stop` and `Peek` to that machine with the same
id, `vibest-remote-project` set to the caller's project and `vibest-remote-by` set to the calling session, or `user`.
None takes `--machine`. A forwarded call to a machine that is not connected fails at once; nothing is queued.
`vibest send --steer` to a session on another machine is refused. `vibest session link` takes ids alone: A resolves
them among its own sessions, those on other machines included, and the live sessions of connected machines.
`List` (and `vibest ls`) answers `{ sessions, machines }`, as `hc ls` does: `sessions` has the local rows and
each connected machine's rows (plain `id`, `machine` set), asked of all machines at once; a row a machine answers
replaces A's row of the same id, so a session on a machine that is not connected shows A's own state (waiting for the
machine, or refused); `machines` lists every
added machine, connected or not, with `state`, `since` and, when it is not connected, `reason`; a connected
machine whose `List` fails is shown `unreachable` with that failure as its `reason`. The code is
`server/src/machine/remote.ts` (forwarding, the merged List, the pushes and the reconcile), `server/src/machine/inbound.ts`
(B's side of the sync) and `server/src/machine/machines.ts` (add, dial, the
connection and outbox receiving).

Errors follow hc. An error from B reaches A's caller unchanged, with B's type and message and no machine prefix
(`NoSuchSession`, `AmbiguousSession` and the rest the method declares).
A adds only its own line errors: `UnknownMachine` (`unknown machine "x"; machines: mb`), `MachineUnavailable` (`mb
is unreachable: <why>`, `still connecting to mb`, or `lost the line to mb during the call (…); it may have happened
there; check, then retry`) and `MachineIncompatible` (B speaks another protocol; run vibest update on <name>). A call to
a machine that is not connected fails at once; nothing is queued. Only `remote.sessionSync` is sent again: A pushes
its sessions at the next connect.

After `Remote.Hello`, A opens `Remote.Outbox`. For each item it runs one transaction (`Db.receiveRemoteItem`): the
recipient's project (none: logged and acknowledged); an inbox row whose `transfer_id` is the outbox id, or an outbox
row already carrying that id (found: only acknowledged); otherwise a `session.inbox.enqueued` with `transferId` set to that
id, from the remote agent session with its machine (a `notice` is from `"vibest"`), routed to the recipient while it
has not ended, else to the project's entry session, pending when that one is present, else dropped without being
handed to an agent. A forward to another machine reuses the same id on the outbox and writes no local delivery. A `notice` has content
`<id8> (on <name>): <text>`; a `send` is a `send` row whose content is an `<vibest-agent-message>` carrying `<session-id><id8></session-id>` and `<machine><name></machine>` (a pointer to `vibest result <id>` follows the text when the item was cut). Then `Remote.Ack`. A pipe that drops
between the commit and the ack sends the item again at the next connect, and `peer_item` finds it wherever the first
copy was routed. The outbox stream failing (the 10 s ping timeout of a held pipe, for one) counts as the connection going
down.

## Terminals on other machines

vibest's machine list is the source of truth, and a runtime that can show other machines' terminals mirrors it: it
gets B when vibest adds or reaches B, gets it back whenever vibest needs it and finds it gone, and loses it at
`vibest machine rm`. The transport stays vibest's own ssh pipe; the view is an extra on top of it.

- **What B tells A.** `Remote.Hello` answers `runtimes`: every runtime loaded on B with its `status`, `reason` and
  `link`, an opaque record from the runtime's optional `link()` member (hc: `{core: <B's hc core id>, session: <B's hc
  session, or "" when B's vibestd reached its core through HC_SOCKET>}`). A keeps the last list per machine in memory
  with its time.
- **The hooks.** `machine.connect` ("make sure your runtime has this machine") and `machine.remove` ("make sure it
  does not") carry `{name, target, vibestd, runtimes}` and return notes. `connect` fires inside `Machine.Add` after the row is
  stored (its notes go into the answer), at every reconnect and every connect after vibestd starts, after each plugin
  commit of the runtime registry for every connected machine (only to the hooks scoped to a runtime that commit added or
  replaced, plus unscoped ones), and at the moment of use (below, only to the hooks scoped to that runtime, plus
  unscoped ones). `remove` fires in `Machine.Remove` after the row is
  deleted, with the last Hello's runtimes (none after a vibestd restart with B unreachable); its notes go into the
  answer. A hook never fails a command; its trouble is a note with a fix. Fires and uses for one machine run one at a
  time under a per-machine lock, and a hook may hold it up to its 30 s bound, so an `ls` can wait behind a reconnect's
  or a plugin load's `connect` for that machine. A plugin that registers only machine hooks (no runtime definition) and loads after the machines are connected
  gets no `connect` for them until the next reconnect, because only a runtime registry commit triggers the catch-up.
- **`ensure`: check and repair at the moment of use.** Before `List` and `Get` rewrite a remote row of runtime kind
  `k`, before `Peek` names the terminal, before `machine ls` shows "here", and before `run --machine` writes a
  session with runtime `k`, A asks its runtime of kind `k` with `locate` where B's terminals are. `missing` (the
  runtime has no machine with the link's id) fires `connect` for that runtime and asks again. Still missing: the
  note is kept for 30 s, during which `ls`, `Get`, `Peek` and `machine ls` show it without trying again; `run
  --machine` always tries, and still starts the agent, answering the note in `notes`. The pause starts when the
  repair gives up, so a hook that hangs to its 30 s bound is not run again by the next `ls`.
- **Which runtime B uses.** The forwarding rule of `run --machine` is unchanged by the view (A: remote sessions):
  `--runtime`, else the caller's terminal runtime, else A's entry session's, also when A's runtime of that kind has no
  `locate`. So when A runs in the herdr TUI or Rex and B does not have that runtime, B refuses the session with
  `NoRuntime`, recorded on A as for any refusal; pass `--runtime <kind B has>` to run it there (its rows then say they cannot be shown here). `ensure`
  runs before that write only when A's runtime of the forwarded kind has `locate`.
- **The address.** A remote row's `address` becomes A's view: found, `{machine: "local", id: <the terminal id A's
  runtime takes>}` (hc: `mb/t7@<A's socket>`); not found, `{machine: <name>, id: ""}` and `view` says why (the
  runtime's note, a failed repair, or `<name>'s <kind> agents cannot be shown here; vibest peek <id> reads them` when A has no runtime of that kind with `locate`). `vibest peek` prints `terminal here: <address>` or `not
  shown here: <view>` on stderr. `Machine.Add` also answers that core note for each kind of B's that A cannot show.
- **`machine ls`** gives per machine the runtimes of its last Hello (`runtimes`, `runtimesAt`), each with `here:
  {visible, as?, note?}` from `ensure`, the last hook notes per plugin with their time (`notes`), and `load`
  (`Machine.Load`) or `loadError` when it could not be read.
- **Stepping in.** Keys typed into the terminal on A go through the runtime's own link (A's hc core, B's hc core) to
  the harness on B. B records the typed execution as any local one, and what the session sends to A's session reaches it once as an `<vibest-agent-message>` carrying `<session-id><id8></session-id>` and `<machine><name></machine>` through B's outbox.

The hc plugin (`runtime-herdr-core/src/machines.ts`) finds its mirror row by the link's core id under any name:
`connect` adds `{target, name, session}` (never `install`) when there is none, counts `already_added` as done, and
replaces a `name_taken` row only when it has the same target and session and is not `connected` (B's core id
changed); another row is the user's and gets a note. After an add it waits up to 10 s for the row to leave `connecting`. `remove` removes the rows
with the link's core id, or, when there is no link because the event has no runtimes (a vibestd restart with B
unreachable) or B's hc gave none, the one row with the event's target (several: a note); when B reported runtimes
without hc, nothing. `locate` reads
`machine.list` and then `terminal.list` with `vibest.runtime=hc`, keeping the addresses under that row's name whose
`vibest.session` is one of the sessions, with a note when one of them has no terminal there. After its core's
`Subscribed` it runs `connect` again for the machines it last heard of and still holds. Terminals of other machines in A's own event stream match no session and are
ignored.

The herdr plugin (`runtime-herdr/src/machines.ts`) uses herdr's saved SSH machines, which live on the client side
(`$XDG_STATE_HOME/herdr/client/endpoints.json`, read and written only through `herdr machine …`). B's `link` is
`{session, version}`: herdr's default session `default`, where B opens every agent another machine starts (open's
`remote`), and the version its server answers to `ping` (none when that session is not running). A's `locate` reads
`herdr machine list --json` and takes the profile whose target (without `ssh://`) and session equal the event's target
and the link's session, under any label: none is `missing`, a disabled one is a note with `herdr machine enable <id>`.
Each session comes with the terminal id B reported for it (`<B session>/<pane>/<agent>`), so `locate` answers
`<B terminal>@<label of the profile for that terminal's herdr session>` without reaching B; a terminal in a herdr
session A has no enabled profile for gets a note. A's herdr server never holds B's panes, so
such an id is only a place to look in the herdr sidebar: `parseTerminal` refuses an id with `@`, and every runtime
member called with one fails `not_found` ("a pane on <label>; vibest peek and send reach it through vibest"). There
is no `focus` onto a remote herdr pane; herdr has no way to switch a TUI to a machine from outside.
The plugin asks a herdr server over its socket API wherever that API has the answer (`ping` for the version). It runs
the herdr CLI only where the API has none: saved machines are a client-side catalog with no server method
(`herdr machine list`), naming the session behind a socket path is a client-side directory listing (`herdr session
list`, inside the pool), and a server that is not running has no socket to ask (`herdr server`, inside the pool).

Its mirror (`runtime-herdr/src/mirror.ts`) keeps that profile: `connect` runs `herdr machine add <target> --label
<name>/<session> --remote-session <session>` with stdin not a terminal, so herdr never installs, updates, restarts or
stops anything on B (it refuses instead, and its words become the note, with no command as the fix: the same add run by
hand in a terminal can offer to stop B's server and end B's agents). It adds nothing when the profile exists (a
disabled one gets the `enable` note and stays disabled: the user disabled it), when another profile holds the label (a
`rename` note), when B's herdr is older than 0.9.5 (no machine API forwarding; an `update` note), or when B has no
herdr link (a note: B's herdr is offline, or online with no session named). A's own herdr is not version-checked: an
old one fails `herdr machine list`, and that failure is the note. `connect` gives up with a note after 25 s, inside the
machine hook's 30 s bound. `remove` runs `herdr machine remove <id>` for the profile of the link's session, or with no
link the one with the event's target and session `default` (several: a note); removing a profile leaves B's sessions
running. There is no re-check on a herdr server restart: the catalog is a client state file that a restart keeps, and
`ensure` repairs at the next use.

herdr saves only a B session whose server is its own session leader (`getsid(0) == getpid()`, reported as
`detached_server_daemon` by `ping`). Agents of other machines open in B's session `default`; when it is not running,
vibestd on B starts it with `herdr server --session default` spawned detached, which makes the server a session
leader (`setsid`), so the profile A saved keeps reaching B's agents after that session restarts (E2E M7). The first
`herdr machine add` may start that session itself through ssh, as herdr does for any saved machine. A session started some other way, such as `herdr server` typed in a shell, is refused; B's `link` then
carries `detached: no` and the refusal note says to restart that session on B once no agent runs there.

Limits: a profile is found by target string and session, so B saved by the user under another ssh alias gets a second
profile; herdr has no server id, so a target that now reaches another herdr server goes unnoticed; `vibest ls` cannot
say whether herdr's link to B is up; B's `link` is read when A connects, so its version and `detached` are as of then;
and the catalog is global for the user on A, so the profile shows in every herdr session's TUI there. Agents started on B before agents of other machines opened in `default` live in B's session `vibest`, which the
mirror does not save, so A shows them as having no saved machine until they end.

Not covered yet: Rex `link`, `locate` and subscribers; herdr-app's panel focusing a remote row (its own PR);
replacing a mirror row when B's vibestd moved to another hc session on the same host.

## Tables

Read-model tables of the ledger (schema.md), written only by their facts: `machine.added`, `machine.connected` and
`machine.removed`; `remote.seen`; `remote.outbox.queued` and `remote.outbox.acked`, all facts of the ledger aggregate (`meta.ledger`); `remote.outbox.queued`
names the sending session and, when the receiver is not the sender's own creator (a send or notice that passes an ended creator on to the nearest living one on another machine), the receiving session (`recipient`) in its data. A session that runs on B is in both ledgers under one id: on
A its `session.created` and `session.handoff` facts name B (`session.machine`) and hold the `start` of each move, and on B
the replica's `session.created` names A in its `origin`. A asks B for the live state.

```sql
CREATE TABLE machine (             -- A: another machine's vibestd this one dials
  name         TEXT PRIMARY KEY,   -- what --machine takes; the first part of an address racknerd/<id>
  target       TEXT NOT NULL,      -- ssh target; never a password
  remote_id    TEXT NOT NULL UNIQUE CHECK (length(remote_id) = 36),  -- B's identity id at machine add; never changed
  connected_at INTEGER NOT NULL,   -- last successful connect (the add is the first; machine.connected)
  created_at   INTEGER NOT NULL
) STRICT;

CREATE TABLE remote (              -- B: a vibestd that dials this one
  id           TEXT PRIMARY KEY CHECK (length(id) = 36),  -- that vibestd's identity id
  name         TEXT NOT NULL,      -- its identity name, as it last presented it
  connected_at INTEGER NOT NULL    -- its last successful Remote.Hello (remote.seen)
) STRICT;

CREATE TABLE outbox (              -- B: what this vibestd delivers, or delivered, to a remote
  id         TEXT PRIMARY KEY CHECK (length(id) = 36),  -- random UUIDv4; the dedupe key on A (inbox.transfer_id)
  seq        INTEGER NOT NULL,     -- its remote.outbox.queued in the ledger aggregate: the order it is sent in
  remote_id  TEXT NOT NULL,
  session_id TEXT NOT NULL,        -- the session that sends it
  recipient  TEXT,                 -- the session on the remote that receives it; null in rows from before it existed (then the sender's origin_session)
  kind       TEXT NOT NULL CHECK (kind IN ('send', 'notice')),
  content    TEXT NOT NULL,        -- the text, rendered on A by kind
  created_at INTEGER NOT NULL,
  acked_at   INTEGER               -- its remote.outbox.acked; null: still to deliver
) STRICT;
CREATE INDEX outbox_remote ON outbox (remote_id, seq) WHERE acked_at IS NULL;
CREATE INDEX outbox_session ON outbox (session_id);
```

A row is still to deliver until A acknowledges it; then it stays as the record of that id.
