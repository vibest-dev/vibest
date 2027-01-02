# The phone app

What the app for iPhone and Android (`apps/vibest-mobile`) does, by page. Each part says what a person can do there and
when it counts as working. How it is built and tried is in its [README](../../apps/vibest-mobile/README.md).

## On a tablet

The list stays at the left and the opened page stands at its right when 640 points are left for the page, so from 941
points wide, and 600 high: tablets sideways, a large iPad also upright. The four lists, Agents, Attention, Projects and
Automation, are chosen under it; the projects there show their agents, and the environments stand above the agents. The row
of the open page is marked. Choosing another one replaces the page at the right; a page opened from a page lies over it,
with a way back. While nothing is open, the right side says how many agents need the person and how many work. A button
hides the list and brings it back.

A narrower tablet has one column, as a phone: the page lies over the list, with a way back. Lists use the whole width.
In both forms the words of a conversation, its field, a question and an automation are at most 720 points wide, in the
middle.

A tablet turns, a phone stays upright. Turning, a split screen and Slide Over change between the two forms; the open
list, the open page, its place and words that were not sent stay.

## Agents, the first page

It shows the agents of all its environments in this order: who needs the person, who works, what is finished and not
opened yet, then earlier ones. Finished and earlier agents begin with five rows, then _Show more_. An agent stands on
one row with its last words, its project and its environment; the agents it started are counted there and get a row of
their own only while they need the person or hold words the person has not sent. Such words stand in the row after
_Draft:_, here and in the project, unless the agent needs the person. An open request
without an agent stands under _Needs you_ too. A tap opens the conversation, which marks a finished agent as seen on
every client. VoiceOver and TalkBack read a row out with its title, its state, its project and its last words.

With more than one environment a line above the list names each with its state. One that is away has a section of its
own with what was last seen there; the only environment is named once, above what was last seen. While the app is open, a
banner says when an agent begins to need the person and leads to it; the app sends no push messages.

## Attention

All open requests of agents ([P11](project.md#p11-attention-queue)), the newest first, with their number on the tab. The page of a request
shows the form the agent sent, with its fields, choices and buttons; the same button sends the same words as on the
desktop. A button whose check fails says what is missing. When the form has no text field, or there is no form, a field
takes the person's own words. _Dismiss_ closes a request without an answer. A request that was answered elsewhere says
so. The conversation of the agent shows its open requests above the message field.

## New agent

A task, photos and files, the agent program, a role and the project. The photos and files go with the first task, and one
alone is a task too. Only environments that are connected and programs that are installed there are offered; a single
program is named without a list. The program and the project of the last start are chosen at the next one. The
conversation of the new agent opens.

## Projects, issues and automations

A project that is in several environments is one row. Its page shows the agents, the ones an agent started under it,
and the issues by state. An issue shows its agents and files; its state can be changed. An automation shows when it runs,
what it did last and what it sends (saying "an archived agent" instead of a raw session ID when that agent is archived);
it can be paused, resumed and run now while active or paused on a live target, or removed (after confirmation) once
paused, finished or targeting an archived agent.

## Environments and settings

How a phone comes in and how it stays connected is in [M25](environments.md#m25-letting-in-an-environment-or-a-phone-with-a-code).
The settings list each environment with its state: connected, connecting, signed out, other version or offline. The page of
an environment says why it is away in one sentence and when it was last seen, and removes it from the phone. The look is the
system's, light or dark; the size of the text is always the system's. _Show the demo_ puts three made-up environments in
place of the real ones until it is left. As long as it is shown, every list has the word _Demo_ at its top; a tap
leads to _Leave the demo_.

What was last seen stays readable without a connection. It is marked as old, and what needs the environment is switched off
until it answers. When the Vibest of an environment is too old for the chat, the page of its agents says _Chat needs
Vibest 0.0.9 or newer on studio._ and has no field. The phone asks again when that environment connects again, or on _Try again_.

## Conversation

The page of an agent is its conversation, in the same order and words as in the [desktop client](desktop.md). It opens at
its end. Older parts come while one scrolls up. New text never moves what is being read: a button says that there is
something new and leads down. Status and harness stand in the title, and the button beside it shows the folder, the
branch, the task, who started the agent and the agents it started.

While a turn runs, consecutive steps of any kind fold from the first step on into one line (_1 step_, _6 steps_, or _6
steps, 1 failed_) without a spinner; a tap opens the steps and stays open as more arrive. What the agent says between
steps, an open question, a waiting plan, a command the person ran themselves, messages, notices, errors and the pictures
row under a folded line stay outside, and reasoning has no line of its own while the turn runs. The line at the foot is
the only one that moves, showing _Thinking · 9s_, _Working · 14s · \<step\>_ cut to one line while a step runs, or
_Working · 14s_, with the turn's elapsed time. A finished turn is one line with its time and its number of steps, or what the person chose when it asked them something
(_3s · On the invoice_), then the answer. The line opens to the steps, each on one line: what it did,
how many lines it changed, how long it took once over and whether it failed. Of the steps only a list of to-dos, a plan and a
question open: to the whole list, the text and the person's answers. The pictures of folded steps stand in one row under
their line: as many as fit, and the number of the rest in the last place (_+12_), which opens the line. Once it is open,
each picture stands under its step. A picture of the agent's folder that an answer names stands in the answer; one of
the web is a link to it. A tap shows any of them large. A message from another agent is one line with its name, which
leads to it, and its time; a tap anywhere else on the line opens the text and files below. The line of an agent this one
started leads to it too. Text shows while it is written
([S97](sessions.md#s97-text-while-it-is-written)). Tables and code scroll sideways, a picture opens to be zoomed, any
other file opens in the phone's own viewer. The details of the agent lead to all changes of the agent's folder against the main
branch, committed or not, one file under the other, each to be folded. It is for reading only. While Git has work of the last turn that is not committed or pushed, _Commit,
push and open a pull request_ stands under that turn and sends the agent these words; what stands in the field stays
there.

A permission, a question or a plan stands over the message field. A permission is allowed once, always where the harness
offers that, or refused; the field is then the answer in the person's own words, and where only the choices are an
answer there is no field. Several questions come one after the other. The card folds to one line to read or write past
it. A question that only the agent's terminal can take is said as such, with the last lines of the terminal, which are
read only.

The field takes text, photos and files, and `/` lists the commands of the harness. A photo stands whole above the field
and opens to be zoomed before it is sent, also in New agent. Text that was not sent is there again
after the app was closed. One button sends, and stops the agent while the field is empty; what waited then comes back
into the field. What the person wrote for an agent that works waits above the field, the last three messages: each can
be taken back to change it, or sent now into the running turn. All others that wait are a pill in the row above them
(_18 messages waiting_), which opens a floating list of at most five rows above the pill without moving the conversation
or the field; Escape, Back or a tap elsewhere closes it. One that could not be sent is in the field again. Below the text
stand the model with its effort, which open a sheet to change them when another choice exists, and a ring that shows how
full the context is once above 0 %, opening the sheet with the same lines as the desktop's ring.

While agents started by a main agent work or need somebody, one of its to-dos is open, or messages from others wait, one
row of pills stands over the field in that order: agents (_3 agents · 2 working · 1 needs you_), the to-do (_Run the tests
· 2 of 5_, with a long name cut beside its position), and waiting messages (_18 messages waiting_). Agents and the to-do
open the details with both lists; a question of the agent itself takes their place. When the row is wider than the
screen it scrolls sideways without an indicator.

The field stays above the keyboard. Everything has a label for VoiceOver and TalkBack, follows the text size of the phone
and has a light and a dark look. The demo shows each of these states without an environment.
