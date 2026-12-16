# herdr-core runtime

Agents can run in herdr-core terminals instead of herdr panes. Each capability below says what it is and when it counts
as working.

## S33. Agents in herdr-core

A Pi root session and its sessions run in herdr-core: results and sends go both ways, status shows, and herdr-app labels
each terminal with its project and task and shows which session started which.

## S34. Starting in the user's own terminal

`vibest --runtime hc` typed in a terminal of the user's own herdr-core starts the root session in place, in that terminal;
when its harness exits, vibest closes that terminal (S68).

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

## S68. A terminal belongs to its harness run

A session has at most one terminal, and it lasts as long as the harness run in it. Every terminal a session runs in is
managed by vibest, the one it opened (`vibest run`, a started agent, a resume) and the one a person typed bare `vibest`
in alike: vibest closes it when its harness exits, on every runtime and for every way the run ends (the harness exited
or crashed, an update restarted it, a handoff or a move to another terminal replaced it); the session stays, and the
exit notice to its creator still carries the terminal's last lines. vibest keeps nothing of the terminal: the session
reports no terminal, and a message sent to it later starts it in a new terminal, resuming the harness's own
conversation where the harness can. This holds for every session, the root session a person started included. A message
still waiting for a session when its harness exits does not start it: it fails, as for any session, and a session that
sent it is told it was not delivered. Messages an earlier vibest left waiting for a session that had exited fail once,
when vibestd starts, and start nothing. That later run starts with what vibest resolves itself (the provider and model the
session records, keys from the vault by reference) plus the runtime's own environment: `--env` and the environment of
the shell a person typed bare `vibest` in apply to the first run only (S1). A harness still running when its ready timeout expires, without having reported
ready, leaves no terminal behind. `vibest archive` closes the terminal of a session that is still running.

## S87. A Pi that cannot start its first prompt

A Pi session whose Pi has no model or API key for its first prompt does not stay running: once the ready timeout passes, its
first execution ends as not started and its creator is told, with the last lines of its terminal and the file that holds
the lines read (Pi's own error). A prompt a person types
into such a Pi records no execution.

## S88. herdr-core and vibestd restart together

When herdr-core and vibestd both restart, no harness vibest started runs on outside vibest: the core brings each
terminal back without its harness, vibest records each harness's exit and closes its terminal (S68), and the sessions
stay (`vibest ls --stopped` lists them). A message sent to a session then starts it on its own conversation.
