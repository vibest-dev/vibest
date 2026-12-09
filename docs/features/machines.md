# Machines

One machine's vibestd (A) can run agents on another machine (B) over ssh. Design:
[multi-machine.md](../design/multi-machine.md). Each capability below says what it is and when it counts as working.

## M1. Adding a machine and running on it

`vibest machine add` records B, B records A as a remote, and a second name for the same B is refused. `vibest run
--machine`, run by A's session, records the session on A as running on B and starts it on B under the same session id;
A's session gets one message (`<session-id>` session id and `<machine>` tag) with what the session sent, and nothing stays
waiting on B. `send`, `result`, `peek`, `interrupt` and `stop` take the session id alone and reach the session on B;
`ls` lists it once, with its machine. Each checkout is known by one remote, chosen the same way on
both machines (the GitHub CLI default, then `upstream`, then `origin`, then the others by name; network URLs only),
and the same repository matches across URL forms and ssh aliases for any host; a checkout with no such remote is refused
naming it.

## M8. A remote execution end sends nothing

When an execution ends on B without the session sending anything, B queues nothing for A, A's session gets no notice, and
`vibest result <id>` on A returns the execution's reply.

## M2. Messages survive a lost connection

A message sent while A's vibestd is stopped, and one sent while the ssh connection is down, each arrive once;
meanwhile `vibest ls` shows the machine as not connected. When a held message's target session was archived on B
meanwhile, A finds that out on reconnection, before it sends what it held: that message is dropped and its sender gets
one notice naming it and saying the session was archived, and the messages held for other sessions still arrive on B
once, on the same connection; nothing stays held.

## M3. Two machines on one B

Two machines using the same B are two peers, and each gets only its own messages and sessions. A session on A
reaches on B only the sessions it started, and B refuses a forwarded call that does not say whether the user or a session
made it. A takes a message from B only for a session linked to B (it started work there, or a link names a session
there) or one the sending session is linked to; a link between sessions on two machines is recorded on both, wherever
it is drawn. Anything else is not delivered: A logs it and sends the sender a message saying so. A session on B never reaches a
third machine through A: a send to a session on another machine B did not hear from is refused on B and nothing is sent.

## M4. Removing and re-adding a machine

`vibest machine rm` while a task is open, then adding B again under another name, delivers the message once.

## M5. Clear failures

An unknown machine, vibest missing on the target, ssh failing, the target being this vibestd, a different vibestd
behind the target, a commit the target does not have, and agents running `connect`, `machine add` or `machine login`:
each fails with its own message. A failed `machine add` says which state the machine would be in: `MachineIncompatible`
when it needs an update (another generation, or vibest missing there), `MachineUnavailable` with `state`
`needs_login` or `unreachable` otherwise. vibest on the target is found where the person's interactive login shell
finds it, so one installed with bun or npm, which put their folder on `PATH` in the shell's rc file, is found; a login
shell whose rc files never finish is given up after 8 s.

A saved machine is in one of five states, as in herdr-core, each with `since` and, when it is not connected, `why`:
`connecting`, `connected`, `needs_login` (ssh refused the key: a password or a code is needed), `needs_update` (B
speaks another generation, or vibest is missing there) and `unreachable` (anything else, a different vibestd behind the target included, which
`why` names). A keeps trying every machine: at once after a line that was up drops, then at 250 ms doubling to 30 s,
and a machine that needs a login after 2 minutes, then 5, then every 10. A line that sends nothing for 45 s is given
up. A call to a machine being dialed waits up to 30 s; a call to a machine in another state fails at once, saying
`still connecting to <m>`, `<m> needs a login typed by a person; in a terminal: vibest machine login <m>`, `<m> is
unreachable: <why>` or naming the side to update. `vibest machine login <m>`, run by the user, runs ssh to B's saved
target in the terminal, so ssh can ask for the password or code, keeps that login for 10 minutes and has A connect at
once over it.

## M11. A project of several repositories on another machine

`vibest run --machine` from a project of several repositories (a folder of git repositories) starts the session in B's
one project that holds exactly those repositories, in one worktree with A's folder names, each repository detached at
A's commit. B lacking one of the repositories refuses naming it and `vibest project add`; B lacking a commit
refuses naming the checkout and the commit; several such projects on B are listed and refused; nothing is started on
B for a refused run, and A handles the refusal as in M17. A reads the folder at each run, so a repository cloned beside a running project is included. Folder
names that would collide on B's file system are refused. A single-repository project runs as in M1, at A's commit
even when B keeps that checkout inside a project folder.

## M12. A B on another release

Machines connect when their vibest has the same generation, whatever their releases. A B of another generation is
`needs_update` in `vibest machine ls`, with a `why` naming B's release and the side to update: `run vibest machine
update <B>` when B is older, `update this machine` when B is newer, `install one release on both machines` when the
releases are equal. A connected B whose release lacks an operation A asks for refuses that one call the same way and
keeps the others. A `vibest run --machine` to an incompatible B answers with the session id and that note; `vibest ls`
on A shows the session `waiting for machine`, and B starts nothing. A keeps trying such a B, and once B runs
a release of the same generation A connects again by itself and the waiting session starts there.

## M21. Updating B from A

`vibest machine update <B>`, run by the user, brings B to this machine's exact version over B's saved ssh target, also
when B speaks another generation or B's vibestd does not answer: A sends B the published release archive for B's
platform, B checks its SHA-256 against the release's before anything is replaced, B's vibestd is replaced as by `vibest update` there (its agents keep running), and
A reconnects at once, so `vibest machine ls` shows B connected on this version when the command returns. A version with
no published release (a development build), a B on a newer vibest and a B whose version cannot be read are refused, and
nothing is changed on B.
`vibest machine add <B> <target>`, when B has no vibest or an older one, fails without a terminal naming `--install`
and records nothing; with `--install` it installs this version on B the same way and adds B, connected. Agents may run
neither.

## M13. Choosing B's project

When B has several projects holding A's repositories, B refuses `vibest run --machine` listing each with its id and
folder and saying to pass `--project`. `vibest run --machine <B> --project <id, id prefix or folder name>` runs in
that project, which must still hold exactly A's repositories at A's commits; another project's URL spelling does not
affect it.

## M14. Cloning a project

`vibest project clone <url> --machine <B>` clones the repository on B into B's `cloneDirectory` (from B's vibest.json,
default `~/code`) under the repository name, or into `--dir`, shows git's progress, and prints the new project of B.
Without `--machine` it clones here. The user or an agent may run it; vibest never clones by itself. A folder that is
not empty is refused. It clones the default branch: a run on B still needs A's commit there.

## M9. Listing another machine's harnesses

`vibest harness ls --machine <name>` prints the harnesses of that machine in the shape of the local list, asked of that
machine's vibestd each time, so a plugin only B has shows up; an agent can run it. An unknown machine and a machine that
is not connected fail with their own message and print no list.

## M6. B's herdr-core terminals on A

Adding a machine shows B's herdr-core terminals in A's herdr-core: a session on B is addressed by its terminal on A;
typing there starts an execution on B whose message arrives once; a rename is followed; a removed terminal comes back with the
next `vibest ls`; `vibest machine rm` removes them.

## M10. How loaded a machine is

`vibest status` gives this machine's load, and `vibest machine ls` gives each added machine's under `load`: usable cores, the share of CPU in use over a 200 ms sample, total memory and the memory the OS can hand out without swapping (on macOS free, inactive and speculative pages, not free alone; on Linux MemAvailable; a cgroup cap counts on Linux), and how many executions are working on that machine. Another machine is asked of that machine's vibestd, which measures itself. A machine that cannot be read has no `load` and says why in `loadError`; it never shows as idle. `vibest status` leaves `load` out when this vibestd cannot read it or does not answer within a second. On Linux the reading is what the tightest limit from vibestd's own cgroup up to the root and its CPU affinity allow, with reclaimable page cache counted as available. Nothing is stored and nothing is read on a timer; a reading is reused for 5 seconds.

## M7. B's herdr sessions on A

`vibest run --machine`, run by a session on A, opens in B's default herdr session (`default`), which `vibest machine add` saves on A and which
still works after B's vibestd restarts it; a plain herdr server on B is refused with a note to restart it; a prompt
typed there gives one message notice; `vibest ls` adds a removed entry back and `vibest machine rm` removes it.

## M15. Machine kind

Each vibestd detects its own machine `kind` (`server`, `cloud`, `linux`, `desktop`, `laptop`, `mac-mini`, `mac-studio`) once in memory at startup (`VIBEST_MACHINE_KIND` overrides detection when set to a valid kind), without persisting it to the database. Clients read the local machine's kind from `watch.subscribe` (`Snapshot.machineKind`), `server.ping`, and `vibest status`, and read each remote machine's kind (reported over `remote.hello`) from `watch.subscribe` (`Snapshot.machines` / `Machine`), `vibest machine ls`, and `vibest ls` (`machines`); a remote machine that has not yet connected omits `kind`.

## M16. One session id on both machines

`vibest run --machine <B>` writes A's session row (on machine B, with the commit and folders to start from), its links
and its first input in one step, then sends the session to B, which keeps a copy under the same id; `--issue` puts the
session on A's issue as it does here, and A's `vibest issue get` and `vibest ls --issue` list it with its machine. When B created the session but the connection dropped before A heard back, or A's vibestd stopped while
sending it, the run (or A's next start) still answers with the session id, `vibest ls` shows it as `waiting for machine` until B confirms, and A sends
it again on the next connection: there is only ever one session with that id, and a message sent to it arrives once.
A `vibest run --machine` while B is not connected is accepted the same way: the run answers with the session id and a
note, `vibest ls` shows `waiting for machine` (the machine's `why` is under `machines`), and A sends it when B is
connected again. A `vibest send` to a session on B while B is not connected, or before A has sent B the sessions
waiting for it after a reconnect, is accepted and kept on A: the send answers with a note that it is held for B,
`vibest ls` counts it under `held` on the session's row, and A sends it on the next connection, after the sessions
waiting for B, under the same request id: B admits it once. Messages to one session reach B in the order they were
sent; a later send to a session with a held message waits behind it. A held message that one session cannot take now
(busy, no runtime) does not hold up the others; it is tried again with the next send to B or the next connection. When
B refuses a held message (no such session, not allowed), or the session is archived, or `vibest machine remove` drops
it (the command says how many messages to which sessions), the sending session gets a notice that it was not
delivered, with the message; a message the user sent from a terminal has no session to tell, so its refusal is
written to A's vibestd log and the session's `held` count goes down. A held message skipped because its session
could not take it waits on A until the next send to B or the next connection, nothing retries it in between. When
B refuses one of the sessions A sends it after a reconnect, that session is marked refused and A goes on with the
others and the held messages. `send --steer`,
`interrupt`, `peek`, `result` and `stop` are about now: they fail while B is not connected (after waiting up to 30 s for
a B being dialed). A machine whose target now answers as a different vibestd is `unreachable`, saying so, and is
treated like any machine that is not connected; removing it and adding it again reaches the new vibestd. `vibest ls`
gives each machine 3 s: a machine that does not answer in time adds none of its own rows and is listed with the state
of its line.

## M17. B refuses a session

When B refuses a session (a missing commit or repository, no project, an unknown agent, a runtime it lacks), A marks
the session's first input failed with B's reason, the session that ran `vibest run` gets one notice saying so, and
`vibest ls` shows the session as `refused`. A does not send it to B again; it can be archived.

## M18. B restarts with a session waiting

A session on B that waits to start (for a slot) when B's vibestd restarts starts after B is back, without A sending it
again, and its message arrives on A once.

## M19. Archiving while B is away

`vibest archive <id>` for a session on B works while B is not connected: A archives it at once and, when B connects,
B archives its copy. On each connection A also sends the ids of its sessions on B, and B archives any copy from A
that A no longer has on B.

## M20. No handoff to another machine yet

`vibest handoff <id> --machine <other>` for a session that runs on one machine and would move to another is refused
with a non-zero exit saying a handoff to another machine is not supported yet; the session stays where it runs and its
process keeps running. A handoff on the machine the session runs on (another harness, provider or model) works.
