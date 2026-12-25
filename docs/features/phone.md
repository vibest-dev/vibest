# The phone app

What the app for iPhone and Android (`apps/vibest-mobile`) does, by page. Each part says what a person can do there and
when it counts as working. How it is built and tried is in its [README](../../apps/vibest-mobile/README.md).

## Conversation

The page of an agent is its conversation, in the same order and words as in the [desktop client](desktop.md). It opens at
its end. Older parts come while one scrolls up. New text never moves what is being read: a button says that there is
something new and leads down. Status and harness stand in the title, and the button beside it shows the folder, the
branch, the task, who started the agent and its helpers.

A finished turn is one line with its time and its number of steps, then the answer and what changed. The line opens to
the steps, and a step to its output or its changed lines; a long one opens in a sheet. A message from another agent
carries its name and leads to it, and so does the line of a helper the agent started. Text shows while it is written
([S97](sessions.md#s97-text-while-it-is-written)). Tables and code scroll sideways, a picture opens to be zoomed.

A permission, a question or a plan stands over the message field. The buttons are the harness's own choices, and the
field is then the answer in the person's own words; where only the choices are an answer there is no field. Several
questions come one after the other. The card folds to one line to read or write past it. A question that only the
agent's terminal can take is said as such, with the last lines of the terminal, which are read only.

The field takes text, photos and files, and `/` lists the commands of the harness. One button sends, and stops the agent
while the field is empty. A message for an agent that works waits above the field: it can be taken back to change it, or
sent now into the running turn. Below the text stand the model with its effort, which open a sheet to change them, and a
ring that shows how full the context is, with the number from 70 %.

The field stays above the keyboard. Everything has a label for VoiceOver and TalkBack, follows the text size of the phone
and has a light and a dark look. The demo shows each of these states without a computer.
