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
meanwhile `vibest ls` shows the machine as not connected.

## M3. Two machines on one B

Two machines using the same B are two peers, and each gets only its own messages and sessions. A session on A
reaches on B only the sessions it started, and B refuses a forwarded call that does not say whether the user or a session
made it.

## M4. Removing and re-adding a machine

`vibest machine rm` while a task is open, then adding B again under another name, delivers the message once.

## M5. Clear failures

An unknown machine, vibest missing on the target, ssh failing, the target being this vibestd, a different vibestd
behind the target, a commit the target does not have, and agents running `connect` or `machine add`: each fails with its
own message.

## M11. A project of several repositories on another machine

`vibest run --machine` from a project of several repositories (a folder of git repositories) starts the session in B's
one project that holds exactly those repositories, in one worktree with A's folder names, each repository detached at
A's commit. B lacking one of the repositories refuses naming it and `vibest project add`; B lacking a commit
refuses naming the checkout and the commit; several such projects on B are listed and refused; nothing is started on
B for a refused run, and A handles the refusal as in M17. A reads the folder at each run, so a repository cloned beside a running project is included. Folder
names that would collide on B's file system are refused. A single-repository project runs as in M1, at A's commit
even when B keeps that checkout inside a project folder.

## M12. A B on an older protocol

A `vibest run --machine` to a B whose vibest speaks an older protocol is refused on A with `run vibest update on <B>`;
A records nothing and B starts nothing.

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

Each vibestd detects its own machine `kind` (`server`, `cloud`, `linux`, `desktop`, `laptop`, `mac-mini`, `mac-studio`) once in memory at startup (`VIBEST_MACHINE_KIND` overrides detection when set to a valid kind), without persisting it to the database. Clients read the local machine's kind from `watch.subscribe` (`Snapshot.machineKind`), `daemon.ping`, and `vibest status`, and read each remote machine's kind (reported over `remote.hello`) from `watch.subscribe` (`Snapshot.machines` / `Machine`), `vibest machine ls`, and `vibest ls` (`machines`); a remote machine that has not yet connected omits `kind`.

## M16. One session id on both machines

`vibest run --machine <B>` writes A's session row (on machine B, with the commit and folders to start from), its links
and its first input in one step, then sends the session to B, which keeps a copy under the same id; `--issue` works as
it does here. A `vibest run --machine` while B is not connected is refused at once and records nothing. When B created
the session but the connection dropped before A heard back, or A's vibestd stopped while sending it, the run (or A's next
start) still answers with the session id, `vibest ls` shows it as `waiting for machine` until B confirms, and A sends
it again on the next connection: there is only ever one session with that id, and a message sent to it arrives once.
A retried run with the same request id answers the session as A records it now (its machine, harness and model) and
sends nothing. `send`, `interrupt`, `peek`, `result` and `stop` fail while B is not connected.

## M17. B refuses a session

When B refuses a session (a missing commit or repository, no project, an unknown agent, a runtime it lacks), A marks
the session's first input failed with B's reason, the session that ran `vibest run` gets one notice saying so, and
`vibest ls` shows the session as `refused`. A does not send it to B again; it can be archived, or handed off to
another machine.

## M18. B restarts with a session waiting

A session on B that waits to start (for a slot) when B's vibestd restarts starts after B is back, without A sending it
again, and its message arrives on A once.

## M19. Archiving while B is away

`vibest archive <id>` for a session on B works while B is not connected: A archives it at once and, when B connects,
B archives its copy. On each connection A also sends the ids of its sessions on B, and B retires any copy from A that
A no longer has on B: it ends its process and keeps the copy, unlisted, so the session can come back to B later. A
process B could not close is tried again at each connection until it is closed or gone, and what the copy had not
taken comes back to A.

## M20. A handoff across machines

`vibest handoff <id> --machine <C>` moves a session to another machine. C first checks that it could run it (project,
commit, agent, harness, runtime) without starting anything; a machine that cannot run it refuses, and the session stays
where it was. A session running on another machine B then stops taking input there, its process still running, and B
hands back to A the replies and failures of its executions and every message it had not taken, keeping those messages
until A confirms it has them (a lost answer hands them back again at the next connection). An execution A learns about
this way never replaces a result that ended later. A records the move and
sends the session to C with the handoff message first and every message still waiting on A after it, and the handoff
answers once C's process is ready; each of those messages is delivered once, on C. When C refuses to start it or does
not answer ready in time, the handoff fails with C's reason, the session goes back to its old carrier, which kept
running and gets back what it had not taken and nothing it already had, and C retires its copy; a later handoff still
delivers each message once. Only once C is ready is the old carrier ended: its terminal is closed, and when it cannot
be closed the process is kept and the answer says so (on another machine it is tried again at its next connection).
Another machine keeps a retired copy of the session that a later handoff back brings to life. C starts from the commit
pinned for this move (for a session that ran on A, the commit its worktree is at now). The handoff message includes
the first task, every execution's reply or failure on the old machine and what the session sent from there, and says
that changes not committed there did not come along. A handoff runs to its end, or back, even when the client that
asked for it goes away. A handoff back to A creates A's worktree at the recorded commit only once the harness and
plugins accepted it, and does not deliver the session's first task again.
