# herdr-core runtime

Agents can run in herdr-core terminals instead of herdr panes. Each capability below says what it is and when it counts
as working.

## S33. Agents in herdr-core

A Pi root session and its sessions run in herdr-core: results and sends go both ways, status shows, and herdr-app labels
each terminal with its project and task and shows which session started which. The web and desktop clients show who
started an agent on every runtime. In herdr-app's layout, whose tabs are herdr-core terminals, an agent with no such
terminal gets no tab, and the agents it started lead tabs of their own.

## S34. Starting in the user's own terminal

`vibest --runtime hc` typed in a terminal of the user's own herdr-core starts the root session in place, in that terminal;
when its harness exits, that terminal stays with its shell in front and what was in it, and is no longer the session's
(S68). In the vibest layout, opening that session from Projects moves its terminal there without closing its original
plain space. If it was the last pane, the space keeps a shell.

## S35. herdr-core without naming it

`vibest` in a herdr-core terminal, without `--runtime`, starts the root session there, and its sessions start there too;
`vibest run --runtime herdr` places a session in herdr instead.

## S59. A harness that exits at once

A session's harness in herdr-core starts after the user's shell configuration, with the vibest that started it still
first on PATH when that configuration puts another vibest first. When it exits before it started working, its creator
is told at once, with the last lines of its terminal, instead of after the ready timeout, and vibest closes that
terminal (S68).

## S81. A shell that is not the terminal's own is not an exit

On herdr-core, a harness is back at its shell only when the terminal's own root shell is in front again. A shell in front
that is not the terminal's root (a shell the harness's job runs on its way to the harness, or a job caught between fork
and exec) is not an exit: the harness starts, runs and finishes a shell command, and answers its next input on the same
process, with no exit recorded, no restart and no notice to its creator. When the harness really exits back to the root
shell, the exit is recorded and its creator told.

## S68. A terminal vibest opened belongs to its harness run

A session has at most one terminal, and it has it as long as the harness run in it lasts. Who opened the terminal decides
what is left of it, on every runtime and for every way the run ends (the harness exited or crashed, `vibest stop` or
`vibest archive` ended it, an update restarted it, a handoff or a move to another terminal replaced it):

- One vibest opened (`vibest run`, a started agent, `vibest` from a terminal outside a runtime, a session a message
  resumed) closes.
- One a person typed `vibest` in, `--resume` and `--continue` included, stays: its shell comes back in front, with what
  was in it. To end a harness that still runs there, vibest sends SIGTERM to the pid it reported and waits for it to
  exit, except in an update, which does not wait; when it does not exit, `vibest stop` fails and the session keeps
  running. `vibest`, `--resume` and `--continue` typed there again run in it.

On herdr-core, when the core could not be reached then, this happens once the core is back or vibestd starts. The session
stays, and the exit notice to its creator still carries the terminal's last lines. The terminal is no longer the session's:
the session reports no terminal, vibest takes its labels off a terminal that stays (herdr-core) or its title and agent
name (herdr; in Rex the title stays), and a message sent to it later starts it in a new terminal vibest opens, never in
the person's shell, resuming the harness's own conversation where the harness can. This holds for every session, the root session a person started included. A message
still waiting for a session when its harness exits does not start it: it fails, as for any session, and a session that
sent it is told it was not delivered. Messages an earlier vibest left waiting for a session that had exited fail once,
when vibestd starts, and start nothing. That later run starts with what vibest resolves itself (the provider and model the
session records, keys from the vault by reference) plus the runtime's own environment: `--env` and the environment of
the shell a person typed bare `vibest` in apply to the first run only (S1). A harness still running when its ready timeout expires, without having reported
ready, leaves no terminal behind.

## S88. herdr-core and vibestd restart together

When herdr-core and vibestd both restart, no harness vibest started runs on outside vibest: a terminal the core brings back runs no harness,
vibest records each harness's exit and closes the terminal it left (also one herdr-app kept, which the core brings back as a
shell), so no shell is left in a session's tab and a resumed session's tab holds only its terminal, unless a person typed
`vibest` in that terminal (it stays, S68), and the sessions stay (`vibest ls --stopped` lists them). A message sent to a session then starts it on its own conversation.

## S91. Live terminals in the desktop app

The desktop app's project page shows the selected session's own terminal while the session runs in herdr-core, on this
machine or on one this machine's core shows: herdr-app's terminal view, attached to the same terminal herdr-app shows.
Output appears as it is written, with colours, links, inline images and scrollback; typing, pasting, selecting, finding
text and dropping a file work as in herdr-app, and Option is Alt. Choosing a session's tab gives its terminal the
keyboard. The app attaches to a terminal when its tab first shows, and stays attached behind other tabs, so images, the
scroll position, the selection and the find field are there again; it lets go when the tab goes or the session ends, and
nothing in the terminal ends with that. When the connection to herdr-core drops, the last screen stays until the app has
attached again, which it does by itself, for a terminal behind another tab when that tab shows again.

A session in another runtime, one on a machine this machine's core does not show, and one whose herdr-core does not
answer, does not fit or does not reach the terminal yet, shows its last screen as text, with a line that says why. The app never starts herdr-core. It finds the core as vibest does, from
its own environment: a terminal on a core other than the default one names that core in its target.

A terminal has one size, whoever shows it. On a herdr-core that hands the size from viewer to viewer, opening the
terminal in the desktop app leaves it as it is until the terminal gets the keyboard there. herdr-core 0.1.23 does not:
the terminal takes the desktop app's size when it first shows there, and a click or a key in another viewer takes it
back. A terminal behind another tab or the full panel sends no new size.
