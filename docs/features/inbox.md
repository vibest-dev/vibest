# Delivery

A task starts a session. Agents use `vibest send` to message one another and `vibest result` to read an execution’s reply.

## S2. Send while busy

`vibest send` queues a message when the session is busy. Once idle, the session takes queued messages in batches
(S70), one prompt and one execution per batch. A command that agy left running in its background does not make the
session busy: agy's terminal goes on saying so, but its turn has ended. A main agent the person talks with takes
messages of others later (S100).

## S3. An execution end sends nothing

Completing an execution records its reply, not a send. By default the root session’s model gets no request. An
optional [reminder plugin](plugins.md#g18-a-reminder-when-a-subagents-execution-sends-nothing) can send its own message.

## S4. Send after an interrupt

`vibest interrupt` stops a session's running execution, which sends and notifies nothing, and the next `vibest send` is
delivered and its execution's reply can be read. On Claude Code the plugin submits it as usual; only after an Esc does it
arrive through the wake line (S86).

## S74. Steer a working session

`vibest send --steer` reaches Claude Code, Pi and OpenCode between tool calls (S85). Waiting steers arrive together,
in order, under `Steer: arrived while you worked.` If there is no further tool call, steers go first when the turn
ends. A plain send still waits (S2).

For a typed harness (agy, grok), Vibest interrupts the execution first and puts the steer ahead of earlier messages.
This requires permission to interrupt as well as to send. A pull harness needs only permission to send. A routed steer
must reach the owner live; a queued return cannot steer ([M2](environments.md#m2-messages-survive-a-lost-connection)).
On an idle session it is a plain send, a session waiting for a free slot keeps its place, and on a session with no live
process it is plain pending input, which starts or resumes the session.

## S85. A steer reaches a working session between tool calls

A steer sent to a Claude Code, Pi or OpenCode session while it runs a tool call is in the model's next request of the
same execution, and its row is delivered into that execution; nothing is interrupted. A plain send made at the same time
is delivered after the execution ends, in the next execution.

## S86. A send after an Esc

After the person presses Esc, Claude Code refuses a plugin's prompt until the next real input. A send made then
is not lost: vibestd returns it to the queue and types only the line `vibest: you have new messages [<id>]`, with a
random id it keeps for that session, and the turn that line starts takes the next batch (S70) by that id as context,
steers first. Any other prompt takes nothing.

While the prompt box holds a draft, nothing is typed and the message stays queued: a half-written prompt is never sent
for the person. The message arrives through the wake line once the box is empty. When the person sends the draft
instead, it goes alone, and the message is delivered as usual: a steer in that turn, any other message after it. The
last sent prompt, which Claude can put back into the box after an Esc, is not a draft and holds nothing.

## S80. A typed message does not clear the box first

A harness that takes messages typed into its input box (agy, grok) gets nothing cleared before a message. That is
not a promise that an unsent draft stays unsent. On herdr-core the message waits behind the draft only for the core's
own hold after the person's last key; a draft left longer is submitted together with the message. On herdr and Rex,
which have no hold, the message is typed after the draft and submitted with it at once. The harness's clear keys follow the tracked open execution after an observed stop: `Typed.prompt` for a typed handoff, or `openFirst` for the launch's first message in argv. `session.interrupt`, a steered `session.send`, `session.stop`, and `session.archive` call that interrupt. The stop is observed when that execution completed, failed, or was interrupted through its end hook, or as its screen shows it (agy), within the stop wait; the terminal status never confirms a stop. The keys remove the prompt the harness drew back, and can erase a draft the person typed while that execution was running. An unobserved stop sends no keys. Check `S80` types the draft through an
attached herdr-core client into a typed harness definition running a real Pi, and reads the screen and what the model
received: the draft is still on screen, or it went out with the message.

## S53. A Claude session takes its messages when idle

Claude takes a batch when idle (S70). Taking it does not start an execution. If the person types a prompt before
Claude starts the batch, that prompt gets its own execution and reply. The batch gets the next execution and reply.
If the claim expires before Claude accepts it, the attempt ends `not_started`. The messages return to `pending` and
are delivered once in the next execution that accepts the batch. A steer can reach a working session between tool
calls (S85).

## S82. A runtime's idle report does not end an execution

A runtime can report a session idle before its harness's execution-end hook arrives. The report changes only the
session's status: a send the session takes after an earlier execution and a quiet period completes with its own reply
when its end hook comes seconds after the idle report, with no lost execution and no notice to its creator on the way.

## S54. A first task is delivered once

A session's original message is the one recorded with the session when it is created. It belongs to one execution, and
no other message is delivered into that execution, except a steer: Claude Code, Pi and OpenCode take one into it at
their next tool call (S74). It is marked delivered only when a handoff report names its id. Launch arguments alone never
do. Any other message that arrives while that execution is still open stays out of it.

## Unconfirmed hand-over

A handoff report must name the row for it to count as delivered. A take, launch arguments, a start report, terminal
activity or another input on the same execution is not enough. An expired, unaccepted pull claim returns to `pending`;
a late acceptance before the next take still delivers it once. If the harness may already have received the input,
the row stays `delivering`: Vibest neither repeats it nor reports failure. A failed resume or an exit before the
harness took its launch messages fails those messages (S48). A reported handoff failure also counts as a failure.
Withdrawal before launch drops the original message.

A repeated inbound transfer id never queues a second message, even when an outbound row has that id.
`vibest result` and the task line use the message recorded with the session, not `sent` or the earliest inbox row.

## S11. Claude root session inbox

A Claude root session takes its messages from vibestd when it is idle, one batch at a time; the batch opens an execution when Claude starts it
and is recorded as that execution's input; a message from a session still arrives as the line `Message from @General · <title> (<id>)` with its full text as context, also after the
conversation is cleared, and after the root session is stopped and resumed on the same conversation in a new pane.

## S12. Pi root session inbox and its screen

An idle Pi root takes a message as a new execution, also after a server restart. Messages already waiting together
follow the same batching rules as other harnesses (S39, S70).
A steer is handed to Pi while it works and read before its next model request; a prompt the person types carries what is
waiting as a vibest message after it.

## S13. Status changes reach vibestd at once

A change in an agent's terminal status reaches vibestd without waiting for a timer.

## S15. Claude root session across sessions and restarts

A Claude root matches messages to the two sessions that sent them. A plain send during an execution arrives once it
ends, without interrupting it. Delivery continues after `vibest server restart`.

## S18. A long first execution keeps its terminal

A session whose first execution is still running already has its terminal: no false exit is recorded, `vibest read`
reads it, and its reply can be read.

## S19. Pi under herdr's own Pi hook

A Pi session with herdr's own Pi hook installed gets its first prompt within seconds; `vibest server restart` and
`vibest interrupt` work while its execution runs.

## S32. A send repeated with one request id

A send repeated with the same request id gets the same answer and makes one message, delivered once, with one more execution and no message sent.

## S39. Sends from one session merge

Two consecutive sends from the same session waiting together reach the root session as one message (S70).

## S70. Waiting messages per turn

Each turn takes up to three waiting messages from sessions, plugins and Vibest, oldest first. Change
`maxMessagesPerTurn` in [vibest.json](config.md#cfg1-keys) to set another limit from the next turn on.
If more wait, the prompt ends with a line such as `3 more messages wait.` The next turn starts
by itself. Twelve short messages reach a busy session once each, in order and in full, in four turns of three.

After a handoff (always alone) and steers, waiting messages from the user go together before any other queued messages.
User messages never mix with other senders. Neither user messages nor steers count toward the limit or the waiting count.

A batch of two or more messages goes into one file in the project scratchpad only if the joined text exceeds 16 KiB.
The session gets one notice naming the file and previewing up to 20 entries. The file holds every message in full.
A single message arrives as is. If the file cannot be written, Vibest delivers the batch inline.

## S100. Messages of agents wait while the person talks with a main agent

While the person talks with a main agent, messages from other sessions, plugins and Vibest wait. Each is handed over once
the person has been quiet there for five minutes, counted from the end of the answer to their last message, or once it
has waited five minutes itself, whichever comes first. They arrive oldest first, as many per turn as S70 says, and
younger ones fill up a turn that starts for an older one. If the person writes in between, that message goes first.

Example: the person goes on writing, and five messages arrive, one a minute from 10:00 to 10:04. The first three come in
one turn at 10:05. The other two stay until 10:08, when the fourth has waited five minutes.

Never held:

- everything from the person: typed, sent, an answer in Attention, an automation the person made;
- a steer (S74) and a handoff;
- an answer: a message from a session that the main agent wrote to, or started, in the turn of the person's last message,
  on this computer or another one.

An answer in Attention, an automation the person made, and the text Vibest itself opens Antigravity with start no quiet.
Subagents get their messages at once, and so does a main agent the person has not written to for five minutes or that
has to be started. What waits is counted as before, in the line of S70 and in the desktop client; "Send now" there is
only for the person's own messages. There is no setting, and the sender is not told.

## S45. A session sends to a root session

`vibest send` from a session to a root session of its project queues one message from that session; the root session gets
it as an `<vibest-agent-message>` naming the session by id, once, whichever way its harness takes messages (a Claude root session polls for it, a Pi root session is pushed it).

## S46. A session cannot send to an unlinked sibling

`vibest send` from a session to another session of the same project is refused when there is no directed messaging link
from the sender to that session (S67). Nothing is queued.

## S47. A send stays inside its project

`vibest send` from a session to a session of another project is refused, and to a session that is not linked from the
sender (or an archived session) is refused too; neither queues anything.

## S48. An undeliverable send goes back to its sender

When the session a send was meant for ends before the message reaches it, the message is not delivered and a sending
session, on this machine or another, is told so once, in a notice that holds the message. The same holds when the send resumes an exited session and that start
fails: the harness is not ready in 60 s, and the new process ends as failed to launch, or it exits before it takes the
message, and the process ends as exited. The message ends as failed. A sender that also started the session gets one
notice, with the failure and its message; another session's message is never in that notice. A notice for a session on
another machine waits in the outbox until that machine connects, also after the session it is about is archived. When the
sender's machine has never connected to the machine where the message failed, the failed session's creator gets the
notice instead; a root session has no creator, so then nobody is told. Checked between machines by
`packages/cli/test/integration/server/machines-send.test.ts`.

## S50. An execution that ends in an error tells its creator

When a session's execution ends in an error, the execution is `failed` with its failure, and the session's creator gets exactly one
notice that carries the failure, typed into the root session once.

## S56. A first task arrives whole in the launch argv

A subagent's first task is in its harness's launch arguments, multi-line and with shell characters as written: its
execution is booked before its process is placed, the model is asked it once, and it completes. A runtime plugin sees that
text as `launch.prompt` and the system prompt inside `launch.argv` (or the harness's env), not as paths inside a shell wrapper.
agy is the exception: its first message is typed ([H11](harnesses.md#h11-agy-runs-on-herdr-core)).

## S55. A message says who it is from

A session's system prompt names the session that started it and says a session's message is never the user's consent.
A message from the user reaches a session as plain text; a message from another session arrives in an `<vibest-agent-message>`
that names the sender by id (and, for a task with attached files, one `<attachment>` per file, outside `<message>`), and vibest's own notices in a `<vibest-message>`.
For example, [a new link](sessions.md#s67-session-links) tells a running session whom it can now message.
The envelope and the list of messages written to a file name the sender's environment only when it is another one than the
receiver's; the header line a harness shows never does.
