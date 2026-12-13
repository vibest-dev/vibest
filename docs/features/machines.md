# Machines

One machine's vibestd (A) can run agents on another machine (B) over ssh. Design:
[multi-machine.md](../design/multi-machine.md). Each capability below says what it is and when it counts as working.

## M1. Adding a machine and running on it

`vibest machine add` records B, B records A as a remote, and a second name for the same B is refused. `vibest run
--machine <B>`, run by A's session, starts the session on B, which answers with its own id; the run prints the session's
address `<B>/<id>`. A's session gets one message (`<session-id>` with the address and `<machine>` tag) with what the session sent, and
nothing stays waiting on B. `send`, `result`, `read`, `interrupt`, `stop` and `archive` take the address and reach
the session on B; `ls` lists it once, with its machine. Each checkout is known by one remote, chosen the same way on
both machines (the GitHub CLI default, then `upstream`, then `origin`, then the others by name; network URLs only),
and the same repository matches across URL forms, letter case, a `www.` prefix, ports, ssh aliases and a forge's
ssh-over-443 host (`ssh.github.com`, `altssh.gitlab.com`, `altssh.bitbucket.org`) for any host; a checkout with no such remote is refused
naming it.

## M8. A remote execution end sends nothing

When an execution ends on B without the session sending anything, B queues nothing for A, A's session gets no notice, and
`vibest result <id>` on A returns the execution's reply.

## M2. Messages survive a lost connection

A message a session on B sends to A while A's vibestd is stopped, and one sent while the ssh connection is down, each
arrive once after A connects again; meanwhile `vibest ls` shows the machine as not connected. A message to a session on
B while B is not connected is not kept on A: the send fails at once saying so, and the sender sends it again later.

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
when it needs an update (another generation, or vibest missing there), `MachineUnavailable` with `status`
`needs_login` or `unreachable` otherwise. vibest on the target is found where the person's interactive login shell
finds it, so one installed with bun or npm, which put their folder on `PATH` in the shell's rc file, is found; a login
shell whose rc files never finish is given up after 8 s.

A saved machine is in one of five states, as in herdr-core, with `why` when it is not connected:
`connecting`, `connected`, `needs_login` (ssh refused the key: a password or a code is needed), `needs_upgrade` (B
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
`needs_upgrade` in `vibest machine ls`, with a `why` naming B's release and the side to update: `run vibest machine
upgrade <B>` when B is older, `update this machine` (`vibest upgrade`) when B is newer, `install one release on both machines` when the
releases are equal. A connected B whose release lacks an operation A asks for refuses that one call the same way and
keeps the others. A `vibest run --machine` to an incompatible B fails with that note and B starts nothing. A keeps
trying such a B, and once B runs a release of the same generation A connects again by itself.

## M21. Updating B from A

`vibest machine upgrade <B>`, run by the user, brings B to this machine's exact version over B's saved ssh target, also
when B speaks another generation or B's vibestd does not answer: A sends B the published release archive for B's
platform, B checks its SHA-256 against the release's before anything is replaced, B's vibestd is replaced as by `vibest upgrade` there (its agents keep running), and
A reconnects at once, so `vibest machine ls` shows B connected on this version when the command returns. A version with
no published release (a development build), a B on a newer vibest and a B whose version cannot be read are refused, and
nothing is changed on B.
B keeps exactly one vibest install. A B with no vibest, or whose one vibest is where install.sh puts it
(`~/.local/bin/vibest`), gets the archive as above. A B whose one vibest is a link into a bun or npm install
is upgraded the way it was installed: B's package manager installs this exact version from the npm registry B reaches,
nothing is sent from A, and the command says so before it runs it; when that fails, the command shows what the package
manager said and names the other way (remove that install there, then run again to send the archive). A B with several
vibest installs on `PATH` is refused, naming each with the command that removes it (an entry that is no link, a wrapper
script or a copy, is named as managed by another tool instead), and so is a B whose one vibest is neither of the two
kinds, which includes one reached through a wrapper script (pnpm's, a version manager's shim): nothing is changed
there, vibest does not choose which install to keep, and the message says to upgrade that vibest there the way it was
installed or remove it and run again.
`vibest machine add <B> <target> --install`, when B has no vibest or an older one, installs this version on B the same
way and adds B, connected, also when B already speaks this generation and a plain add would connect on the older
release. Without `--install`, an add that cannot connect because B has no vibest or an older one fails without a
terminal naming `--install` and records nothing; in a terminal it asks first. A B with a newer incompatible vibest
gets the message to update this machine, with no install offer. Agents may run neither.

## M13. Choosing B's project

When B has several projects holding A's repositories, B refuses `vibest run --machine` listing each with its id and
folder and saying to pass `--project`. `vibest run --machine <B> --project <id, id prefix or folder name>` runs in
that project, which must still hold exactly A's repositories at A's commits; another project's URL spelling does not
affect it.

## M14. Cloning a project

`vibest project clone <url> --machine <B>` clones the repository on B into `~/code` of B under the repository name, or into
`--directory`, shows git's progress, and prints the new project of B.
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

`vibest status` gives this machine's load, and `vibest api experimental.machine.load --machine <name>` gives an added machine's: usable cores, the share of CPU in use over a 200 ms sample, total memory and the memory the OS can hand out without swapping (on macOS free, inactive and speculative pages, not free alone; on Linux MemAvailable; a cgroup cap counts on Linux), and how many executions are working on that machine. An agent session reads both the same way and gets the user's answer, and `vibest machine ls` lists the machines for it as for the user, so a session sees another machine before it sends work there. Another machine is asked of that machine's vibestd, which measures itself. A machine that cannot be read fails the call saying why (`MachineUnavailable` or `MachineIncompatible`); it never shows as idle. `vibest status` leaves `load` out when this vibestd cannot read it or does not answer within a second. On Linux the reading is what the tightest limit from vibestd's own cgroup up to the root and its CPU affinity allow, with reclaimable page cache counted as available. Nothing is stored and nothing is read on a timer; a reading is reused for 5 seconds.

## M7. B's herdr sessions on A

`vibest run --machine`, run by a session on A, opens in B's default herdr session (`default`), which `vibest machine add` saves on A and which
still works after B's vibestd restarts it; a plain herdr server on B is refused with a note to restart it; a prompt
typed there gives one message notice; `vibest ls` adds a removed entry back and `vibest machine rm` removes it.

## M15. Machine kind

Each vibestd detects its own machine `kind` (`server`, `cloud`, `linux`, `desktop`, `laptop`, `mac-mini`, `mac-studio`) once in memory at startup, without persisting it to the database. Clients read the local machine's kind from `server.ping` and `vibest status`, and read each remote machine's kind (reported over `remote.hello`) from `event.subscribe` (`machine.updated`), `vibest machine ls`, and `vibest ls` (`machines`); a remote machine that has not yet connected omits `kind`.

## M16. A session lives on the machine that runs it

A session on B belongs wholly to B: A keeps no row of it. A names it by its address `<B>/<id>`, B's own id behind B's
name, and every call naming that address (`send`, `send --steer`, `result`, `read`, `interrupt`, `stop`, `archive`,
reading it) is forwarded to B as it is made and answered by B. A keeps only what is its own: a link from its session to
the session on B and, with `run --issue`, the address on A's issue, so A's `vibest issue get` and `vibest ls --issue`
list it with its machine. The session on B gets no issue fact: the issue is A's record, and A keeps it current.
`--machine <B>` on any command that takes it (`harness ls`, `project clone`) is sent as the
`vibest-machine` header and the whole request is answered by B.

A run or a call to a B that is not connected fails at once (after waiting up to 30 s for a B being dialed), saying so,
and nothing is written on either machine to be sent later. B admits a run or a send with the same request id once, so
sending it again after an answer was lost is safe: the run answers with the same id and the message arrives once. An
id prefix without a machine names only this machine's sessions; a session on another machine is reached by its
address. A machine whose target now answers as a different vibestd is `unreachable`, saying so, and is treated like
any machine that is not connected; removing it and adding it again reaches the new vibestd. `vibest ls` gives each
machine 3 s: a machine that does not answer in time adds none of its own rows and is listed with the state of its line.

## M17. B refuses a session

When B refuses a session (a missing commit or repository, no project, an unknown agent, a runtime it lacks), `vibest
run --machine` fails with B's reason and nothing is recorded on A or started on B.

## M18. B restarts with a session waiting

A session on B that waits to start (for a slot) when B's vibestd restarts starts after B is back, without A sending it
again, and its message arrives on A once.

## M19. Archiving a session on B

`vibest archive <B>/<id>` archives the session on B, as `vibest archive <id>` does there. While B is not connected it
fails saying so, and the session stays as it is on B. A project on B is archived the same way: `project.archive` with
the `vibest-machine` header archives it on B for the user on A (herdr-app's Archive on an mb project); a session on A
that sends it is refused.

## M22. Every call reaches another machine

Any call a client makes to its local vibestd can name another machine with the `vibest-machine` header (or a session
address), and is answered by that machine under its own rules for the one who made it: the user on A reads B's issues,
attention queue and project, replies to an attention item of a session on B, marks that session seen and reads its
events, as the user on B would. B answers a session on A as it answers a session of its own, which answers that item
too. `experimental.machine.load` names the machine in its own query and is answered there; it is not sent on again.

These stay on the machine asked. This vibestd's own process: `server.ping` and `server.stop` (those two keep their
names and payloads), the harness `hook.*` and `inbox.*` calls, `session.attach`, `session.claim` and `session.run`
(`session.run` still starts the new session on the machine named in its body), `debug.heapDump`, and
`experimental.agent.restart` (`afterPid` is this process). The machine link: `machine add`, `connect` and `rm`, and
the `remote.*` calls that keep the link. A call that arrived from another machine is not sent further.

## M20. A handoff stays on the session's machine

A session is handed over on the machine it runs on (another harness, provider or model). `vibest handoff` takes no
machine: it has no `--machine` flag, so a handoff that names one fails at the parser with a non-zero exit (`unknown flag: --machine`),
nothing is sent, the session stays where it runs and its process keeps running.
