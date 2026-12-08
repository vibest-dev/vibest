# herdr-core runtime

Agents can run in herdr-core terminals instead of herdr panes. Each capability below says what it is and when it counts
as working.

## S33. Agents in herdr-core

A Pi entry session and its sessions run in herdr-core: results and sends go both ways, status shows, and herdr-app labels
each terminal with its project and task and shows which session started which.

## S34. Starting in the user's own terminal

`vibest --runtime hc` typed in a terminal of the user's own herdr-core starts the entry session in place, in that terminal.

## S35. herdr-core without naming it

`vibest` in a herdr-core terminal, without `--runtime`, starts the entry session there, and its sessions start there too;
`vibest run --runtime herdr` places a session in herdr instead.

## S59. A harness that exits at once

A session's harness in herdr-core starts after the user's shell configuration, with the vibest that started it still
first on PATH when that configuration puts another vibest first, and the terminal returns to the user's shell when it
exits. When it exits before it started working, its creator is told at once, with the last lines of its terminal,
instead of after the ready timeout.

## S36. Unwatched execution ends

A session execution that ended while nobody watched shows as done, for the session and its project; once it is seen, it is
idle.

## S68. A session keeps one terminal

A session has at most one terminal. A harness still running when its ready timeout expires, without having reported ready, leaves no terminal behind; a session
sent a message after its harness exited starts again in the terminal the exit left at its shell, under the same name,
and opens a new one only when that terminal is gone;
`vibest archive` closes the session's terminal even when its harness had already exited, so the worktree is not kept for
the shell left in it. After its harness exits, a session still reports the terminal it left at the shell (in Watch and
the session listing), until that terminal ends, the session is archived or another session takes it; Watch then reports
the session with no terminal.
