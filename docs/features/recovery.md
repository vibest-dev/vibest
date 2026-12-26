# Recovery

If a harness exits before reporting its reply, the execution can fail without reply text.

## S8. Self-healing and a bad model

A vibestd killed mid-execution and a pane closed mid-execution are recovered as below (S21, S23). A run with a model its harness
does not list is refused before any pane opens, naming the model, and no session is created.

## S21. Pane killed mid-execution

Killing a pane mid-execution fails the execution and ends the process. Nothing restarts it until the next input.
Vibest records when it ended and tells the creator once that it exited, how, and its last terminal lines when readable.
Each sending session is told only about its own undelivered messages ([S48](inbox.md#s48-an-undeliverable-send-goes-back-to-its-sender)).

## S22. Harness killed

Killing the harness has the same effect as S21: vibest records when it ended and tells the creator once that it exited,
how, and the last lines shown in the terminal (at most 10, each cut to 200 characters with a mark). When anything was
left out, the notice says so and names the file in the project's scratchpad that holds every line read (up to 500).
vibest then closes that pane (S68), so a day of exits leaves no terminals open behind it.

## S23. vibestd restarted or killed around an execution end

When vibestd restarts mid-execution, or is killed right after an execution ends, exactly one completed execution results, carrying
the execution's reply, and it sends nothing.

## S24. vibestd killed mid-delivery

When vibestd is killed while it delivers a message, the next vibestd tells the creator once that the session did not
start the execution it was sent. A message the harness never accepted waits, once, for the session's next take; one the
harness may have received is not delivered again. A later send is delivered.

## S25. herdr hands over to a new server

When herdr hands over to a new server, vibest catches up with it: a pane closed afterwards is seen as exited (the time
is recorded), and sends still work.

## S28. vibestd killed before a terminal opened

When vibestd is killed while a session's terminal is not open yet, the next vibestd records a failed start: the
process ends as failed to launch, its first execution as not started, and its creator gets one notice. The session is
not archived and keeps its worktree, so its next input starts it.

## S29. vibestd killed or stopped while a session starts

When vibestd is killed or stopped right after a session's terminal is placed, its task is already in the launch argv:
the agent works on it once, as one execution, and that execution ends. A stop, as a system shutdown sends, leaves the
harness running in its terminal as a kill does; the next vibestd finds it there. It sends nothing when it completed.
While vibestd is down, in-process integrations retry end reports for up to a minute (and start reports once after
300 ms, or up to a minute for Claude), while command hooks (`agy`, `grok`) retry for about a second; a report that lands
once vibestd is back finishes the execution as usual. If a start report is lost, reconciliation closes the execution as
`not_started` after 8 seconds (once ready, for a pulling harness) and sends the creator one notice; a later end report
that names that execution still settles it. If the start was recorded and the end report is lost after its retries give
up, reconciliation does not close the execution: it stays open with no notice until the process exits or another event
closes it. agy's first message is typed a few seconds after its start ([H11](harnesses.md#h11-agy-runs-on-herdr-core));
when vibestd stops before that, the execution ends as not started and the creator gets one notice.

## S30. Archive cut off

When an archive is cut off after it started, the next vibestd finishes it: it closes the session's tab, ends it as
archived and keeps its worktree.

## S51. Pane killed while idle

When a session's pane is killed while it is idle, its process ends and nothing restarts it until its next input, its
completed execution stays completed, and its creator gets exactly one notice saying that it exited, how (for example
after a failed execution), and its last terminal lines when readable.
