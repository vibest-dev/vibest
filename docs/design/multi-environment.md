# Multiple environments

An **environment** is the persistent execution context of one Vibest home. A and B below are environments;
A connects to B. Two homes can share a host. The OS host, an SSH destination, an hc core and a saved herdr
machine are not Vibest environments. See the [capabilities and CLI examples](../features/environments.md).

## Identity and storage

`<home>/identity.json` is state beside `vibest.db`, not configuration in `vibest.json`. For example:

```json
{ "id": "00000000-0000-4000-8000-000000000001", "name": "mac-mini", "machine_id": null }
```

- `id` is a lowercase UUID v4 (`Environment.Id`), stable across restarts and upgrades. `name` starts as the short
  hostname. A peer's chosen display name can differ. Labels are neither unique nor routing keys;
  the CLI resolves a typed name to its UUID before the call.
- `machine_id` is the existing host fingerprint, not the environment ID. The platform reads `IOPlatformUUID` on
  macOS or `/etc/machine-id` then `/var/lib/dbus/machine-id` on Linux. The probe is bounded at 2 s. If unreadable,
  vibestd warns and keeps the identity; a first start records `null`. A later readable fingerprint can fill in a
  null one after the database owner check. This is not protection against two copies with indistinguishable hosts.
- Startup holds the server lock. With no identity, vibestd creates one only if each database path (`vibest.db`,
  WAL, SHM and journal) is absent or an empty regular file. It syncs a temporary file and renames it. A missing
  identity beside existing data, malformed identity or mismatched recorded owner blocks startup. Restore the
  matching identity and database together from a stopped home; never delete the identity to regenerate an owner.
- A **clone** needs a fresh home and UUID. Copying a home is not cloning a project. A **move** would keep the
  owner and retire the original writer. A different readable host fingerprint currently blocks even an intentional
  move. Stopping both writers does not unlock it. Restore on the original host; there is no host-rebinding command.
  `vibest project move` concerns a checkout, not this identity.

The database pins the local owner under the `environment_id` key in `kv`. The incremental migration
`20261213000000_environment` changes working tables, not ledger rows. It checks copied rows, edge counts and
SQLite integrity in the migration transaction. The old baseline, migration IDs, event spellings, aggregate keys,
sequence numbers and stored JSON remain intact. Historical decoders and projectors read those facts; new writes
use the current events. Reopening a migrated database checks the owner without replaying the log.

Never resolve a historical label against today's registrations. The migration keeps provable session edges and
preserves uncertain ones separately in `unresolved_edge`, without granting access. A local edge is provable when
both ends are sessions of this database and neither was created elsewhere from the other's ID, whatever made it:
creation, `vibest session link`, `run --link`, `--with`, `--from` or a relink. Replaying the log still proves a
local link only by the creation sequence that made it. Issue membership preserves
unresolved entries on disk but exposes only proven references. Historical inbox senders may be `unresolved`.
An ambiguous transfer can remain held without acknowledgement; unsafe old outbox rows are not offered for
delivery. There is no automatic repair by matching names. See [Schema](schema.md#opening-and-migrations).

### Recovering historical links

If the upgrade leaves unresolved links, vibestd warns once in `vibestd.log` after commit. The warning includes
`unresolvedCount` and a sample of up to five original triples with well-formed IDs. To inspect **all** preserved
triples, even after the log is trimmed, run this read-only query against the upgraded home:

```sh
sqlite3 -readonly -header -quote "${VIBEST_HOME:-$HOME/.vibest}/vibest.db" '
  SELECT from_session_id, to_machine_id, to_session_id
  FROM unresolved_edge
  ORDER BY from_session_id, to_machine_id, to_session_id;'
```

The old format did not record the source environment. An empty `to_machine_id` means the **destination** was
local to this home, not that the source was local. A matching session ID, a label or a reverse link cannot prove
ownership. Verify both sessions and their environment UUIDs independently before restoring a link. If either
owner is uncertain, leave it unresolved.

For a link you still want, run [`vibest session link <from> --to <to>`](../features/sessions.md#s67-session-links)
in the project, each endpoint by its verified full session id. vibest looks for it here first, then in the connected environments.
Keep `--to` to grant only that direction. The new link does not remove the original triple: `unresolved_edge`
is historical evidence, not a list of outstanding repairs. Do not edit the database.

## Registration and transport

`vibest environment add <name> --ssh <address>` sends `environment.add` with a display name and
`target: { type: "ssh", destination }`; a plain `<address>` in place of the flag is the same. Names allow ASCII letters, digits, dots, underscores and hyphens, except
`.` and `..` alone. SSH destinations may include a user and port, not a password, whitespace, control characters
or a leading hyphen. The limit is 1024 bytes.

The target is one of two transports; everything above the byte stream (handshake, reconnection, forwarding, outbox) is
the same for both. `Ssh.dial` and `Iroh.dial` each return a `Dialed` (`packages/server/src/environment/dialed.ts`).

Over SSH, A runs `vibest connect` on B. That hidden CLI command joins stdin and stdout to B's Unix socket,
starting vibestd if necessary. The pipe carries the same HTTP API. In `packages/core/src/environment/`,
`Environments` owns connections, `Remote` starts and lists work, `Inbound` admits it, and `Edges` changes links.
Core defines `Link`; `packages/server/src/environment/line.ts` implements it. Only the environment modules use
the pipe and link directly. Runtime plugins are not the transport.

The first dial has 30 s. A checks `server.ping` for the generation and the operations `remote.hello`,
`remote.outbox` and `remote.ack`. Then `remote.hello { environmentId, name, callsMe }` records A in B's `environment`
table. B reports its own `environmentId`, name, version, kind and runtimes. Only after this exchange does A save
B in its own `environment` table. A refuses itself or a duplicate B, even under a new label; distinct peers
can use the same label. A reuses the first connection. A target answering later with a different UUID is
`unreachable`; A does not retarget old references. `vibest environment remove <environment>` stops the supervisor and
forgets the registration, not B's sessions or its pending messages.

`environment` has one row for each other environment, keyed by UUID, whichever way the two met:

| Column           | Meaning                                                              | Empty when                    |
| ---------------- | -------------------------------------------------------------------- | ----------------------------- |
| `name`           | The name `vibest environment add` gave it, else its own from hello   | Never                         |
| `ssh` or `relay` | How this one reaches it: the SSH destination, or the relay of a code | It was not added here         |
| `admitted_at`    | Since when an invite code lets it connect here (a **guest**)         | No code of this one let it in |
| `public_key`     | Its iroh key, once a code was used in either direction               | Only SSH was used             |
| `calls_me`       | What it calls this one, from its last hello                          | It has never connected here   |

Removing it here empties `ssh` and `relay`, revoking it empties `admitted_at`; neither touches the other. The key goes with
the last use of it. A row with nothing left is deleted; one with `calls_me` stays, because messages may still wait for that
environment. After a remove the given name stays until its next hello. An empty text in `calls_me` is from an old release
that did not say it.

A follows B's `runtime.status` through `event.subscribe`, and subscribes again, with backoff, when that stream ends or
fails while the line stays up. Each time it answers `server.connected`, A calls
`remote.hello` again for the runtimes: a status that changed before the subscription sends no event, and later changes
arrive after this answer.

`environment.list` returns `{ environmentId, data, guests, cursor }`. The outer ID belongs to the serving environment;
`data` contains the peers it reaches and `guests` the ones an invite code lets in. Read the owner even if there are no peers. `experimental.environment.load` measures
the serving host with a 5 s cache; a routed read has a 3 s limit. It takes no destination query field.

### Invite codes and iroh

`environment.invite` on B returns a code: B's iroh public key, its UUID, a 32-byte secret and the URL of its relay
(`packages/core/src/environment/invite-code.ts`). It also returns `url`, the link for a phone
(`packages/schema/src/device-link.ts`): the same key and relay, B's own `relays` and another secret, of 16 bytes so that the
QR code stays small. The secrets differ because they allow different things: a phone acts as B's user, an environment
does not. B keeps both in memory for 10 minutes, and using one ends both. `environment.add` on A
(`vibest environment add <name> --invite <code>`) with `target: { type: "iroh", code }` dials B on the ALPN `vibest/redeem/1` and sends the secret, A's UUID, name and
generation. B compares the secret in constant time. A different generation is refused without spending the code. On
success B stores A's public key and `admitted_at`, and the code is spent; A stores B's public key and B's relay URL.
Neither leaves through the API: the target of such an environment reads `{ type: "iroh" }`.

Every later connection uses the ALPN `vibest/pipe/1`. iroh proves the peer's public key. B looks it up among the rows with `admitted_at` and in `device`
before it reads a byte and closes any other key with code 403, which a phone reads as signed out. One UUID has one key and one key has one UUID,
checked in the transaction that writes the row. A conflict is refused and does
not spend the code; the old entry must be removed or revoked first. A also refuses, and does not save, an environment
whose `remote.hello` names another UUID than the code.

`serve-pipe.ts` is B's end of the pipe. It forwards a request to B's own Unix socket only when the request has exactly one
`via` and it names the guest's UUID; anything else gets `Forbidden`. The one exception is `GET /api/server/ping`, which A
calls before the handshake: it goes through with every vibest header removed. So a guest is always a remote caller, with
the access of any peer, and cannot pose as B's user, as a session or as another environment.

A phone uses the same two ALPNs. It sends its secret and its name, and B adds a row to `device` with an id of its
own; the phone keeps its secret key and B's public key and relays. The table that has the key decides where a request
goes: the one of a phone goes to vibestd's own listener on `127.0.0.1` with a bearer that only vibestd knows, without the `authorization`, `cookie` and `origin` headers
the phone sent, so it is a `Tcp` caller like the web UI. By that bearer the listener refuses it `web.open` and
`/auth/enter`: a browser's cookie lasts as long as vibestd, so it would outlive the removal of the phone. A phone that
was not used for 30 days is removed when `device` is read; its last use is written at most once a day.

An environment is a Vibest that does work, a device is what a person uses Vibest with, so a computer can be both.
`device.list` answers the guests and the table `device`, a guest with its UUID as `deviceId`, and `device.remove` takes an id of either.
`POST /api/device` (`device.add`) lets the user—including a phone that is already connected—admit another device by its 64-character lowercase hex iroh public key and name, starting the iroh listener first and writing `device.added` through `RemoteStore.addDevice` to answer `{ deviceId, environmentId, name }` without forwarding or changing `PROTOCOL` (75). Re-adding an existing device key keeps its `deviceId` and updates its name, while an agent caller or a key already bound to a linked environment is refused with `Forbidden`.
`environment.list` and `environment.revoke` know guests only.

`Guests` (`packages/server/src/environment/guests.ts`) owns invites, the accept loop and the live connections. It accepts
from its start while there is a guest or a device, else from the first invite, and then until vibestd stops, so that one
that was removed still hears it. `device.remove` and `environment.revoke` delete the row, then close its connections; a
connection registers itself before the guest lookup, so none slips between the two. `Iroh` owns the key
(`<home>/iroh.key`, 0600, made on first use) and one shared endpoint, bound on first use and closed a minute
after its last use. `packages/cli/src/vibestd/iroh.bun.ts` is the only file that imports `@number0/iroh`, on demand.

With `relays` in `vibest.json` the endpoint starts from iroh's minimal preset with those relays only: it publishes nothing
to iroh's lookup service and asks it nothing. A dials the public key with the saved relay URL, which is enough by itself.
`Iroh` refuses to dial, for a code or a reconnection, when that URL is not one of `relays`. It compares them as
iroh does: a missing `/` at the end of the path, a trailing dot on the host and the default port make no difference.
By default the lookup service stays on and the saved URL is a hint.

## Routing versus placement

| Purpose                     | Selector                                                                     | Effect                                                                                                                                                       |
| --------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Route a supported operation | `vibest-environment-id: <uuid>`, CLI `--environment <environment>`           | The selected owner handles the request. Omission or self is local.                                                                                           |
| Place new work              | `session.run` body `environmentId`, CLI `run --environment <environment>`    | A handles the run for its calling session. Omission or self starts here; B is called via `remote.run`. Any routing header on `session.run` is an error.      |
| Manage A's saved connection | `environment.connect` or `environment.remove` path parameter `environmentId` | A manages its registration for B. The path is not a forwarding header.                                                                                       |
| Reference a session         | `{ environmentId, sessionId }`                                               | Both full IDs are required, even for a local endpoint. This names an object, not a route. The CLI takes the full session id alone and finds the environment. |

On both Unix and authenticated TCP, `forward.ts` uses the matched HTTP endpoint. A malformed or repeated target
is not a local call; an unknown UUID fails. A does not infer a destination from a name, URL fragment, session ID,
runtime address, arbitrary JSON or text. The Go operation's `Environment` flag says which `vibest api` operations
take `--environment-id`. A project-scoped call such as `session.launch` also needs the destination's project, with
`--project-id`. A's working directory never chooses a project on B.

A consumes the target header, authenticates the local caller and sends `vibest-generation` and `via: 1.1 <A UUID>`
with the caller's scoped project and full session ID when applicable. It does not send a bearer token, `prefer`
or the local protocol number. B checks the registered origin and the operation's access rules. A forwarded session
is not a local session on B, even if their IDs coincide. A user without a project can ask for B's global session
list. A peer request cannot be forwarded again. Process and link operations marked `here` in the protocol stay
at the receiving vibestd; see [M22](../features/environments.md#m22-routing-a-call-to-another-environment).

Releases can differ within a generation. A checks B's
`remote` list before using an operation; a missing operation does not break other calls. A skips an event of B it
cannot read (`knownEvents`), so a new event type does not end the stream. `server.ping` and
`server.stop` keep the parts an older release decides on, and so does `server.upgrade`.
The upgrade handover and older harness `hook.executionEnd` bodies keep their separate
[compatibility rules](../../.agents/rules/protocol-versioning.md).

## Host kind

Each vibestd detects its own host `kind` once at startup and keeps it in memory; nothing is stored. The kinds and how each is
detected are in [`kind.ts`](../../packages/server/src/environment/kind.ts).

A keeps B's reported `kind` in memory. Before the first successful handshake it may be absent. The local
`server.ping`, remote listings and `environment.updated` all call it `kind`.

## SSH and connection states

`sshArgv` in `packages/server/src/environment/ssh.ts` uses batch mode, `ServerAliveInterval=15` and
`ServerAliveCountMax=3`. SSH resolves config aliases. The remote shell asks the interactive login shell for its
PATH, falling back to a non-interactive login shell, with 8 s per attempt and shell output isolated from the pipe.
It prepends `$HOME/.local/bin` and that PATH before finding `vibest`. The Go CLI shares the control socket
`<home>/ssh-<12 hex>` (low 48 bits of FNV-1a 64 over the destination) for probes, installation and login.

`vibest environment login <environment>` uses the saved destination, `ControlMaster=auto`, `ControlPersist=600` and
`BatchMode=no` in a terminal so SSH can ask for a password or code. It requests `environment.connect` immediately.

Each registered UUID has one supervisor. `connecting` waits up to 30 s for a normal call. `connected` means the
line passed the handshake. A drop triggers immediate redial, then a 250 ms delay doubling to 30 s; the pipe
pings every 15 s and gives up after 45 s of silence. The other states fail calls immediately:

- `needs_login`: SSH rejected authentication. Retry after 2 minutes, then 5, then every 10.
- `needs_upgrade`: vibest is missing, the generation differs or a required line operation is unavailable.
- `unreachable`: other failures, including a different identity at a saved target. A refusal by B is not retried.

`EnvironmentUnavailable` reports `status`; `EnvironmentIncompatible` names the version problem. A failed initial
add may not yet know the UUID. If a write lost its answer, inspect its effect before retrying: a broken connection
does not imply that B did nothing.

### Updating B from A

A B added with an invite code upgrades itself. A's vibestd (`Environments.upgrade`) opens a separate connection, reads
`server.ping` and calls `server.upgrade { version, restartAgents }` with A's own version. That call and `server.ping` stay the
same across releases and skip the generation check, so a B of any later or earlier generation answers them
([protocol-versioning rule 4](../../.agents/rules/protocol-versioning.md)). B's vibestd answers only a remote caller. It runs its own
`vibest upgrade --to <version>` detached, with the output in `<home>/upgrade.log`, because that command stops vibestd before
it is done (`packages/cli/src/upgrade.ts`). So a lost connection means "restarting", and A reads `server.ping` every second,
until it reports the version (90 seconds), and reconnects (30 seconds); the error says which of the two is not confirmed. Only the user may
call `environment.upgrade`, and it refuses a B added over SSH. An error answer carries the reason the command printed.
`--to` takes a semantic version, installs only a newer one, and always from the source B's install records.

A B added over SSH is upgraded over ssh instead, which also works when its vibestd does not run.
`vibest environment upgrade <environment>` follows `hc machine update`: the CLI, not
vibestd, runs ssh to the saved target, so it works when the line is down, B speaks another generation or B's vibestd
does not answer, and a B with no vibest or an install.sh one needs only ssh, sh, tar and curl, not a working vibest nor
a network. In order:

1. One ssh call asks B for `uname -s`, `uname -m`, Rosetta, musl, `vibest --version`, `$HOME` and every `vibest` on
   its `PATH` with the file it resolves to, its own `--version` and whether the user there can write to its folders;
   `update.ResolvePlatformTarget` turns the first four into B's release target. B keeps exactly one install, so what is
   found decides how B is upgraded (`refusal` and `packaged`, `go/cli/environment_upgrade.go`): none, or one at `$HOME/.local/bin/vibest` (the
   link install.sh replaces), takes steps 2 and 3; one inside a package manager's global folder (`update.OwnerOf` on
   the resolved path, the test `vibest upgrade` applies to itself) takes the package-manager step below instead;
   several, or one anywhere else, are refused with nothing changed, the first naming each install with
   its version and `update.RemoveCommand` (an entry that is a file, not a link, is said to be managed by another tool:
   deleting a shim removes nothing). That command, which `vibest upgrade` and `vibest doctor` show for this machine too,
   uses `sudo` for a folder the user cannot write to, passes npm's own `bin` in `PATH` because sudo's `secure_path` lacks
   it, and also removes a link outside npm's or bun's `bin`, which the uninstall would leave pointing at nothing. The
   resolved path alone decides the kind, so a vibest reached through a wrapper script (pnpm's, a version manager's shim)
   is "anywhere else" and refused: install.sh would put a second vibest beside it, and which copy a shell then runs would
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
   update does (U2, U12): agents keep running, and restart in place only when the person
   answers yes in the terminal ssh gives them (`ssh -t`); without a terminal they keep running on the old one.
5. A reconnects at once: `environment.connect` (`POST /api/environment/{environmentId}/connect`) restarts the supervisor without its
   backoff and answers once the environment leaves `connecting` (within 30 s).

`vibest environment add <name> --ssh <address> --install` runs the installation and takeover before adding, when the probe finds no vibest or an older one,
including a peer that already speaks this generation: a plain add would connect and leave that release. Without
`--install`, add is tried first; when it fails and the probe finds no vibest or an older one, a terminal asks and
otherwise the command fails naming `--install`, and nothing is recorded.

## Starting a session on B

A session on A requests `vibest run --environment <environment> -- <prompt>`. A resolves the chosen agent, optional
issue and any `--from`, `--to` and `--with` references. A sends B the task, agent, carrier choices, files, runtime
kind, request ID and pinned repository details. Remote runs reject `--env`, `--runtime-session`, `--worktree` and
`--split`. The caller's terminal environment stays on A. The runtime is explicit or detected from the caller; B
handles its own defaults and availability. The prompt limit is 1 MiB on both ends.

`remote.run` carries A's project and session in the caller headers. B creates the session with its own ID and
`origin: { environmentId, projectId, sessionId }` referring to A, not a local parent on B. B's plugins, admission
limit and restart handling apply. A rejected project, commit, runtime or agent fails the run. B checks a repeated
request against the destination project, source environment and creator before returning the original session.

A returns B's `{ environmentId, sessionId }` and any notes. A stores the creator's outgoing edge, additional links
and any issue membership after B replies. It does not store a session replica, synchronize sessions or copy the
issue to B. These are separate writes, not a transaction across environments. A handoff, stop, archive, result or
terminal read targets the owning environment and takes a bare session ID or unambiguous prefix there. A handoff
changes the carrier, not the owner.

### Repository identity and placement

At each run A reads the project folder. For a single checkout it pins `repository`, `identity` when available and
`commit` (HEAD). For multiple repositories it sends `repositories` with those fields and each folder name. No
uncommitted edits are sent. Both sides choose a network fetch URL in GitHub CLI default, `upstream`, `origin`,
then alphabetical order (`packages/core/src/project/repository-url.ts`). Local paths and file URLs do not count.

Matching prefers identical URLs, then canonical host/path. SSH aliases use `ssh -G` on the side reading the URL;
success is cached, failure or a 5 s timeout uses the alias. Canonicalization drops scheme, user, port, leading
`~/` or `/`, trailing slash and `.git`, folds case and removes a host's `www.` prefix and trailing dot. It maps
`ssh.github.com`, `altssh.gitlab.com` and `altssh.bitbucket.org` to the usual forge hosts. This can conflate
case-sensitive paths or repositories distinguished by user or port. Commit presence is not proof of identity.

B first narrows by `--project` when provided (full ID, unique prefix of at least eight characters or folder name).
For one repository it prefers projects containing the exact URL, otherwise the canonical identity. For several,
it pairs exact URLs first within each project, then matches remaining identities one to one. One project must
hold exactly the requested set. B rejects ambiguity, unsafe or colliding folder names and missing commits before
starting. B creates detached worktrees at A's commits and uses A's folder names for a multi-repository request.
A local run does not accept `--project`.

### Cloning a project

`vibest project clone <url> --environment <environment>` explicitly clones and registers a checkout on B. No run
clones, fetches or pulls. The default is the repository name under `~/code` on the owner. A
`--directory` sent to B is an absolute path there; without a target the CLI resolves a relative directory
against its working directory. A nonempty destination is refused. Git checks out the default branch, not A's
pinned commit. `project.clone` streams progress and ends with `{ projectId, directory }`. This copies a repository,
not an environment, a project history or a session.

## Links and return messages

Session links are directed `{ from, to }` pairs of full `Session.Ref` objects. A validates each endpoint in its
owner's project scope, then applies explicit links to each endpoint owner. Links grant messaging, not management.
For a normal send, A forwards to B over a live connection; A keeps no retry queue. Steering also requires
permission to interrupt. The target does not accept a display label as a caller identity.

For a session B runs for A, a **queued** send addressed to A takes the return path. B compares the target UUID
with the sender's stored `origin_environment_id`, not its registrations. B requires a linked recipient and uses
its outbox even if it has also added A. A return can wait while A is disconnected. Merely adding an environment
does not turn arbitrary sends into returns.

`--steer` always uses the live path, even toward the origin. With a reverse connection B can steer a child it
started on A, but a link back to its own creator grants no such right. A failed steer never enters the outbox.

- B records `remote.outbox.queued` for a send or notice. An execution end alone queues nothing. B deduplicates
  send requests by sender and request ID, separate from the random transfer ID. `remote.outbox` streams eligible
  pending rows in sequence order, then follows new commits. Archiving the sender makes its pending sends
  ineligible; its notices stay eligible.
- A checks the source and actor. The recipient must have an edge to B or the sender an edge to that recipient.
  A logs unknown or ungranted deliveries and tries to report a rejected send. For an ended recipient, A can
  deliver to a living local ancestor; without one it records a drop. No peer request is routed through A to C.
- A acknowledges handled items with `remote.ack { itemIds }` after processing them, including rejected deliveries.
  For a committed transfer, a retry after a lost acknowledgement matches `(source_environment_id, transfer_id)`,
  so it does not queue a second copy. Historical ambiguity can block acknowledgement. B records
  `remote.outbox.acked` and retains the acknowledged row.
- A message that was accepted and then fails goes back to the session that sent it, by environment UUID and session ID,
  as a notice in the outbox of the environment where it failed. Only an environment that has connected there reads that
  outbox: when the message failed on A and B has never connected to A, the notice goes to the failed session's creator.
  A root session has no creator, so then nobody is told.

## Lists and events

A project-scoped `session.list` merges local rows with peer rows, with 3 s per peer. A skipped peer still has
a connection state in `environments`. The cursor orders by `createdAt`, `sessionId`,
then `environmentId`; clients should pass `cursor.next` unchanged. A user listing globally on B reads B's rows,
not another fan-out. `issue.get` matches sessions by both `environmentId` and `sessionId`.

Each HTTP `event.subscribe` envelope carries its source `environmentId`, including `server.connected`. A emits
its own `environment.updated` about B: the envelope names A and `data.environment.environmentId` names B.
A local user stream relays B's non-environment events, not B's peer inventory. A session subscribes only to its
own project's events on its owner; a forwarded session cannot subscribe on B. On a relayed `server.connected`,
refresh that owner's lists. A new stream is not a ledger replay. A stream leaves out a `session.updated`
or `session.status` equal to the last one it sent for that session. A stream that another vibestd reads leaves out only
`session.status`: the reader gives each `session.updated` the terminal address it sees at that moment. The source field is on the HTTP envelope, not
on plugin subscriptions or stored facts.

Forwarding projects declared session and project views, including terminal visibility, not strings that look like
identifiers. It leaves message text, replies and free-form JSON alone. A large response spills on the caller's
side after projection. B's typed errors are not rewritten into local identifiers.

## Terminals in other environments

A terminal mirror is optional. B reports runtime status and an opaque `link` in `remote.hello`. A's built-in
runtime plugins subscribe to `environment.connect.after` and `environment.remove.after` with the registration's
UUID, display name, target and reported runtimes. The hc and herdr plugins mirror over SSH and skip any other target. A reconnect or runtime registry change can refresh a
mirror. Runtime hook failures become notes, not a different placement or a failed Vibest connection.

Reads (`vibest ls`, `session.get`, `session.read`, `vibest environment ls`, peer events) only ask the matching runtime's
`locate` for a local view, without the environment lock: a missing mirror is a note, the last failed repair's note
when there is one. Repair is `Environments.ensure`, on a run: under the environment lock it fires the connect hook
and looks again. The connect hook also runs on every connect and when a runtime plugin loads.
`vibest environment ls` reports `runtimes`, `here` (visibility, runtime alias and notes) and hook notes. It
does not promise a terminal can be focused, or that another runtime's connection is healthy.

What a hook did or could not do is kept as its note until the hook runs again. How a mirror is _now_ is asked of
`locate` at every read and stands in `here` only: a hook that says it too, for the answer of `vibest environment add`,
marks that note `kept: false`. When a runtime sends a `mirrors` event, vibestd asks `locate` again and sends an
`environment.updated` with the new `here` for each connected environment, so that clients need no new read.

- The session keeps B's `environmentId`. A visible terminal uses `{ runtime, target }` in A's runtime. Otherwise
  the terminal retains B's target and carries B's `environmentId`. A session without a terminal has `null`.
  `vibest read <id> --environment <environment>` asks B for the screen even without a local mirror.
- herdr-app uses environment UUIDs for Vibest requests, not the app's native machine labels. Its machine and
  workspace choices for files and terminals belong to the runtime. Terminal input travels through that runtime;
  the harness on B reports the execution to B's vibestd.
- Rex can match a reported host ID and give a host hint. It does not proxy another host's blocks.

The hc plugin (`runtime-herdr-core/src/machines.ts`) identifies a mirror by hc core ID, not the environment's
name. It uses `machine.list`, `machine.add` and `machine.rm`, and the hc session from the link. It accepts an
existing core under another name. An unknown socket session, conflicting name or ambiguous removal can produce
a note instead of a write. It tracks registrations by environment ID, checks shared use before replacement or
removal and reconciles held registrations each time the core comes online. `locate` matches `vibest.session` under the core's hc
machine name. A native address like `build/t7` is not a session selector. A herdr-core here that does not answer and a
machine that is not connected (`needs_login`) are notes of `locate`, so they are gone once herdr-core is back or has
reached that machine again; the `mirrors` event tells of both.

The herdr plugin (`runtime-herdr/src/machines.ts`) uses herdr's saved SSH machines, which live on the client side
(`$XDG_STATE_HOME/herdr/client/endpoints.json`, read and written only through `herdr machine …`). B's `link` is
`{session, version}`: herdr's default session `default`, where B opens agents started by other environments (open's
`remote`), and the version its server answers to `ping` (none when that session is not running). A's `locate` reads
`herdr machine list --json` and takes the profile whose target (without `ssh://`) and session equal the event's target
and the link's session, under any label: none is `missing`, a disabled one is a note with `herdr machine enable <id>`.
For each terminal B reported, `locate` adds the matching profile label as the runtime target's `machine` field without reaching B; a terminal in a herdr
session A has no enabled profile for gets a note. A's herdr server never holds B's panes, so
such an id is only a place to look in the herdr sidebar: operations on a mirrored pane fail `not_found` ("a pane on <label>; vibest read and send reach it through vibest"). There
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
environment hook's 30 s bound. `remove` runs `herdr machine remove <id>` for the profile of the link's session, or with no
link the one with the event's target and session `default` (several: a note); removing a profile leaves B's sessions
running. There is no re-check on a herdr server restart: the catalog is a client state file that a restart keeps, and
`ensure` repairs at the next run.

herdr saves only a B session whose server is its own session leader (`getsid(0) == getpid()`, reported as
`detached_server_daemon` by `ping`). Agents started by other environments open in B's session `default`; when it is not running,
vibestd on B starts it with `herdr server --session default` spawned detached, which makes the server a session
leader (`setsid`), so the profile A saved keeps reaching B's agents after that session restarts (E2E M7). The first
`herdr machine add` may start that session itself through ssh, as herdr does for any saved machine. A session started some other way, such as `herdr server` typed in a shell, is refused; B's `link` then
carries `detached: no` and the refusal note says to restart that session on B once no agent runs there.

Limits: a profile is found by target string and session, so B saved by the user under another ssh alias gets a second
profile; herdr has no server id, so a target that now reaches another herdr server goes unnoticed; `vibest ls` cannot
say whether herdr's link to B is up; B's `link` is read when A connects, so its version and `detached` are as of then;
and the catalog is global for the user on A, so the profile shows in every herdr session's TUI there.
