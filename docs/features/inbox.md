# Delivery

Messages between a root session and its sessions: tasks and sends. An execution end sends nothing; an agent sends when it
decides to, and the reply of an execution is read with `vibest result`. Each capability below says what it is and when it
counts as working.

## S2. Send while busy

`vibest send` to a session that is mid-execution queues the message; once the session is idle, every queued message is
delivered, together as one prompt in one execution.

## S3. An execution end sends nothing

When a session's execution ends without the session sending anything, nothing is sent to anyone: the execution completes with its
reply, no message has the session as sender, and the root session's model gets no request.

## S4. Send after an interrupt

`vibest interrupt` stops a session's running execution, which sends and notifies nothing, and the next `vibest send` is
delivered and its execution's reply can be read. On Claude Code the plugin submits it as usual; only after an Esc does it
arrive through the wake line (S86).

## S74. Steer a working session

`vibest send --steer` is delivered at the session's next step without stopping it; a harness that cannot take it
mid-turn is interrupted first. Claude Code, Pi and OpenCode take it between tool calls under the line `Steer: arrived
while you worked.`, the model's next request carries it, and its row is delivered into that execution. Several steers
waiting together go in one batch, in the order they were sent. A plain send made meanwhile still waits for the execution to end (S2),
and a session that makes no further tool call gets the steer when the execution ends, first. A typed harness (agy,
grok) has its running execution ended interrupted, as with `vibest interrupt`, and the steer is the next input, before
any message queued earlier, batched as in S2 and S70; that needs the right to interrupt the session as well as to send
to it. To a pull harness a steer needs only the right to send. A routed steer must reach the owner live. A queued return to the sender’s origin cannot steer ([M2](environments.md#m2-messages-survive-a-lost-connection)).
On an idle session it is a plain send, a session waiting for a free slot keeps its place, and on a session with no live
process it is plain pending input, which starts or resumes the session.

## S85. A steer reaches a working session between tool calls

A steer sent to a Claude Code, Pi or OpenCode session while it runs a tool call is in the model's next request of the
same execution, and its row is delivered into that execution; nothing is interrupted. A plain send made at the same time
is delivered after the execution ends, in the next execution.

## S86. A send after an Esc

After the person presses Esc, Claude Code refuses a plugin's prompt until the next real input. A send made then
is not lost: vibestd returns it to the queue and types only the line `vibest: you have new messages [<id>]`, with a
random id it keeps for that session, and the turn that line starts takes every waiting message by that id as context,
steers first. Any other prompt takes nothing.

While the prompt box holds a draft, nothing is typed and the message stays queued: a half-written prompt is never sent
for the person. The message arrives through the wake line once the box is empty. When the person sends the draft
instead, it goes alone, and the message is delivered as usual: a steer in that turn, any other message after it. The
last sent prompt, which Claude can put back into the box after an Esc, is not a draft and holds nothing.

## S80. A typed message does not clear the box first

A harness that takes messages typed into its input box (agy, grok) gets nothing cleared before a message. That is
not a promise that an unsent draft stays unsent. On herdr-core the message waits behind the draft only for the core's
own hold after the person's last key; a draft left longer is submitted together with the message. On herdr and Rex,
which have no hold, the message is typed after the draft and submitted with it at once. The harness's clear keys follow the tracked open execution after an observed stop: `Typed.prompt` for a typed handoff, or `openFirst` for the launch's first message in argv. `session.interrupt`, a steered `session.send`, `session.stop`, and `session.archive` call that interrupt. The stop is observed when that execution completed, failed, or was interrupted through its end hook within the stop wait; the terminal status is not read. The keys remove the prompt the harness drew back, and can erase a draft the person typed while that execution was running. An unobserved stop sends no keys. Check `S80` types the draft through an
attached herdr-core client into a typed harness definition running a real Pi, and reads the screen and what the model
received: the draft is still on screen, or it went out with the message.

## S53. A Claude session takes its messages when idle

A Claude session takes a send when it is idle: the send is one inbox row delivered into one execution of its own, a send
made while an execution runs waits until it ends and then opens the next execution, and every execution has its own reply.
Taking a send opens no execution; the send opens one when Claude starts it. A prompt the person types after a send was
taken and before Claude starts it is an execution of its own, the send opens the next one, and each keeps its own
reply. A send taken and never started ends in a `not_started` execution and is not delivered again. A prompt the person
types takes nothing: a waiting send starts its own execution when Claude is idle, and a steer reaches a working
session between tool calls (S85).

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

A row is delivered only when a handoff report names its id. A take, a claim, launch arguments, a start report, a working
terminal, or another input on the same execution do not. What those leave behind stays `delivering`: not delivered again,
and not a failure. Launch arguments of a resume that failed, or whose harness exited before it took them, are the
exception: those messages failed (S48). Withdrawal before launch drops that original message. A handoff that failed for a recorded reason is a
failure, and the two are different. An inbound transfer id is one receipt: a repeat of that inbound id does not enqueue another, also when an
outbound row carries the same id. `vibest result` and the task line follow the message recorded with the session, not `sent` and not the
earliest inbox row.

## S11. Claude root session inbox

A Claude root session takes its messages from vibestd when it is idle, one batch at a time; the batch opens an execution when Claude starts it
and is recorded as that execution's input; a message from a session still arrives as `Message from @General · <title> (<id> on <uuid>)` plus its first line, with its context after the
conversation is cleared, and after the root session is stopped and resumed in the same pane.

## S12. Pi root session inbox and its screen

A Pi root session takes each message from a session when it is idle, in an execution of its own, also after a server restart.
A steer is handed to Pi while it works and read before its next model request; a prompt the person types carries what is
waiting as a vibest message after it.

## S13. Status changes reach vibestd at once

A change in an agent's terminal status reaches vibestd without waiting for a timer.

## S15. Claude root session across sessions and restarts

A Claude root session with two sessions gets each one's messages matched to it; a message that arrives mid-execution still
arrives once the execution it interrupted ends; delivery continues after `vibest server restart`.

## S18. A long first execution keeps its terminal

A session whose first execution is still running already has its terminal: no false exit is recorded, `vibest read`
reads it, and its reply can be read.

## S19. Pi under herdr's own Pi hook

A Pi session with herdr's own Pi hook installed gets its first prompt within seconds; `vibest server restart` and
`vibest interrupt` work while its execution runs.

## S32. A send repeated with one request id

A send repeated with the same request id gets the same answer and makes one message, delivered once, with one more execution and no message sent.

## S39. Sends from one session merge

Two sends from the same session that are waiting together reach the root session as one message.

## S70. A backlog reaches a session once, in one file

Messages from sessions, plugins and vibest that wait together are delivered in one execution, whoever sent them; a
message the user sent is never in the same execution as them, and the user's own messages that wait together go in one
execution of their own. Whoever sent them, three or more messages in one execution (or two over 16 KiB) are written to
one file in the Project scratchpad, and the session gets one short vibest message naming that file with one line per
message; every message is in the file in full, and all of them are delivered in that one execution. A single message is
delivered as it is. When the file cannot be written, the messages are delivered inline instead.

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

## S55. A message says who it is from

A session's system prompt names the session that started it and says a session's message is never the user's consent.
A message from the user reaches a session as plain text; a message from another session arrives in an `<vibest-agent-message>`
that names the sender by id (and, for a task with attached files, one `<attachment>` per file, outside `<message>`), and vibest's own notices in a `<vibest-message>`.
