# The desktop client

What the native macOS client (`packages/desktop`) does, by part of the window. Each part says what a person can do there
and when it counts as working. The live terminal is [S91](herdr-core.md#s91-live-terminals-in-the-desktop-app). The app
works with vibest 0.0.6 or later; how it is built and tried is in its [README](../../packages/desktop/README.md).

## Window

One window: the sidebar with the sessions of each project, the panels that show them, and the project's right side. The
sidebar and the right side hide, the right side can fill the window, and a drag changes their widths. In a narrow window
first the sidebar gives way, then the conversation and the right side, and every button stays inside. Closing the window
hides it and quitting ends the app; both leave every terminal and agent running. The next start shows the same page,
sessions, panels and widths.

The app has two shortcuts of its own: Cmd+B shows or hides the sidebar, and Cmd+Shift+B shows or hides the panel.
Both are in View and work while typing in a field or terminal. Shortcuts are fixed. The standard Mac keys work too:
copy, paste and select all, hide, minimize and quit, and `cmd-,` for settings. In a terminal `alt` and `cmd` with the arrows and
backspace move and delete by word and line, and `ctrl-v` pastes a picture; every other key goes to its program. Enter,
Escape, Tab and the arrows work inside an open list, menu, form or field.

What is there to read can be selected with the pointer, over several paragraphs too, and copied: messages, questions,
issues, pull requests, diffs, files, documents, runs and errors. Names on buttons, tabs, rows and headings cannot. A block
of code in a text has a copy button in its corner while the pointer is on it.

Everything else is done by pointer, and what has no button is in the menu bar: another session, project or agent, what needs
you next, finding in a terminal or a file, and the zoom, which makes everything larger or smaller, the text of the
terminals too. An item that does nothing where you are is grey. A question that would lose something asks first.

Two lists open over the window from the menu bar, and Escape closes them. Command palette, in the menu View, finds a
command by its name and runs it, and leaves out those that do nothing where you are. Go to…, in the menu Window, goes to a
project, a session or an open terminal by its name, those that need you first. Below the running agents, Earlier lists
agents that ended across all projects, most recently active first. Search by agent or project name. Each row shows the
agent, its project, the computer it ran on and when it was last active. Archived agents stay out of both lists.
The client asks each computer for Earlier without downloading its archived agents.

The sessions of a computer are there as soon as it has listed them. “Needs you” for a question in a terminal and the
branch of each come a moment later, when git has answered for every worktree.

A bundled `Vibest.app` carries the matching Vibest CLI release (`vibest-darwin-arm64.tar.gz`, `SHA256SUMS` and
`install.sh`). On first start with no Vibest on this Mac, the app shows “Setting up Vibest…”, installs into `~/.local`
with `install.sh --from` (no click, no network, no changes to `~/.zshrc` or other shell files), starts `vibestd`, and
opens the home page; agents and terminals opened inside the app find `vibest` on their `PATH`. When Vibest is already
installed and as new as the app or newer, it is left untouched (and if `vibestd` is stopped, the window offers to start
it). When Vibest on this Mac is older than the app, one dialog over the window says “Vibest on this Mac is older than
the app.”, and its button “Update” brings Vibest to the version of the app the way it was installed: an `install.sh`
installation gets the release in the bundle, an npm, pnpm or bun installation, and any installation when the app carries
no bundle, is updated with `vibest upgrade`. No second copy is installed, and an older version never replaces a newer
one. Running agents go on, `vibestd` is stopped and started, the button reads “Updating…”, and the dialog goes away once
the app is connected to the new `vibestd`. While the two versions still understand each other, “Later” puts the dialog
away until the app starts the next time; when `vibestd` refuses the app, the dialog stays until the update is done. When
an update fails, the dialog says why in one sentence, offers “Update” again and shows `vibest upgrade` to copy. When the
app is older than `vibestd`, a banner over the page shows “This app is too old” and tells you to update the app. When no
coding agent is installed on this Mac, the home page and start page show “No coding agent found on this Mac” with
clickable links to install Claude Code, Codex, Pi, Grok Build, Antigravity, OpenCode, GitHub Copilot, Qwen Code, Kimi
Code, Mistral Vibe, Kilo or oh-my-pi, and refresh automatically once one is installed. When the connection drops, what was read stays, and the window catches up by itself: it asks again at once,
then every three seconds.

## Sidebar

Every project once, merged across the machines it is on, with its status. A connection never adds a row: one line
beside the Settings button says that an environment is connecting, needs a login or runs another vibest version, or
that the client is reconnecting, and a press on it opens Settings at Environments, where the command to run is. The list of its sessions and terminals is in sight until a press on the project
folds it; another press unfolds it, and the window goes on showing what it showed. A project with only one entry in its
list — a session, a terminal, or a joined row — is a single line and opens it as it was left; when a second comes, or
its panels are separated, the project opens as a group with all of them in sight. Resting the pointer on that line shows
the card of its session or joined panels above the project's buttons; an unfolded project shows a card with its machines,
folders and agents, a folded one its list. The card stays while the pointer only crosses other rows, and gives way to
that of the row where it rests. Pressing a project or a pull request’s Changes dismisses its card until the pointer
leaves and comes back.

While the sidebar is hidden, rest the pointer at the left edge of the window and it floats in over the page, which keeps
its size. A pointer that is there when Cmd+B hides the sidebar has to leave the edge once first. It goes a moment after
the pointer has left it, but stays while one of its menus or a name's field is open and while its edge is dragged. Cmd+B
or the button beside the traffic lights puts it beside the page again, as wide as it was made. Clicks and scrolling on
it do not reach the terminal below. A row dragged out of it has it slide away, so that the panels can be reached, and
back at the edge it comes again. With “Reduce motion” it is simply there.

Pin in the menu of a row takes it out of its project and puts it last under Pinned, above Projects; Unpin puts it back
where it was. Pinned rows change places by a drag among themselves or by Move row up and Move row down, and go onto a
panel as any other row does. A row of several panels is pinned as a whole, by the row that the others were put beside:
after Separate that one stays pinned, and each of the others is again where it was, pinned or not. A project with only one
entry moves up whole, and one whose rows are all pinned stays as a line. The card of a pinned row names its project.
Pinned takes at most 45 % of the sidebar's height and then scrolls by itself; without a pinned row it has no heading. A
pin stays after a restart, when its session ends or is handed off, and when a terminal becomes a session. It goes when
the row is unpinned, put away, archived or closed. Next session goes through the pinned rows first. The preview of a row
has the same pin; that of an agent started by another has the one of Agents, which is another.

The button beside the heading asks for a folder and makes it a project on this computer, which then opens. The menu of a
project offers Start with a task…, Color, Open in Finder and Archive project; for a project shown as one line it combines
the project with its only row: Open to the right and Open below (when it is not the active row), or Separate for a joined
row, then Rename session… or Rename terminal…, Pin, Color and Open in Finder, and at the bottom Archive session or Close
terminal and Archive project. With live sessions archiving a project asks first, and archives them too after a yes.

## Sessions and panels

The sessions a person started, the oldest first, and the terminals of a project stand under it in the sidebar, each in a
row. A row shows the agent's status, its name and the machine it is on, and says why it cannot be shown. Its menu offers
Open to the right and Open below (for rows other than the active one), Rename… and Pin, and Archive (for a session) or
Close terminal (for a terminal). A joined row offers Separate, then Rename… and Pin; a pane inside a joined row offers
Take out and Archive or Close terminal. A row is moved by a drag, renamed, put away from the command palette and brought
back from the list of Agent in the card of its project. Closing a terminal asks first while a program runs in it. For
the active session, the command palette also offers Hand off…, Stop session and Copy session ID; a session can also be
stopped from its preview sheet (“Look into it”), which names the agents that stop with it, and the row of one that ended
stays until it is closed. One that had ended before it came to the sidebar is put away until it is opened or an
agent below it runs, on whichever computer. An agent that another one started has a row only while it runs and the chain
above it has neither one that runs nor the one the person started; the chain ends at an archived one. Archiving a session
from the menu of its row or its card in Agents asks first, saying that it ends for good while its messages and its branch
are kept and unsaved files are saved in Git for 90 days before removal; agents it started keep running, waiting
messages ask once more before dropping them, a kept worktree is noted with its path, and the archived session leaves the
lists.

The card of a project ends with three buttons. Agent lists the harnesses that are installed on the machine where the
project starts them, and below them each other machine of the project, with a terminal and its own harnesses. Terminal
opens a terminal at once, where Agent starts its harnesses. What is chosen shows alone. Task, and "Start with a task…" in
the menu File, open the start page instead: it takes a task, with files and pictures as in a conversation, and starts
a session with the harness, the role, the model, on the machine and in the project chosen there. A role that names a
harness and a model brings them along. The page stays in the panel it was opened in, also while another one is in use.
Its session opens alone, and takes neither the window nor the keyboard when you are elsewhere by then. A draft stays
with its project, and a refusal says why. "Start an agent" on an issue, a pull request or a branch opens it with the
task written, and the session takes that name; a session started from an issue is linked to it.

Each panel shows one session or terminal, or the start page. Above it stand its name, the button between chat and
terminal and, with more than one panel, those that maximize and close it. Choosing a row shows it alone, or everything it
stands together with as it was left. Closing a panel ends nothing: what it showed stays in the sidebar. Drag a divider to
resize. “Open to the right” and “Open below” in the menu of another row put it beside the panel in use. Right-clicking in
a terminal pane offers Copy, Paste, Select All and Find…, then Split right and Split down (and Use this menu again while
right-clicks are sent to the program, reachable with Shift and a right-click). Command and a click on a link or a path
in a terminal, on this computer or another, opens it; a relative path is looked for in the terminal's folder, then in
the session's Vibest project folder (`artifacts/`, `memory/`, `notes.md`).

With several panels in view, all but the last one used look fainter, including their names and conversations.
Clicking a panel brings it into focus. Using the sidebar or the project’s right side leaves the same panel clear.
The right side never fades. Set `paneFade` to change the strength (0.3 by default, 0 to turn it off).

A session stays in its project, also while it stands beside one of another project. Using a panel changes the right side to
the project of what it shows.

An agent that another agent started has no row of its own. Click it in Agents to show it in the panel last used, or
where it is shown already; the row of the session that started it stays marked, and the name of that session above the panel leads back to it. Its menu offers Look into it, Open (or Go to it), Open to the right, Open below, Changes when it has some, and Send back to … when it has a place of its own, then Pin, then Archive. Choosing “Look into it” shows
its terminal without leaving the conversation, where it can also be stopped, opened in the panel or beside the
conversation, and later sent back. One started on another machine appears under its
parent when both machines have the project. An older vibestd does not report the parent, so the agent has a row as if
you had started it. Stopping an agent stops those it started on the same machine, not those on other machines.

When the service reports a usage limit during a turn, the failure in the conversation, Overview and Agents offers “Hand
off…” and shows the local reset time when known. “Hand off…” offers the programs on that session’s machine and the
models they list. Unavailable programs say why and cannot be picked, including when their models could not be listed or all
reported accounts are signed out, unreadable or at their usage limit. Programs that do not report accounts can still be
picked. Going back from models reuses the lists until the chooser closes. Confirmation warns if a turn will be cut off.
The session and its folder stay the same. An agent that another one started switches when its replacement is ready;
moving a root session stops its old program before starting the new one ([S72](sessions.md#s72-handing-a-session-to-another-harness)). Both go on
with the session's task, messages and replies so far.
A handoff shows its progress and the service’s answer, including the reason for any refusal.
A failure summary alone is not a limit report.
Beside it, the line says when the agent goes on by itself ([U5](update.md#u5-a-usage-limit-fails-the-execution)), and
"Don't go on" removes that automation. When there is none, as for a reset more than a day away, "Go on at the reset"
makes it: it sends the agent one message a minute after that time.

### Dragging rows

While something is dragged, the area it will take is shaded, or a line shows between which rows or projects it goes. Where
it does not fit, or would change nothing, the window says "Can't drop here".

- **A row onto a row.** The upper and lower nine points change the order, among the sessions or among the terminals of a
  project. The middle puts the two side by side: they become one row and one view. What comes opens beside the panel last
  used there, to the right when each of its panels gets at least 200 points, else below. Rows of two projects that stand
  together have a row of their own above the project of the one that was dropped on.
- **A row onto the middle of the window.** With one panel it goes to the nearest side. With several, the outer third of a
  panel opens it on that side and the centre shows it in place of that panel, whose row goes back to the sidebar. At a side
  that was chosen a panel may be as small as 100 by 80 points. A row that is in view already cannot be dropped there again. On a page
  that starts a session the row opens alone.
- **A joined row** moves whole, with the proportions of its panels.
- **A pinned row** changes its place among the pinned rows at the upper and lower nine points of another one. Everywhere
  else on a row, and between a pinned row and one that is not, a drop puts the two side by side.
- **A project.** With only one entry — a session, a terminal, or a joined row — it is that entry, as what is dragged and
  as what is dropped on; its outer nine points change the order of the projects. The header of a project with several rows
  changes that order in the sidebar, and in the middle brings its last used row that stands alone.
- **A panel**, by the name above it, moves alone: to a side of another panel, into its centre to change places, or out of
  the middle to take it out.

"Take out" in the menu of a joined row's card and the × of a panel take one out too. The one left alone is an ordinary row
again. "Separate" puts every row back in its place. None of this stops a session or a terminal, and what stands together is
still there after a restart.

## Conversation

The button "Show chat" over an agent's panel shows its conversation instead of its terminal, and "Show terminal" goes
back, for every harness and also while it works; the agent keeps to it after a restart. It goes back to the first message.
A message from another agent, or a reminder the session set for itself, is one line: its mark, its name and its time,
nothing of its content. A click on the name opens that agent; a click anywhere else on the line opens the text and
files below it, and another closes it.

While a turn runs, consecutive steps of any kind fold from the first step on into one line, "1 step" or "6 steps" ("6
steps, 1 failed" when any failed), without a working mark; a click opens the steps and stays open as more arrive. What the
agent says between steps, an open question, a waiting plan, a command you ran yourself, messages, notices, errors and the
pictures row under a folded line stay outside, and what the agent thinks has no line of its own while the turn runs. The
line at the foot is the only one that moves, showing "Thinking · 9s", "Working · 14s · <step>" cut to one line while a
step runs, or "Working · 14s", with the turn's elapsed time. A turn
that is done folds to one line, "2m · 6 steps", above its answer, which is all the agent said after its last step; a
click opens the steps. A step is one line: what it did, the lines an edit changed, whether it failed, and its time from
one second on once it is over. Resting the pointer on a cut command, path or title shows its whole text. Its output and what the agent thought are in the terminal. Only a question, a plan and a list of to-dos
open. Where the agent asked you something, the line says what you chose instead of the number of steps, "2m · On the
invoice", for the programs that write it down. A turn that failed says why, also one that left nothing else, as a
`/compact` with nothing to compact. An answer and its code can be copied. The last pictures of a turn stay
with the answer, those of its steps stand under them, and small in one row under the line the steps are folded into; "+12"
at its end opens the steps. A picture that the agent names in its words, as `![The page](docs/page.png)`, shows there when
it is a file of its folder, and is a link when it is not. A click shows a picture over the window.
Text appears while Claude Code, Pi and OpenCode write it. A conversation with nothing to show says why: Vibest cannot
read the record, or the machine is away. When its Vibest is too old for the chat, the pane says instead of the field that
"Chat needs a newer Vibest on studio." and has a button to the terminal, which goes on working.

What an agent asks is a card above the field: a permission, a question or a plan, with the answers the agent offers. It
is there as soon as the agent asks, here and in Attention. As long as it is open, the field takes the answer in one's own
words; what stood in it before stays a message, as does one that is taken back. Each question keeps its own words, and
they take the place of its one choice. Words that did not get through are still in the field. The card goes away when it
was answered in the terminal first. A question that only its terminal can take says "Grok waits for you in its terminal".

While agents that a main agent started work or need you, one of its to-dos is open, or messages from others wait for it,
one row of pills stands above the field: "3 agents · 2 working · 1 needs you", "Run the tests · 2 of 5", and "18
messages waiting". Only what there is to say has a pill. Where it is too narrow for all of them, the name of the to-do
is cut first, then the agents say only their number, and then the messages only theirs; the icons, the numbers and the
place in the list stay, with the whole words in the tooltip. A click on agents opens Agents, a click on the to-do opens
the step that has the list, and a click on waiting messages opens them as a floating list of up to five rows above the
pill without moving the conversation; Escape or a press elsewhere closes it. A question of the agent itself takes the
place of agents and the to-do.

The field takes words, and files and pictures from its button, a drop anywhere on the conversation or a paste, 25 MB for
one message. A picture in it is there whole, and a click shows it over the window. Its button and Escape stop the agent;
while you write a message, Stop stays on the Working line. What you wrote and it has not taken yet goes back into the field first. A message of yours that the agent has not taken
yet stands over the field: it is sent now, or taken back into the field with its files, as is one that was not delivered.
The last three stand there, between the pills and the field; older ones and what agents and Vibest sent are in the "18
messages waiting" pill above them, whose floating scrolling list wraps messages from others to show their full text. One sent now waits for the next step of the turn, so for the end of a long answer; Grok Build
stops its answer for it. A menu in the field changes the model and the effort, and says when the harness keeps that for
later sessions. The ring under it says how full the context is, from the first message on, and what the last finished turn wrote and read
from the cache, with its cost where the harness names one; what a harness does not say has no line. What a harness does not say or
cannot change is not there for it. Words that were not sent and attached files whose path still exists are there again
after a restart, on the start page too, with the harness, the role and the model chosen there, and are forgotten when
sent, emptied or archived; pasted pictures and files of a message taken back have no path on this disk and are not kept.

An "@" lists the files of the folder the agent works in, by the letters after it, and writes the path of the chosen one
into the message.

A slash at the start of the field lists the commands and skills of the harness, by the letters after it: the arrows
choose one, Enter or Tab writes it into the field, and Enter sends it as any message: it waits its turn, can be taken
back, and says why when it did not work. One that works only in the terminal says so in the list and cannot be chosen.
Grok Build and Antigravity do not say which commands they have: there a command stays in the field, with a button to the
terminal. A path such as `/etc/hosts` is a message.

## Panel

Overview names the project in use above the machine and shows the folder if its name differs. Each project keeps its
own arrangement, also after a restart. Drag a tab to any
side to split a pane, or choose Open to the right or Open below from its menu. Drop it in another row or in the middle
of another pane to join that row. Drag the free part of a row to move its pane or swap two panes. Escape cancels a drag.
A divider resizes the panes beside it. Each pane can be maximized and restored. In full screen one tab leads back to
the conversation.

Overview stays pinned. Each plus button offers the pages not already open in that project. A tab closes with its button
or from its menu; empty panes go away. A file or pull request opens where the last preview was put. Double-click the
preview to keep it. Several files or pull requests can be read at once.

Overview shows the project's facts first — name, computer, folder, branch and changes — and puts Attention below them
as the last part of the page. When nothing waits, the page
ends after the facts without an empty section. **Attention** is a page of the side panel beside Agents, Issues and the
others: not open by default, listed in the plus menu, closable, movable and saved. It stands for all questions of that
project. The count of what waits in this project on all its machines stands once: on the Attention tab while that tab is
open, else on Overview's icon. Under **N waiting for you** on Overview stand every open item of the project and every agent
that waits in its terminal. Pressing a row opens the Attention tab, or selects it when it is open, with that question.
Opening the notice that somebody needs you or opening an item from the peek of a session leads to that tab too. After the
last answer, the Attention tab stays open and says that nothing waits right now. The program never splits a project's panel
by itself. What you wrote and chose stays when you open a link, fold the question, switch questions, tabs or projects, and
between a project's Attention tab and the all-projects Attention page. The same goes for an agent whose conversation stands
beside the panel: answer it there, and what you wrote here is not lost. A panel saved with the Attention tab and an open
question comes back with that tab and question open; closing the Attention tab clears its saved question.

Agents lists the agents under the open conversation, those that wait for you first, then the pinned ones. Beside a
plain terminal it keeps the agents of the last conversation shown in this project. Expand Earlier to see the last twenty
agents under that conversation that ended. Choose Show more for the next twenty. Those of another main agent are in
Go to…. From here or Go to…, opening an agent that ended opens Chat without restarting it. Chat shows the earlier messages
or says why it cannot read them. Sending a message resumes the same session.
The second line of a card names the agent's issues, the open ones first and the newest first, as many as fit and a "+3" for
the rest; then its branch, cut with "…" or left out where little room is left; and always its computer when that is another.

Issues shows a list by status in a narrow panel and a board where three whole columns fit; a button changes between them
from two columns on. Columns that are out of sight, and Done and Canceled, stand above the board with their number, and
a click brings one back. A search or a filter by status shows what it finds, in those two as well. In each status an
issue whose agent needs you or failed comes first, then the one that changed last. A card or row has the whole title up
to three lines, the agents that work, need you or failed, how many files and links there are, and a pull request with
its state. The search finds an issue by its number, its title, the path of a file, the number of a pull request and the
name of an agent that is not archived.

A click opens the issue in a tab of its own, a preview as a file is, with every agent, file, pull request and link, each to
be opened from there but an archived agent; the agents that ended are folded. An issue on an agent and in Attention leads
there too, and so does a new one, which is made from a title. The status and the title change on the card and on the page,
and both start an agent. Notes shows the project's `notes.md`.

## Files, Library and Changes

Files shows the folder of the open conversation or terminal, on its machine, with git's marks. A click shows a file and
a second one keeps it in a tab: code with colours, numbers and find, Markdown as a document or as its source, HTML pages
live or as their source, and pictures. On macOS an HTML page (`.html` or `.htm`) opens live wherever a file is shown —
in Files, from a file name in a conversation, in Library, and as a document of an Attention item; you scroll, click and
type in it, switch to Source from its `…` menu (which also holds Search files in Files), and return with Preview in the
Source header. Its network stays closed (a link to the web opens in your
browser only after a real press); a page inside the project's `artifacts/` folder may read that whole folder, any other
page only the folder it stands in, and hidden files and links leading out are refused. When the page or a file beside it
changes, the page reloads in place and keeps its scroll position; anything typed into fields on the page is lost on
reload. Where there is no web view, Source is shown and Preview is not offered. Opening another file, here or in Changes, turns like a page: the one on screen stays, and pales when the next
one takes long, until that one can be drawn. A file in a tab comes back as you left it, and is read again. One that is
not kept closes when you go on in another folder, such as that of an agent with a worktree. Files follows the disk and
finds files by name or by the words in them. Content search skips ignored files in a repository, groups matching lines
by file, and asks for a narrower search after the first 100 lines. A new query replaces the old one. A click opens the
matching line, showing Markdown as source. When the file changes, the mark follows the matching text without scrolling
the page and disappears if the match is gone. On this Mac the file menu opens a file in its default app, reveals it in
the Finder or opens it in an installed editor at the line in view. The last editor chosen in this window comes first. A
drag puts a file into a terminal or the Finder. Library shows the files that agents and people keep in the project's
folder of vibest, the newest five on top. Any text file — plain text, logs, JSON, CSV, code, or Markdown source — takes
comments on one or more lines by pressing the plus beside a line number or dragging across line numbers, while formatted
Markdown documents take comments on selected words. On a live HTML page, pressing Comment (or C when the panel has the
keyboard) frames the page so you can click a part, drag an area with the default pointer tool (V), switch to Arrow (A)
or Pen (P) in the floating bar (crosshair pointer, bar pales while drawing; drags begin after 5 px and areas below 8 by
8 px are ignored), or step with the arrow keys and Enter over parts. Clicking shows each part's outline and name, while
drawn shapes show "Box around …", "Arrow to …", or "Line at …" anchored to the part at the arrow tip or the smallest
part holding 60 % of the shape (or the single large enclosed part), and open a floating field beside or below it (Enter
sends, Cmd+Enter or Add keeps and moves on, Up/Down on an empty clicked field widens to the surrounding part and back,
Escape keeps any words and closes one layer at a time, and clearing a kept comment removes it). Kept comments show
numbered corner badges and collect in a floating bar over the bottom of the page with the tool buttons, an expandable
list, Send, "Sending…", and a four-second "Sent to …" notice; numbers follow the order in the message (page comments
first, then source lines; removing one closes the gap). A screenshot of the visible page is captured when marking or
widening and gets its outline or drawn shape and final number composited at send time, with the message naming `element`,
`box around`, `arrow to`, or `free line at` (omitted if capture failed, refused above 25 MB, and parts gone after a
reload stay in the list as "This part is gone" without a badge). Unsent live-page comments outlive a restart with their drawn shapes and mark pictures — as do unsent comments on text
files, Markdown documents, changes, and pull requests — and stay while switching files, tabs, or Source until removed,
sent, or their session or project is archived; marks of already-sent messages leave once sent unless edited meanwhile
and do not outlive a restart. Outside Attention, after sending on a session whose turn can be tracked, the marks stay on the page
with working indicators while the bar says `<Agent> is working · N comments`; a part whose markup, size, font, or
colours change lights up green once, and when the turn that took this message completes, each mark becomes a green check
(parts removed on reload keep their check where they stood), hover shows the comment with "Changed" or "Not changed",
and the bar says `Answered · N changed` (or `nothing changed`) with **Before** (lays the clean mark-time capture over
the page at the place it was taken; again returns to the live page), **Show**, and **×** (clearing on its own after
nine seconds unless hovered, focused, hidden, or in Before). Sessions whose turn cannot be confirmed keep the
four-second `Sent to …` end and clear their marks. In the conversation's chat view, a sent page-comments message renders
as a clickable numbered list (clicking a line opens the page and flashes the part) with a collapsible "What the agent
gets" view of the unchanged message; the terminal view is unchanged. Comments on text files and Markdown collect in the bar across the bottom of the panel, show their
unsent count on the file's row in the tree, stay while switching tabs, follow their lines or words as the file changes
(or note when a passage has changed since), and go as one ordinary message to the session that wrote the file, the
project's main agent, or another chosen session.

Changes shows what is staged, unstaged and committed on a branch or in a worktree, and follows the terminal that has the
keyboard. Its branch opens a menu of the others, where there is one to choose. The files stand beside the change, as in
Files: a drag on the edge makes their list wider, and a button hides it. Long lines wrap here and in a pull request.
When the pane is too narrow for code beside the line numbers, a scroll bar shows how far the lines go to the right. A
change shows its lines with colours, hidden ones open with a click, and a file can be marked as seen: the mark stays when
the change is staged, and goes when its text changes. A picture shows as it is now. What is staged is committed with a
message. Comments on lines go in one message to the agent whose changes are open; once sent, their list folds to one line
with their number. When git refuses something, the page says what git said.

A second button has the agent of the changes finish them, with its own texts: "Commit, push and open a pull request", and
"Commit and push" once the branch has one. Without changes it says "Push and open a pull request" or "Push", and shows the
pull request when that has everything. What it says goes into the agent's conversation as your message. Without an agent
there, the page of a new one opens with it. A repository without a remote has no such button.

## Pull requests

The project's pull requests on GitHub in groups, with their checks and review, read with the person's own `gh`; without
it, or without a sign-in, the page says what to run. Open starts expanded. Each project keeps the groups you fold or
expand while the window is open. A pull request opens in a tab of its own with its description, changes, commits, checks
and reviews.

Under its branches stands the one next step. "Ready for review" ends a draft that has no conflicts and no failing
checks. "Fix the failing checks" and "Resolve the conflicts" ask the agent that works on its branch, or a new one, with
the names of the checks and the link. "Address the review" does so when a reviewer requested changes. "Follow until
merged" beside it asks the same agent to watch the checks, conflicts and reviews with an automation until the pull
request is merged or closed, to repair what it can and to tell you what it cannot; while that automation is active the
page says "Followed until merged". "Merge" asks once, and merges as the repository allows: as one commit if it may, else
with a merge commit, else by rebase. While it has to wait, for its checks or a review, the page says so. When GitHub
refuses, the page says what GitHub said.

## Attention and Automation

Attention shows every open item of every project and every agent that waits for you in its terminal, grouped by project on
the Attention page and without groups inside a project's **Attention** panel tab. On the Attention page of all projects,
from 860 points of view width, the list (300 wide) stands beside the open question; below 860 points the question takes the
full width and the list sits behind an "N of M" button with previous and next arrows at the right of the top row (hovering
or pressing the button floats the list over the question). Inside a project's Attention tab there is never a list beside the
question at any width — also when the panel fills the window — and switching questions always uses that "N of M" button and
arrows at the right. One fixed top row stands above every question: at the left while the question itself is shown are who
asks (icon, agent, computer, issue number if any, and age), and at the right are the "N of M" switcher (when no list stands
beside), up and down arrows, and **Dismiss**. Below that row stand the question's summary as the title and then its text and
form whole in the agent's own order (a column in the middle, at most 760 wide like a conversation). An item without a form shows its summary and the
program's own answer box with **Open session** and **Send**. Requests for permission, plans and questions from a coding
agent itself stand in the same list and view with the same controls as in chat.

Markdown links inside a question's text appear as soft chips with an icon chosen from their target (page, picture,
document, pull request, issue or web address). Pressing a file, web address, pull request or issue link — or the issue
number in the top row — opens it in place directly below the fixed top row. While something is open, the question's title
and agent line are hidden, and the left of the top row shows a back arrow, the thing's icon and its name (pressing returns
to the question), followed by **Comment** or **Open in browser** where they apply; there is no close × inside the page (the
only × is on the tab). Files use the readers of the Files panel (Markdown, code, pictures, live HTML
pages) searched in the project folder and then the session's worktree on the item's computer, and missing files say so
in the same area. Web addresses (`http://` and `https://`, including plain HTTP on a local network) open in place in an
ephemeral private web view with the page's title (or host while loading), **Comment**, and **Open in browser**;
holding Command opens the address in the browser directly. Same-window links inside the page navigate in place; only the
reader's own press on a new-window link or a `mailto:`, `tel:` or `sms:` link opens it outside, and nothing a page does by
itself does; downloads, camera, microphone, location,
blocking dialogs, and local file access are refused. When a page fails to load or does not answer within ten seconds,
the area says so with **Try again** and **Open in browser**. While something is open, the question's text and form float over its foot as a card (at most
640 wide, 16 from foot and sides, radius 16) folded to one line showing the agent's icon, the question's title, **Draft** when
something is written or chosen, and an arrow; pressing the bar or pressing Enter unfolds the card upwards (up to four
fifths of the area), and pressing a link inside it folds it again. When a question links two or more in-place things,
thumbnails (56 by 40) of all of them stand centred above the folded card — picture files showing themselves and other
targets showing their icon — with a dark outline on the open one and its name on hover. Escape folds the card, then returns
from the open thing to the question, and then does nothing inside a project's Attention tab; Left and Right step between links, and Up and Down (or Option
with Up and Down) step between questions when no field has the keyboard. Answering or dismissing moves on to the next
question, and what was written or chosen stays across opening, folding, switching questions, tabs and places.

Keeping the pointer on a link for a moment, in a question, a conversation, a pull request's text or a Markdown
document, brings up a still beside it (above it when there is no room below) with the link's icon and, under the picture, where the
link goes (host and path, a file's path and line, or an agent's name, shortened in the middle when long): a web
address or HTML file as its page scaled down, a Markdown document's first paragraphs, a picture, the lines of code
around the one the link names, a pull request, an issue, an agent (`ses_…`, showing its program, computer, state and
last words; pressing opens its conversation, while an unknown session stays plain text and gets no thumbnail), a
folder's contents, or else a file's size and when it changed.
A still is only looked at: it takes no press or keyboard, and a page in it makes no sound and, as in place, opens no
window and downloads nothing. It stays while the pointer rests on it, goes shortly after the pointer leaves both, and
pressing the link opens it as always.

On a live HTML or web page opened from a question, **Comment** (or `C`) lets you mark parts of the page and keep
comments on it with Enter — with no separate Send in the comment field or marking bar (only the count and close button).
Comments on a web page belong to its address without its `#fragment` and reappear when navigating to another page and
back. The floating answer card shows the total count ("2 comments") beside the question's title, both folded and unfolded;
pressing it lists all kept comments across every page opened for that question, pressing one jumps to its page and
place, and its cross removes it. Pressing any answer button sends all kept comments once below the button's own message as text (file and line for
project files, or the web address for web pages, with element, quoted words and remark, without pictures), and Dismiss
asks once before dropping kept comments. Comments on pages opened from a question outlive a restart too — including
words still being written — and go when the question is answered, dismissed, or no longer open once its computer
answers.

An agent you started waits when it asks you something and when it failed, one that an agent started only while it asks. One
that has an open item and asks a question too stands there with both. The number beside Attention in the sidebar stands on
the icon in the Dock too. A button whose check is not yet met says why beside the buttons and moves focus to what is
missing. An answer sent there resolves the item, also when the session that asks has stopped. One that is closed elsewhere
before you sent what you wrote says so on its row and in the question, keeping your words until you have seen that and go
to another or leave the page. An item of a disconnected machine stays, with what you wrote in it, and takes no answer until
the machine is back.

Automation lists every automation with its next run, and one can be paused, resumed, run at once or removed (after
confirmation) once paused, finished or targeting an archived agent. A finished automation has no "Run now", and one
targeting an archived agent hides "Resume" and "Run now". The chosen one names the session that it sends to, or says "an
archived agent" when that agent is archived, without showing raw session IDs. Of those that finished it lists the last
three, and the rest after a click.

When a session you started finishes or needs you while you look at something else, a message says so, with a sound, and
a click goes there. It never lies over what you answer or write with: the answer on Attention, the field of a
conversation, the buttons under the changes. An agent that another one started is announced only when it asks you
something: that it finished or failed goes to the agent that started it.

## Settings

Look: light, dark or as the system is, and a theme for each, all chosen by small pictures of the window; on macOS
transparency (0% to 40%, solid at 0% and while macOS reduces transparency) of the sidebar and, with "Panes too", of the
conversation and the right panel (terminals, menus, dialogs and the message field stay solid), and how far what shines
through is blurred; fonts, sizes and spacing, and which Option key is Alt in a terminal.
Alerts: whether the messages sound, and with what. Environments: add one by its address, a host of the ssh settings or
an invite code, remove it, log in, and update vibest there or herdr-core here; under Devices, connect a phone or tablet
with a one-time QR code or link (also from "Connect a phone" in the command palette), see every device that came in by
a code with whether it is connected or when it was last used, and remove one.

These settings are the client's own: files in `desktop` of the vibest home, which a person can edit. A change in an
editor shows at once, and a file with a mistake is named and left as it is.
