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
- It survives restarts and `vibest upgrade`. Replacing `vibest.db` alone keeps the identity; deleting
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
15 s and given up after 45 s without a byte, herdr-core's silence rule; no reconnect of its own).

Every request on the pipe carries `vibest-generation` and `via: 1.1 <A's identity id>` (RFC 9110 `Via`; the first
hop is the origin machine), with `vibest-session-id` and `vibest-project-id` of the caller it acts for:
the user (no session id, also for A's own line calls) or a session on A (its id), and A's project when it acts for
one. A forwarded call keeps the caller's `vibest-harness`, `vibest-app`,
`vibest-directory` and `user-agent` as they came. B refuses every remote request except `Ping` and `Remote.Hello`
until that id has a `remote` row. Every endpoint is forwarded, with no allow or deny list: the line runs over ssh, so a
linked machine is already trusted, and what matters is who calls. Two kinds are not, each a property of the endpoint
(`here` in `described`, read as `HERE` in `packages/protocol/src/access.ts`): `process`, the calls about the vibestd
process itself (`server.ping`, `server.stop`), and `link`, the machine link itself (`machine.add`, `machine.connect`,
`machine.remove`, `remote.*`). A refuses to forward those, B refuses a remote caller on them except the `remote.*` calls
and `Ping` the line makes, and a request that arrived with `via` is never forwarded again. B applies to a forwarded call
exactly the rules of a local call: an endpoint only a session calls refuses a forwarded user, and a forwarded session
too, since that session runs on A, not on B. A session `X` reaches
on B only the sessions whose `origin_session` is `X` (`List`, `Get`, `Send`, `Interrupt`, `Stop`, `Archive`, `Read`), and what it
sends them is signed with `X`; `user` reaches every session A's project started there. A session list the user asks
for with no project (`session.list` through the machine header, as a client reads B's lists after B's relayed
`server.connected`) lists every session on B: the same rows B's stream sends A. This
scopes by mistake, not by trust: whoever can run the ssh command already acts as that user on B.

`Remote.Hello { id, name, callsMe }` answers B's `{ id, name, version, kind?, runtimes? }` and upserts the `remote` row with `id` and `name`
(not for B's own id: A refuses dialing itself), with `callsMe`, the name A uses for B, in `calls_me`. As in herdr-core, B has no command to show
or forget the vibestds that dial it: the `remote` table is the line's own record, and the user manages machines from A (`vibest machine`).

## Machine kind

Each vibestd detects its own machine `kind` once in memory at startup (`packages/server/src/machine/kind.ts`, platform probe in `packages/platform-bun/src/host-kind.ts`) and caches it for the lifetime of vibestd. Nothing is stored in the database or event log.

Canonical kinds (`MachineKind` in `packages/schema/src/machine.ts`): `server`, `cloud`, `linux`, `desktop`, `laptop`, `mac-mini`, `mac-studio`.

- **macOS (`darwin`)**: probes `"product-name"` from `/usr/sbin/ioreg -rd1 -n product` (2 s timeout), falling back to `/usr/sbin/sysctl -n hw.model` when `ioreg` yields no recognized model: `Mac mini` / `Macmini*` → `mac-mini`, `Mac Studio` → `mac-studio`, `MacBook*` → `laptop`, `iMac` / `Mac Pro` → `desktop`, else `server`.
- **Linux (`linux`)**: kernel release (`os.release()`) containing `microsoft` (case-insensitive, WSL) → `linux`; else DMI `/sys/class/dmi/id/sys_vendor` or `product_name` matching cloud/virtualization markers (`amazon ec2`, `google compute engine`, `virtual machine`, `hyper-v`, `azure`, `digitalocean`, `hetzner`, `vultr`, `linode`, `alibaba`, `tencent`, `oracle cloud`, `qemu`, `kvm`, `vmware`, `virtualbox`, `innotek`, `xen`, `parallels`, `openstack`, `racknerd`, `ovh`, `scaleway`, etc.) → `cloud`; else Apple product-name match (e.g. Asahi Linux on MacBook/Mac mini/Mac Studio/iMac/Mac Pro); else SMBIOS `/sys/class/dmi/id/chassis_type` (portable/laptop codes `8, 9, 10, 11, 14, 30, 31, 32` → `laptop`, desktop/tower codes `3, 4, 5, 6, 7, 13, 15, 16, 35, 36` → `desktop`, server/rack/blade codes `17–24, 28, 29` → `server`); else `server`.
- **Other platforms or probe failures**: fall back to `server`.

Exposure:

- **Local machine**: `server.ping` (`machineKind`), and `vibest status` (its `server` is that ping).
- **Remote machines**: B reports its detected `kind` in `remote.hello`. A keeps the last reported `kind` in memory per machine entry (omitted when B has not yet connected since A started, or cleared when a different vibestd answers) and exposes it on `machine.add`, `machine.list` (`vibest machine ls`), `session.list` (`machines`), and `event.subscribe` (`machine.updated`).

## Machines: A dials B

`vibest machine add <name> <ssh target>` connects once, with a 30 s limit: `Ping` (the generation must be
this one, else `MachineIncompatible` "<name> runs vibest <v> (generation <n>, this machine <m>); <advice>", the advice
naming the older side: `run vibest machine upgrade <name>`, `update this machine`, or `install one release on both
machines`), then
`Remote.Hello`. Only then is the `machine` row inserted, with B's identity id, and that first connection becomes the
supervised one (add dials once); a failure records nothing. It is refused when B answers this vibestd's
own id ("<name> is this vibestd") or an id another row already has (`MachineAlreadyAdded`: "this is the vibestd already
added as <name> (<id8>); use that name"), decided from the result of the `INSERT … ON CONFLICT DO NOTHING`.
`vibest machine ls` prints `machine.list` as returned (`Machine.Info` per row), `vibest status` shows this machine's load and `experimental.machine.load` with a machine reads another's (`Machine.Load`). Another machine is asked over the remote link (capability `load`) and measures itself; one that is not connected, runs an older vibestd or does not answer in 3 s fails with `MachineUnavailable` or `MachineIncompatible`. A reading is cached for 5 seconds and not stored. `vibest
machine rm` stops the connection and deletes the row (`MachineNotFound` when there is none), with no checks: agents and undelivered messages stay on B.

The ssh command is `ssh -S <vibest home>/ssh-<12 hex> -o ControlMaster=no -o BatchMode=yes -o ServerAliveInterval=15
-o ServerAliveCountMax=3 [-p <port>] <target> <line>` (`sshArgv`, `packages/server/src/machine/ssh.ts`), found on
vibestd's `PATH`; ssh resolves the target, so `~/.ssh/config` applies, and a login that needs a password or a new host
key fails with ssh's message. `-S` names the shared login `vibest machine login` opens (below); while there is none,
ssh connects on its own. The 12 hex digits are FNV-1a 64 of the target, the same in vibestd and the Go CLI, whose
ssh calls (install, update, probe) use the same shared login. ssh runs the
line without a login shell, so its `PATH` lacks the user's directories: the line first asks B's interactive login shell
for its `PATH` (`$SHELL -lic env`), the `PATH` the person has when they type `vibest` there, which is where bun and
npm put their folder (in the shell's rc file, which a non-interactive login shell does not read). Its output goes to a
temporary file, so banners and rc output never reach the RPC stdout; a shell that has not finished after 8 s is killed
(an rc file waiting on something), and then the non-interactive login shell (`$SHELL -lc env`) is asked the same way.
The line puts `$HOME/.local/bin` and that `PATH` in front of its own and exports it, so `vibest connect`, the `vibestd`
it starts and that vibestd's harnesses and runtimes find what a terminal finds. The Go CLI's ssh calls (probe, install,
update) read `PATH` the same way. herdr-core finds `hc` with `command -v` in a login shell plus `~/.local/bin`
(machines.rs), because its only installer writes there; vibest is also installed with bun and npm, whose folders only
the interactive shell has. It then finds vibest with `command -v vibest` and runs `vibest connect`; exit 127 is
"vibest is not installed on <name>" with the advice to install (`vibest machine upgrade <name>`, or `vibest machine add
--install` when adding), a `needs_upgrade` machine and `MachineIncompatible` at add, since installing is the same remedy
as updating. A failed add answers the other states the machine would have as `MachineUnavailable` with `state`
(`needs_login`, `unreachable`), and every `MachineUnavailable` carries the line's state when the call failed. A name is letters, digits, `-`, `_`, `.`; a target has no `:` before `@` (a
password), no space, no leading `-`, no control character, at most 1024 bytes.

### The line's states

A machine's line follows herdr-core's (`crates/herdr-core/src/remote.rs` at 23bae62). One supervisor per saved machine
(`supervise`, `packages/core/src/machine/machines.ts`) keeps it up. The state is one of `connecting`, `connected`,
`needs_login`, `needs_upgrade` and `unreachable`, each with `since` and, when not connected, `why` (`LineState` and
`view`, remote.rs:212-257); `since` stays the moment the machine first went down while it moves between down states
(`down`). A machine is `connecting` when its supervisor starts and after a line that was up drops; it is dialed again
at once then (most drops are a restart there). A failed dial is `needs_upgrade` when B speaks another generation or lacks
a line call, `needs_login` when ssh's words say it refused the key ("Permission denied" with `publickey`,
`keyboard-interactive` or `password`, or "Too many authentication failures": `wants_login`, machines.rs:303-308), and
`unreachable` otherwise, a different vibestd behind the target included ("a different vibestd answers there
(<id8>)"). Nothing stops the supervisor: a failure waits 250 ms doubling to 30 s, a `needs_login` 2 minutes, then 5,
then every 10, and a line that was up resets both (remote.rs:302-387). A line given up by the pipe's silence rule
(45 s, remote.rs:434-455) counts as a drop.

A call (`Machines.link`) to a machine that is `connecting` waits until it leaves that state, at most 30 s
(herdr-core's `machine_timeout`; `dialed` and `line`, remote/route.rs:297-339); otherwise it fails at once with `MachineUnavailable`
(`still connecting to <m>; try again in a moment`, `<m> needs a login typed by a person; in a terminal: vibest machine
login <m>`, `<m> is unreachable: <why>; vibest machine ls shows when it comes back`) or `MachineIncompatible`
(`needs_upgrade`, its `why`).

`vibest machine login <name>` (`go/cli/machine_update.go`) runs `ssh -S <the shared login> -o
ControlMaster=auto -o ControlPersist=600 -o BatchMode=no [-p <port>] -- <target> exit` in the person's terminal with
`SSH_ASKPASS` removed, so ssh asks there, then `machine.connect`, and prints vibestd's answer (herdr-core's
`login`, machines.rs:221-235, and cli/machine.rs:111-136). vibestd's own ssh calls then ride that login for the next
10 minutes of disuse. `machine add` to a target that wants a login fails saying to set up a key or an agent; the line
of a saved machine that wants one is `needs_login`.

### Updating B from A

`vibest machine upgrade <name>` follows `hc machine update` and herdr-core's `install()` (`docs/machines.md`
156-169, `crates/herdr-core/src/cli/machine.rs` 138-155, `crates/herdr-core/src/machines.rs` 501-585): the CLI, not
vibestd, runs ssh to the saved target, so it works when the line is down, B speaks another generation or B's vibestd
does not answer, and a B with no vibest or an install.sh one needs only ssh, sh, tar and curl, not a working vibest nor
a network. In order:

1. One ssh call asks B for `uname -s`, `uname -m`, Rosetta, musl, `vibest --version`, `$HOME` and every `vibest` on
   its `PATH` with the file it resolves to; `update.ResolvePlatformTarget`
   turns the first four into B's release target. B keeps exactly one install, so what is found decides how B is
   upgraded (`refusal` and `packaged`, `go/cli/machine_upgrade.go`): none, or one at `$HOME/.local/bin/vibest` (the
   link install.sh replaces), takes steps 2 and 3; one inside a package manager's global folder (`update.OwnerOf` on
   the resolved path, the test `vibest upgrade` applies to itself) takes the package-manager step below instead;
   several, or one anywhere else, are refused with nothing changed, the first naming each install with
   `update.RemoveCommand` (an entry that is a file, not a link, is said to be managed by another tool: deleting a shim
   removes nothing). The resolved path is all that is read, so a vibest reached through a wrapper script (pnpm's, a
   version manager's shim) is "anywhere else" and refused: install.sh would put a second vibest beside it, and which copy a shell then runs would
   depend on its `PATH` order. A B on a newer vibest is refused here, and so is one whose version
   cannot be read (the probe runs with `BatchMode=yes`, so a password or host-key prompt fails it): as in herdr-core, a
   failed probe changes nothing on B. Only an answer that vibest is not installed counts as missing.
2. A downloads this version's release archive for B's target with `update.DownloadAndVerify` (checked against the
   release's `SHA256SUMS`, as `vibest upgrade` does) and the release's `install.sh`. vibest is a version folder
   (`bin/vibest`, `libexec/vibestd`, harness plugins), so what travels is that archive, never A's own files, even when
   B's platform is A's: the archive is what the published SHA-256 vouches for. A version with no published release (a
   development build; A reads `<release>/version` first) is refused before anything is sent: no published SHA-256
   vouches for it, and a checksum A computed itself would only say the bytes arrived as A sent them.
3. A second ssh call carries a tar of `install.sh`, `SHA256SUMS` and the archive on its stdin to a short sh script that
   writes it to a temporary directory, checks the byte count, unpacks it and runs that `install.sh` with its internal
   `--from <dir>` (and `--releases` with A's own release source when A's install records one). install.sh checks the archive's SHA-256 on B before unpacking (a missing line
   fails, U15), runs the new `bin/vibest --version`, and only then moves the version into `versions/` and swaps the
   link. herdr-core checks only the byte count and that the binary runs; the SHA-256 on B is stricter because B then
   installs exactly the published bytes even if A's copy or the transfer were damaged.
   For a package-manager install, steps 2 and 3 are one ssh call that runs `update.InstallCommandElsewhere` on B
   (`bun add -g` or `npm install -g` with `@vibest/cli@<this version>`, the command `vibest upgrade` runs
   for such an install, with the manager found on B's `PATH`). B's package manager fetches the version from the npm
   registry B reaches and checks it its own way: the release's `SHA256SUMS` and A's copy play no part, and a B that
   cannot reach its registry is not upgraded. The command says this before it runs, and a failure names the way back
   to steps 2 and 3: remove that install on B, then run again.
4. A third ssh call runs `vibest upgrade` on B, the one `vibest` its `PATH` now finds, with the hidden `--installed-version <version>`, an internal
   call between two vibests of the same version: it skips looking for a release and replaces B's vibestd the way a local
   update does (U2, U12): agents keep running, and those on the old integration restart in place only when the person
   answers yes in the terminal ssh gives them (`ssh -t`); without a terminal they keep running on the old one.
5. A reconnects at once: `machine.connect` (`POST /api/machine/{machine}/connect`) restarts the supervisor without its
   backoff and answers once the machine leaves `connecting` (within 30 s).

`vibest machine add --install` runs those steps before adding, when the probe finds no vibest or an older one,
including a machine that already speaks this generation: a plain add would connect and leave that release. Without
`--install`, add is tried first; when it fails and the probe finds no vibest or an older one, a terminal asks and
otherwise the command fails naming `--install`, and nothing is recorded.

## B: agents for another machine

`remote.run` (`/api/remote/run`, remote caller, with `vibest-project-id` naming A's project) is the one call that
creates a session for another machine. B makes the session under its own id and answers it; A shows it as
`<B>/<id>` and keeps no row of it: the session belongs wholly to B, as a terminal belongs to the herdr-core that runs it.
The call carries the session's agent (`--agent`, else the one A's `agent.hook("experimental.choose.before")` hooks chose), name, prompt and
files, the runtime kind, the request id, and `start`, where the session runs: either one repository
(`repository`, `identity`, `commit`: a single-repository project) or `repositories`, one entry per repository of a
multi-repository project (`folder`, its folder name inside A's project, `repository`, `identity`, `commit`). A
multi-repository project is just a folder holding several git repositories, on both machines. B finds the one project
whose repositories are exactly that set, one to one, no extra and no missing repository. Within each project B
first pairs every entry with a checkout whose stored `url` equals `repository`, then pairs the entries left with a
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
`Session.run` under the request id `<A's id>:<request>`, so the same request from A answers the same session: a single repository whose checkout is the project folder gets the worktree detached at its commit;
a list, or a single repository inside a project folder, gets the multi-repository layout, one detached worktree per repository at A's commit under A's folder name, so paths in the task stay valid.
Folder names that are not safe directory names, or repeat, are refused. B never clones, fetches or pulls. B learns a checkout with
`vibest project add [dir]`. The session is an ordinary B session with no parent and no report-to: it runs as
the agent A's `agent.hook("experimental.choose.before")` hooks chose (or `--agent` named), B's own `session.start.before` hooks choose its harness, B's admission limit queues it, and B starts it, and resumes it after its
own restart, as it does a local session. Who started it is the `origin` of its `session.created` fact (remote,
project, reportTo), kept in the session's `origin_*` columns (`reportTo` as `origin_session`): the session on A that
ran `vibest run --machine`, carried as the forwarded `vibest-session-id`, or none when the caller is the user. A v1 `peer.start` event that did not decode was imported as a local session (the import counts it): its
notices go to B's own inbox delivery and no outbox row is written for it.

B's refusals (`NoProject`, `NoCommit`, `NoRuntime`, an unknown agent, a failed start) are `remote.run`'s errors and
reach A's `vibest run` unchanged; nothing is written on either machine.

Every notice of a remote session with a `reportTo` goes to B's `outbox` as a `notice`, and every `vibest send` it makes to a linked remote session goes as a `send`; an execution end queues nothing. The item is written as `remote.outbox.queued` in the transaction that writes the row. With no `remote` row for the recipient's machine nothing is queued: a session on B reaches only the machines that dialed B, never a third machine through A (herdr-core has no relay either: a peer reaches only the work it started, `remote.rs` 833-834). `Remote.Outbox` streams
the remote's rows in `seq` order, then each new one after its commit; an item is sent whole, whatever its size, as a local message would be.
`Remote.Ack { ids }` appends `remote.outbox.acked`, which sets their `acked_at`; an acknowledged row stays, so a retry of the
same request id finds it and queues nothing. Archiving a remote session (`session.archived`) deletes its unacknowledged
rows.

A forwarded call from a remote resolves a session id among sessions whose origin has that remote and that project. A
`Send` by a session on A also reaches the sessions on B that session has a link to (an edge B recorded from A's
session id); any other session is `SessionNotFound`, so the answer says nothing about sessions A's caller cannot reach.

## Cloning a project

`vibest project clone <url> [--machine <B>] [--directory <folder>]` (`Project.Clone`, the user or a session; a remote for its
own machine only) clones a repository and records it as a project, and is the only way vibest clones: `vibest run`
never clones, fetches or pulls. Without `--machine` it runs in this vibestd; with it, A forwards the call to B over
the machine's connection (a B whose `remote` list lacks `project.clone` is refused with the advice above). The
machine that clones picks the folder: `--directory` (relative to its clone base, or absolute; the CLI makes a local one
absolute against its own directory), otherwise the repository name (the last path segment of the URL without `.git`)
under its clone base, `~/code` of that machine. A folder that exists and is not empty is refused before git runs. It runs `git clone --progress --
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
`vibest project add` counts; the stored `url` is recorded with the same choice. A checkout with no such remote is
refused for remote runs, naming it ("<dir> has no remote with a network URL"), on A; on B it matches nothing. The rule
is the same for every host: GitHub, GitLab with nested groups, Bitbucket, Gitea or a self-hosted server.

The same repository is often cloned with different URLs on two machines (`git@github-me:o/r.git` on A,
`https://github.com/o/r` on B), so B does not match the raw URL as a string alone. The repository identity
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
message names A's raw URL. The raw URL is stored unchanged as `url`.

Known limits of the identity: the user and a leading `/` or `~/` are dropped from ssh paths, so on a self-hosted plain
ssh server two different repositories (`alice@h:r` and `bob@h:r`, or `h:/srv/r` and `h:~/r`) get one identity; the
`HEAD` commit check then refuses most of them, but not a fork that has the commit. A `HostName` such as
`ssh.github.com` or `altssh.gitlab.com` is not mapped to `github.com` or `gitlab.com`, and paths are compared with
their case; either gives `NoProject`.

## A: remote sessions

`vibest run --machine <name>` (a session, the entry session included) needs the machine connected: one that is not is
refused at once and nothing is written. A pins `start` from the project: its one repository's raw URL, its
repository identity and its `HEAD` (`Git.head`); a project whose folder holds two or more repositories sends one such
entry per repository folder, with its folder name, and a folder holding one checkout sends that checkout as the
single-repository form; the folder is read at each run (not from A's database, so a repository cloned beside a running
project is sent). A repository without a remote is refused on A, naming it. `--env` and `--runtime-session` are
refused with it ("… is not sent to another machine"). `--worktree` is refused because the directory is on this machine, and `--split` because its pane is. The 1 MiB prompt limit is checked on A (`PromptTooLarge`).
The caller's environment (`callerEnv`) is not forwarded: it names the caller's terminal on A (a pane id, a socket
path), which means nothing on B. The CLI sends only the runtime variables in the contract (`CALLER_ENV_KEYS`), the same
ones a loaded runtime declares, so the request does not carry the rest of the process environment. A sends a runtime kind instead. With `--runtime` it is that one; without it, the
runtime of the caller's terminal when the caller runs in one, else the runtime of A's entry session. B starts the session
in that runtime and refuses with `NoRuntime` (`<B>: the runtime "x" is not
loaded; loaded: …`) when it does not have it. With none of the three, B's own hooks choose, as for a local run.

A then calls `remote.run` on B and answers B's session as `{ id: <B>/<id>, … }`. It writes only what is its own, in
one transaction after B answered: the edge from the calling session to B's session (`session_edge` to B's remote id),
the edges `--from`, `--to` and `--with` name, and with `--issue` the address on A's issue. A run whose answer was lost
fails with `MachineUnavailable` saying it may have happened there; the same run sent again with the same request
answers the same id.

`vibest handoff <B>/<id>` is forwarded to B, which hands the session over as a local handoff does. A handoff to another
machine (`--machine` naming a machine other than the one the session runs on) is refused: a session stays on the
machine it was started on.

Addressing follows herdr-core. A session on another machine is `<machine>/<id>`; any request naming one, in its path
or query, or carrying the `vibest-machine` header (`--machine` on `harness ls`, `project clone` and the other commands
that take it), is forwarded whole by one middleware (`server/src/machine/forward.ts`) over that machine's line, with
the caller's `vibest-session-id` and `vibest-project-id` kept and `via` naming this machine, and
B's answer is returned with B's ids turned into addresses. A call to a machine that is not connected fails (after
waiting up to 30 s for one being dialed); nothing is kept on A to send later. An id prefix without a machine names only
this machine's sessions. `vibest session link` and `run --with` resolve a prefix among A's sessions and the live
sessions of connected machines.
`List` (and `vibest ls`) answers `{ sessions, machines }`, as `hc ls` does: `sessions` has the local rows and
each connected machine's rows (addressed `id`, `machine` set), asked of all machines at once, with the issues of A each
one is on; `machines` lists every added machine, connected or not, with `state`, `since` and, when it is not connected,
`why`. Each machine is given 3 s, as herdr-core's `terminal_list` (api.rs:291-333): one that does not answer in time, or
whose `List` fails, adds no rows of its own, and every machine is listed with its line's state once the answers are in.
The event stream relays each connected machine's own stream to every user client, with `machine` set; vibestd keeps no
copy. A machine's relayed `server.connected` is the signal to read its lists through the local vibestd, and the
client keeps those rows while the
machine is not connected, drawn with its state, as herdr-core keeps its mirror. Its rows name a session on another
machine by its address, as `List` does: the row's `id`, its `parentId`, its `to` links and `session.removed` all carry
`<machine>/<id>`, so a client acts on a row with the id it was shown. From generation 32, `Session.Info.to` is
`Session.EdgeEnd`: between machines a nonlocal link carries only `machineId` (never a peer's local alias or a UUID as
`machine`); the receiving vibestd presents that end once—self by identity becomes bare, a known peer becomes that
peer's local alias, and an unknown id keeps `machineId` so the link is not lost and is not shown as local. Call inputs
and `SessionRef` stay unchanged. PROTOCOL stays 61; a peer on generation 31 is refused. A client
that calls for a machine goes to its local vibestd with the `vibest-machine` header or an address; it opens no
connection of its own to the other machine. The domain is in core, in `packages/core/src/machine/`: `machines.ts`
(add, dial, the connection and outbox receiving), `remote.ts` (the run and the merged List), `inbound.ts` (B's side of
the run) and `edges.ts` (links across machines); `packages/core/src/dispatch/route.ts` chooses between a run here and
one on another machine. Core reaches another vibestd only through the transport it defines, `Link`
(`packages/core/src/machine/link.ts`): open a line, call an operation, stream. The server implements it with ssh and the
pipe client (`packages/server/src/machine/line.ts`) and keeps the transport's own work: forwarding a request
(`forward.ts`) and relaying the event stream (`relay.ts`).

Errors follow hc. An error from B reaches A's caller unchanged, with B's type and message and no machine prefix
(`SessionNotFound`, `AmbiguousSession` and the rest the method declares).
A adds only its own line errors: `MachineNotFound` (`unknown machine "x"; machines: mb`), `MachineUnavailable` (`mb
is unreachable: <why>`, `still connecting to mb`, `mb needs a login typed by a person; in a terminal: vibest machine
login mb`, or `lost the line to mb during the call (…); it may have happened
there; check, then retry`) and `MachineIncompatible` (B is of another generation, or its release lacks the operation; the reason names the side to update). A call to
a machine being dialed waits up to 30 s, and to one in another state that is not connected fails at once; nothing is queued.

After `Remote.Hello`, A opens `Remote.Outbox`. For each item it runs one transaction (`Db.receiveRemoteItem`): the
recipient (none: logged and acknowledged); the grant, as herdr-core's `from_machine` (`remote.rs` 833-860): the
recipient has an edge to that machine (`session_edge` from it to that remote id, which `vibest run --machine`, `--from`,
`--with` and `session link` write) or the sending session has an edge to it (`session link` records an edge between
sessions on two machines on both: on the machine of its `from` as an edge to the other machine, on the machine of its
`to` as an `incoming` edge from the sender's id; none: logged as having no link to that machine and acknowledged, and a
`send` is answered with a held send to the sender saying it was not delivered, so adding a machine gives it no say over
sessions that did not reach it); an inbox row whose
`transfer_id` is the outbox id (found: only acknowledged); otherwise a `session.inbox.enqueued` with `transferId` set to that
id, from the remote agent session with its machine (a `notice` is from `"vibest"`), routed to the recipient while it
has not ended, else to its nearest living creator on A, else dropped without being handed to an agent. A `notice` has content
`<name>/<id>: <text>`; a `send` is a `send` row whose content is an `<vibest-agent-message>` carrying `<session-id><name>/<id></session-id>` and `<machine><name></machine>` (a pointer to `vibest result <name>/<id>` follows the text when the item was cut), so every id A shows for a session on B is the address `vibest read` and `vibest result` take. Then `Remote.Ack`. A pipe that drops
between the commit and the ack sends the item again at the next connect, and `peer_item` finds it wherever the first
copy was routed. The outbox stream failing (the 45 s silence of a held pipe, for one) counts as the connection going
down.

## Terminals on other machines

vibest's machine list is the source of truth, and a runtime that can show other machines' terminals mirrors it: it
gets B when vibest adds or reaches B, gets it back whenever vibest needs it and finds it gone, and loses it at
`vibest machine rm`. The transport stays vibest's own ssh pipe; the view is an extra on top of it.

- **What B tells A.** `Remote.Hello` answers `runtimes`: every runtime loaded on B with its `status`, `reason` and
  `link`, an opaque record from the runtime's optional `link()` member (hc: `{core: <B's hc core id>, session: <B's hc
  session, or "" when B's vibestd reached its core through HC_SOCKET>}`). A keeps the last list per machine in memory
  with its time.
- **The hooks.** `machine.connect.after` ("make sure your runtime has this machine") and `machine.remove.after` ("make sure it
  does not") carry `{name, target, machineId, runtimes}` and return notes. `connect` fires inside `Machine.Add` after the row is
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
  `k`, before `Read` names the terminal, before `machine ls` shows "here", and before `run --machine` writes a
  session with runtime `k`, A asks its runtime of kind `k` with `locate` where B's terminals are. `missing` (the
  runtime has no machine with the link's id) fires `connect` for that runtime and asks again. Still missing: the
  note is kept for 30 s, during which `ls`, `Get`, `Read` and `machine ls` show it without trying again; `run
  --machine` always tries, and still starts the agent, answering the note in `notes`. The pause starts when the
  repair gives up, so a hook that hangs to its 30 s bound is not run again by the next `ls`.
- **Which runtime B uses.** The forwarding rule of `run --machine` is unchanged by the view (A: remote sessions):
  `--runtime`, else the caller's terminal runtime, else A's entry session's, also when A's runtime of that kind has no
  `locate`. So when A runs in the herdr TUI or Rex and B does not have that runtime, B refuses the session with
  `NoRuntime`, recorded on A as for any refusal; pass `--runtime <kind B has>` to run it there (its rows then say they cannot be shown here). `ensure`
  runs before that write only when A's runtime of the forwarded kind has `locate`.
- **The address.** A remote row's `address` becomes A's view: found, `{machine: "local", id: <the terminal id A's
  runtime takes>}` (hc: `mb/t7@<A's socket>`); not found, `{machine: <name>, id: ""}` and `view` says why (the
  runtime's note, a failed repair, or `<name>'s <kind> agents cannot be shown here; vibest read <id> reads them` when A has no runtime of that kind with `locate`). `vibest read` prints `terminal here: <address>` or `not
  shown here: <view>` on stderr. `Machine.Add` also answers that core note for each kind of B's that A cannot show.
- **`machine ls`** gives per machine the runtimes of its last Hello (`runtimes`, each a `Runtime.Status`), whether
  this machine shows each runtime's terminals (`here: [{runtime, visible, as?, note?}]`, from `ensure`) and the last
  hook notes per plugin with their time (`notes`).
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
member called with one fails `not_found` ("a pane on <label>; vibest read and send reach it through vibest"). There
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

Read-model tables of the event log (schema.md), written only by their facts: `machine.added`, `machine.connected` and
`machine.removed`; `remote.seen`; `remote.outbox.queued` and `remote.outbox.acked`, durable events in the aggregate of the machine name (`machine.*`) or of the other machine's id (`machineId`, `remote.*`); `remote.outbox.queued`
names the sending session and, when the receiver is not the sender's own creator (a send or notice that passes an ended creator on to the nearest living one on another machine), the receiving session (`recipient`) in its data. A session that runs on B is only in B's event log, its `session.created` naming A in its `origin`; A
holds only its edges to it and issue references by address, and asks B for everything else.

```sql
CREATE TABLE machine (             -- A: another machine's vibestd this one dials
  name         TEXT PRIMARY KEY,   -- what --machine takes; the first part of an address racknerd/<id>
  target       TEXT NOT NULL,      -- ssh target; never a password
  machine_id   TEXT NOT NULL UNIQUE CHECK (length(machine_id) = 36),  -- B's identity id at machine add; never changed
  connected_at INTEGER NOT NULL,   -- last successful connect (the add is the first; machine.connected)
  created_at   INTEGER NOT NULL
) STRICT;

CREATE TABLE remote (              -- B: a vibestd that dials this one
  id           TEXT PRIMARY KEY CHECK (length(id) = 36),  -- that vibestd's identity id
  name         TEXT NOT NULL,      -- its identity name, as it last presented it
  connected_at INTEGER NOT NULL,   -- its last successful Remote.Hello (remote.seen)
  calls_me     TEXT NOT NULL DEFAULT ''  -- the name that vibestd uses for this one, from its Hello
) STRICT;

CREATE TABLE outbox (              -- B: what this vibestd delivers, or delivered, to a remote
  id         TEXT PRIMARY KEY CHECK (length(id) = 36),  -- random UUIDv4; the dedupe key on A (inbox.transfer_id)
  seq        INTEGER NOT NULL,     -- its remote.outbox.queued in the remote's aggregate: the order it is sent in
  machine_id TEXT NOT NULL,
  session_id TEXT NOT NULL,        -- the session that sends it
  recipient  TEXT,                 -- the session on the remote that receives it; null in rows from before it existed (then the sender's origin_session)
  type       TEXT NOT NULL CHECK (type IN ('send', 'notice')),
  text       TEXT NOT NULL,        -- the message, rendered on A by type
  created_at INTEGER NOT NULL,
  acked_at   INTEGER               -- its remote.outbox.acked; null: still to deliver
) STRICT;
CREATE INDEX outbox_machine ON outbox (machine_id, seq) WHERE acked_at IS NULL;
CREATE INDEX outbox_session ON outbox (session_id);
```

A row is still to deliver until A acknowledges it; then it stays as the record of that id.
