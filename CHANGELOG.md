# Changelog

Every vibest API is experimental until it is declared stable (`.agents/rules/api-stability.md`): it may change in any
release. Each release lists what broke, who is affected and how to migrate under "Breaking changes".

## 0.0.13

### Highlights

- **One page for your questions in the Herdr app.** Attention and a project's Overview now look the same: the list stands beside the open question. Documents, pictures, pull requests and issues open right there, with your answer folded below them.
- **Comment on what your agents wrote in the Herdr app.** Mark lines in changes, in pull requests or in any text file, pick an agent, and send all your comments together.
- **Agents are left alone at a usage limit.** While an agent waits for its limit to reset, messages wait too. They are no longer typed into its terminal.
- **Working means working.** Claude Code no longer shows Working after its turn has ended. A message you send while Claude Code or OpenCode is working is no longer lost or sent twice.
- **Tell projects and sessions apart in the Herdr app.** Rename a session in the sidebar, and give each project its own colour.

### Changelog

**New**

- A computer keeps the name you gave it with `vibest environment add` in every list (#2033)
- Comment on lines of changes and pull requests, and on passages of Markdown documents, in the Herdr layout (#2035)
- Rename sessions in the sidebar and choose a colour for each project in the Herdr layout (#2041)
- Start an agent for an issue from its row, and see which columns of the board are out of view, in the Herdr layout (#2047)
- Buttons, rows, cards and dialogs have one set of sizes in the Herdr layout (#2049)
- Comment on lines of any text file in the Herdr layout (#2057)
- Add project chooses the computer from a menu in the Herdr layout (#2077)
- Remove automations that are finished or paused in the Herdr layout (#2089)
- Agents read shorter instructions for writing questions to you (#2090)
- One page for Attention and a project's Overview, with everything a question links to opening in place, in the Herdr layout (#2103)
- `--help` shows usage and flags first and the output types last (#2110)
- Computers that are connecting or need a login stand on one line beside Settings in the Herdr layout (#2115)
- Files, pull requests, issues and coding agents have their own coloured icons in the Herdr layout and on the web page (#2122, #2128)

**Fixed**

- Shorter right-click menus in the Herdr layout (#2034)
- No menu opens where there is one choice, and Attention and Automation say things more plainly, in the Herdr layout (#2051)
- `vibest upgrade` no longer warns about its own folder on `PATH` (#2052)
- A project with one finished and one working agent shows Working (#2054)
- `vibest ls` and similar commands outside a project no longer look through every folder below (#2055)
- Antigravity gets more time to start before Vibest types the first message (#2056)
- A main agent at rest shows Working while an agent it started is still working in the Herdr layout (#2064)
- An agent started with a title without quotes shows that title on the web page (#2073)
- A message sent to OpenCode or Claude Code while it works is no longer lost or sent twice when you stop it (#2080)
- Changes notices a newly added Git remote, and each file remembers Preview or Source, in the Herdr layout (#2091)
- Remove a running automation without pausing it first in the Herdr layout (#2098)
- Suggested repositories leave out hidden folders such as `~/.nvm` (#2107)
- Closed sessions no longer say "Ended" in the Herdr layout (#2118)
- Claude Code no longer stays on Working while a command it left in the background still runs (#2129)
- A new default model of Claude Code counts at once for new sessions (#2130)
- When Vibest connects to another computer again, its terminals in herdr-core come back too (#2135)
- Nothing is typed into an agent that waits for its usage limit to reset (#2137)

### Upgrade

Run `vibest upgrade`. On its first start Vibest changes its database. After that, 0.0.12 and older cannot open it. Computers with 0.0.12 and 0.0.13 still work together, so you can upgrade them one after another.

Full diff: https://github.com/vibest-dev/vibest/compare/v0.0.12...v0.0.13

## 0.0.12

### Highlights

- **Your conversation comes first.** While you talk with your main agent, messages from other agents wait, for five minutes at most, so they no longer cut in.
- **Agents go on after a usage limit.** An agent that stopped at its usage limit goes on by itself once the limit resets, if its program says when and that is within a day. Claude Code does.
- **Answer from Overview in the Herdr app.** A project's Overview shows the questions waiting for you and the work that is ready to review. You answer right there.
- **Add projects without typing paths in the Herdr app.** Browse the folders of any connected computer, search, or paste a Git address to clone it.
- **A fresh look in the Herdr app.** New icons, softer edges, and one text size for the same kind of thing.

### Changelog

**New**

- Vibest can let a phone in with a code from `vibest environment invite`; the phone app itself is not released yet (#1752)
- An agent goes on by itself after its usage limit resets (#1946)
- The changes of a project with many new files show at once (#1948)
- A saved agent file counts at once, and Vibest rests while nothing changes (#1949)
- New words of an agent show at once in an open conversation (#1951)
- Messages of other agents wait while you talk with a main agent (#1966)
- Open an agent, a terminal or a task from the card of a project in the Herdr layout (#1979)
- One set of icons and even spacing in the Herdr layout (#1980)
- Update an older Vibest from one window in the Herdr layout (#1986)
- Answer what waits for you in the Overview of its project in the Herdr layout (#1991)
- The API lists folders and suggests repositories on any connected computer (#1994)
- Overview in the Herdr layout shows finished work that is ready to review, and a list stays beside what you opened from it (#2012)
- Add a project from the Herdr layout: browse folders on any of your computers, search, or clone a Git repository (#2019)
- Panes, cards and menus in the Herdr layout get softer edges and one set of colours (#2020)
- The pages at the right of the Herdr layout share one look, and a project shows its pull requests tab from the start (#2023)

**Fixed**

- Vibest finds a changed Node.js without a restart (#1928)
- When Vibest refuses a folder, it says what is wrong with it (#1950)
- Looking at changes runs none of your Git hooks and counts every line of a new file (#1956)
- No empty terminal stays behind when herdr-core stops while an agent ends (#1957)
- Your home folder is never taken as a project, also when a repository lies directly in it (#1960)
- When a coding agent does not start, `vibest doctor` names the step that helps (#1962)
- Vibest starts after an npm install or upgrade right after a release (#1965)
- Clearer texts in the installer and when another computer or a repository on it is missing (#1974)
- The Herdr layout keeps an answer you are writing while it reconnects, and files no longer flash when you change between them (#1976)
- Only models that Pi can use are listed for Pi (#1978)
- Answer a question of Grok Build or Antigravity in your own words, and messages stand in the order the agent got them (#1989)
- Text of the same kind has the same size everywhere in the Herdr layout (#1995)
- A resting agent keeps its last active time when Vibest restarts (#2015)
- Open session of an automation goes to the session that gets its messages, and a question can be dismissed, in the Herdr layout (#2018)

### Upgrade

Run `vibest upgrade`. On its first start Vibest adds a table to its database. After that, 0.0.11 and older cannot open it.

Full diff: https://github.com/vibest-dev/vibest/compare/v0.0.11...v0.0.12

## 0.0.11

### Highlights

- **Getting started says what is missing.** No coding agent yet, a Pi that is too old, or no curl: Vibest now tells you, with the command that helps.
- **Vibest works in the worktree you are in.** Run `vibest` in a Git worktree you made yourself and the conversation opens there, not in the project's main folder. Agents it starts begin at that worktree's commit.
- **Lighter with many agents.** While agents work, Vibest's background process uses 40 to 55 % less processor time and starts far fewer Git processes.
- **Comment on changes in the Herdr app.** Mark changed lines, write what you want to say, and send it to the agent.
- **Find things in the Herdr app.** Files searches the words inside files, the start page opens your earlier conversations again, and each project shows what needs you.

### Changelog

**New**

- Select and copy more of an Attention item, with a Copy button for each block of code, in the Herdr layout (#1815)
- With hundreds of agents, Vibest asks Git less often and answers faster (#1844)
- The Herdr layout says when a conversation or folder is on another computer (#1846)
- Agents that start together wait less for their worktrees (#1854)
- Search the words inside files on the Files page of the Herdr layout (#1866)
- Ctrl-Tab opens the project as soon as you let go of Ctrl in the Herdr layout (#1874)
- The Overview shows a folder's Git numbers at once when you come back to it in the Herdr layout (#1876)
- Write comments on changed lines and send them to the agent in the Herdr layout (#1887)
- Copy the code of a changed line in the Herdr layout (#1892)
- Open an earlier conversation again from the start page of a project in the Herdr layout (#1893)
- `vibest doctor` no longer fails because of missing hooks in a Herdr you do not use (#1894)
- When Claude Code stops on an API error, the agent that started it is told the reason (#1895)
- Working agents start far fewer Git processes, and a new branch shows when the turn ends (#1904)
- Open apps are told about an agent only when something about it changed (#1905)
- The Herdr layout shows your sessions before Git has answered, and an agent that exited leaves the list (#1907)
- The panel beside a project in the Herdr layout shows what needs you in that project (#1915)
- Agents give each piece of work an issue of its own (#1916)
- Overview and the bell show their names in the Herdr layout, and words you did not send stay as plain text in their field (#1918)
- Copy text in Attention also when you began to mark it beside the words, in the Herdr layout (#1919)
- Run `vibest` in a Git worktree you made yourself and the conversation opens there (#1922)
- When a coding agent or curl is missing, Vibest names the command that installs it (#1931)

**Fixed**

- Changes and pull requests name a conversation only when it is alone in its worktree (#1833)
- Tabs at the right of the Herdr layout are only as wide as their names, so more of them fit (#1834)
- The card over the sidebar of the Herdr layout closes when you click a row (#1835)
- The buttons of an Attention form stay in the order they were written, and your computer is called "This computer" everywhere (#1836)
- The name above the terminal stays while you peek at another agent, and the cards of the project switcher show whole lines (#1837)
- The Overview counts only the working agents that the Agents page lists (#1838)
- Another computer shows its new version as soon as it was upgraded (#1839)
- Answer or dismiss a question of an agent on another computer with `vibest attention resolve --environment` (#1842)
- News of agents on other computers arrives sooner when many work at once (#1845)
- The Herdr layout no longer shows a status for agents on a computer that is away (#1847)
- Welcome to Vibest closes by itself once a conversation is running (#1849)
- A question of Grok Build that you answered shows in its conversation (#1851)
- Start Vibest from the Herdr window when it is not running, and see no old states until it is (#1852)
- An automation that came due while Vibest was stopped wakes its session again (#1853)
- The Herdr window stays on your project while its agents restart (#1855)
- Archiving a session no longer asks you to repair its automation (#1857)
- Long titles end in "…" in the Herdr layout, and the Agents tab says plainly that a computer is disconnected (#1858)
- An agent starts without waiting for oh-my-zsh's question about an update (#1859)
- An agent that archives another one no longer gets a notice about its own message (#1862)
- The Herdr window stays on your project when its last conversation ends or restarts, also in full screen and behind Attention (#1863)
- Pressing an issue that has no agent yet opens the start page in the Herdr layout (#1864)
- Many messages that wait between two computers arrive together instead of one by one (#1865)
- A long conversation name no longer pushes the buttons of the Changes page out of the window (#1868)
- After you interrupt Pi, your next message no longer waits eight seconds (#1869)
- The Overview reads a computer's folder and issues again once it is connected again (#1870)
- The words you searched for are marked in the file that opens in the Herdr layout (#1873)
- "View source" in the file menu of the Herdr layout shows the source, not an empty page (#1875)
- A long pull request title wraps, and changed files show their whole name in the Herdr layout (#1879)
- The pull request page of a large repository shows the open ones first and says when GitHub did not answer (#1880)
- A draft pull request with failing checks or conflicts offers to have them repaired first (#1882)
- The Herdr window stays on your project when its only conversation is stopped and goes on at once (#1883)
- Two projects with the same folder name can be told apart in the sidebar of the Herdr layout (#1884)
- The menu of a project in the Herdr layout says "Archive session" beside "Archive project" (#1885)
- The pull request page says Offline only when a connection is lost (#1889)
- The row where the keyboard stands can be seen in the light theme of the Herdr layout (#1891)
- On a Mac, agents no longer look signed out because a linked computer started Vibest during an upgrade or restart (#1896)
- Small grey labels can be read in both themes of the Herdr layout (#1899)
- Move through the results of a Files search with the keyboard in the Herdr layout (#1900)
- The help of the `vibest` commands says what they print (#1902)
- A Pi that is too old is refused before a terminal opens, and `vibest harness upgrade` says "upgraded" only when it is (#1925)
- Archive or stop a session with a long title in the Herdr layout (#1927)
- The labels in an agent's card stay inside the card in the Herdr layout (#1929)
- A coding agent that does not start is refused before a terminal opens, and Vibest says what helps (#1930)
- The note that a computer needs a login goes away once that computer is connected again (#1937)

Full diff: https://github.com/vibest-dev/vibest/compare/v0.0.10...v0.0.11

## 0.0.10

### Highlights

- **Start with a folder and a coding agent.** The first time you open Vibest in the Herdr app, a small window asks for both and opens your first conversation.
- **A session you open is a coordinator.** It can start other agents for you. In the Herdr layout you can pick another role before you start.
- **Idle agents come back too.** When you let Vibest restart your agents after an upgrade, the idle ones open again as well, each on the same conversation.
- **Claude's auto mode asks you.** When it blocks a command, the question waits for you in Attention instead of being refused.
- **Big projects stay quick.** Library, Files and Changes in the Herdr layout open quickly, even with thousands of files.

### Changed

- A session you start yourself without choosing a role now uses `coordinator` instead of `general`. To keep `general`, set `"defaultVibestAgent": "general"` in `~/.vibest/vibest.json`.

### Changelog

**New**

- In Claude's auto mode you are asked about a blocked command instead of it being refused (#1794)
- Idle agents open again by themselves after a restart or an upgrade (#1806)
- A session you open starts as coordinator, and the Herdr layout lets you pick its role (#1809)
- The first time you open Vibest in the Herdr app, a window asks for a folder and a coding agent (#1818)

**Fixed**

- Put the cursor in the field each time "Start with a task…" opens in the Herdr layout (#1799)
- The Library tab opens at once in a project with tens of thousands of files (#1808)
- Files and Changes stay quick with thousands of changed files in the Herdr layout (#1814)
- The idle-stop plugin also cleans up agents without an issue and agents started from another computer (#1827)
- Files opens your changes from one place, and Library names recent files only when there are some (#1828)
- Escape closes Welcome to Vibest when a project exists (#1829)

Full diff: https://github.com/vibest-dev/vibest/compare/v0.0.9...v0.0.10

## 0.0.9

### Highlights

- **The Herdr layout is organized by project.** The sidebar keeps the agents and terminals of a project together. Pin the ones you use most. A folded project still shows the one you have open.
- **Answer your agents in one place.** When an agent asks for permission, has a question or wants a plan approved, answer it in Attention. You rarely have to open its terminal.
- **Do more without leaving the Herdr layout.** Archive an agent, hand it to another program, or start one from a task, an issue or a branch.
- **See every agent on your connected computers.** Agents started from another computer are listed too, and a computer that restarted no longer stays offline.
- **New agents get useful names.** An agent is named after the first words of its task instead of `Vibest/<folder>`.

### Breaking changes

- Scripts and HTTP clients: three experimental operations are gone. Their replacements take other fields and answer in another form.
  - Read a conversation with `experimental.session.message.list` instead of `experimental.session.transcript`. The newest message comes first, and `cursor` replaces `before` and `after`.
  - Instead of `experimental.session.requestList` and `experimental.session.requestReply`, use `experimental.session.permission.list` and `experimental.session.permission.reply` for permissions, and `experimental.session.form.list` and `experimental.session.form.reply` for questions and plans.
  - On `event.subscribe`, `session.message.updated` replaces `session.transcript.changed`. `permission.asked`, `permission.replied`, `form.created`, `form.replied` and `form.cancelled` replace `session.request.changed`.

### Changelog

**New**

- The Herdr layout can archive and hand off agents, start with a task and show the count in the Dock (#1731)
- The Herdr layout takes your changes to a merged pull request (#1732)
- See what agents are waiting for, answer forms and follow issues in the Herdr layout (#1734)
- Shorten the coordinator's instructions (#1748)
- List the workflow runs a session started, experimental (#1749)
- Name a new agent after its first words (#1764)
- Answer Grok Build and Antigravity choice questions in Attention (#1780)
- Answer permissions, questions and plans in Herdr Attention (#1776)
- Vibest needs less memory after heavy use (#1768)
- List a project's agents and terminals in the sidebar of the Herdr layout (#1788)
- Show a card for each agent, terminal and project in the sidebar of the Herdr layout (#1790)

**Fixed**

- Fix another computer staying shown as offline after it restarts (#1736)
- Do not report a message as not started while the agent compacts its conversation (#1737)
- The issue line in Attention shows the issue instead of starting a new agent (#1742)
- Form fields show, narrow windows fit, and agents start from issues and branches (#1747)
- Keep the conversation open after handing it to another program (#1757)
- Say when Claude Code never sent the message it was started with (#1761)
- A handoff finishes even when its dialog or window is closed (#1760)
- A /compact that starts Claude Code ends with the compaction, and Grok Build takes messages after a refused key (#1763)
- Stop ends the turn while an agent asks in its terminal, and a failed turn reads as an error in every program (#1766)
- An agent hears when the background agent of its helper waits for you (#1782)
- See every agent on a computer you are connected to, whoever started it (#1787)
- A scheduled agent no longer waits forever when it asks something (#1785)

Full diff: https://github.com/vibest-dev/vibest/compare/v0.0.8...v0.0.9

## 0.0.8

### Highlights

- **Long conversations open safely.** `vibest web` used to load a whole conversation into memory. Now it reads only the latest messages.
- **Reports come three at a time.** When many agents write to a busy agent, it reads three messages per turn, and yours always go first. Change the number with `maxMessagesPerTurn`.
- **Switch programs without starting over.** `vibest --resume <id> --harness pi` takes the conversation so far with it.
- **Archiving keeps unsaved work.** `vibest archive` stores it in Git for 90 days, then removes the worktree.
- **Antigravity is more reliable.** Vibest no longer misses its first reply, and a background command no longer keeps it busy.

### Breaking changes

- Session links take IDs instead of JSON: `vibest session link <id> <id>`. The session options of `vibest run` and `vibest issue` changed the same way.
- Inside an agent, `vibest ls` and `vibest issue get` print shorter records. Add `--full` for every field.

### Changelog

**New**

- Deliver up to three waiting messages per turn (#1676)
- Take the conversation along when a main agent moves to another program (#1695)
- Archive several sessions with one command (#1705)
- Save unsaved work in Git before removing an archived worktree (#1717)
- Let `vibest.idle-stop` archive agents after their issues close (#1716)
- Tell running agents whom they can message after a new link (#1719)
- Let plugins ask a decision model, experimental (#1718)
- Say what a helper is asking when it needs you (#1706)
- Shorten the built-in skills (#1720)
- Print shorter session records for agents (#1702)
- Link sessions by ID alone (#1703)
- Show which session on another machine started a session (#1696)
- List stopped sessions without archived ones over HTTP (#1698)

**Fixed**

- Read long conversations from the end of the file (#1712, #1714)
- Move a session whose program reports no process (#1723)
- List every Grok Build model (#1722)
- Keep the last model list when a refresh fails (#1699, #1701)
- Hold Antigravity’s first message until Vibest can see its reply (#1710)
- Let Antigravity rest while a background command runs (#1678, #1687)
- Read Antigravity’s reply from the end of its record (#1713)
- Wait for a program to exit before removing its worktree (#1715)
- Announce a waiting message once after Esc in Claude Code (#1688)
- Stop warning that a late reply will be lost (#1694)
- Explain why Vibest needs herdr-core, and start faster the first time (#1693, #1711)
- Find programs on your login shell’s `PATH` (#1707)

Full diff: https://github.com/vibest-dev/vibest/compare/v0.0.7...v0.0.8

## 0.0.7

You can start Vibest in a folder that is not a Git repository. And your agent can hand many similar jobs to other agents with a small script and get all the results in one message.

### New

- **Projects outside Git:** Run `vibest` in a project folder, not your home folder or `/`. You and the agents share the files. Give each writer different files: Vibest cannot undo an overwrite. The Herdr app hides **Changes** and the worktree commands. If you later run `git init` and make a commit, new helpers get separate worktrees. You keep your sessions and project memory.
- **Attention:** In 0.0.6, sending an agent a plain message or typing in its terminal closed all its open items. Marking an issue done or canceled closed the items on that issue. Neither does so now. An item stays open until someone answers or dismisses it, the agent withdraws it, or its session is archived. Answering one question leaves the others open.
- **Workflows (experimental):** Ask your agent, “Write a workflow to review my eight open branches in parallel, one reviewer per branch. Give me one line per branch.” The agent writes a JavaScript file in its CodeMode folder and runs `vibest workflow run <file>`. Vibest waits for all eight reviews and sends the agent one message with the results. Follow the reviews with `vibest workflow get <run>`. The command and the script syntax may change in any release.
- **Messages in the terminal:** In Claude Code, Pi and OpenCode, a message from another agent takes one line showing who sent it. The receiving agent still reads the whole message. In OpenCode these messages no longer count as your prompts, so Undo skips them.
- **Web and Herdr app:** Both show how long until an automation runs, for example `in 2h 59m` instead of `in 2h`. In the Herdr app, Attention no longer shows the agent’s last reply, and a form appears without the agent’s task above it.

### Fixed

- **Claude Code:** Pressing Esc with a prompt queued could leave later messages waiting indefinitely. When a background helper finishes, `vibest result <id>` now shows Claude’s follow-up reply instead of the earlier one. Vibest now answers yes to Claude’s “Trust this repository?” prompt automatically.
- **Antigravity:** Your first message waits while you answer the startup questions. After `vibest interrupt` or `vibest send --steer`, queued messages reach the agent without you having to type in its terminal.
- **Grok Build:** A message Grok had already taken could appear as “not started” and hold up every later message.
- **OpenCode:** On the start screen, `vibest send` now starts a conversation, even before you type anything or just after `/new`.
- **Pi and OpenCode:** An agent that finished during a Vibest restart could still appear busy and never get its next message.
- **Web and Herdr app:** A new branch appears at the agent’s next tool call instead of at the end of its turn. `vibest web` also finds Claude conversations when your login shell sets `CLAUDE_CONFIG_DIR`.
- **Herdr app:** Project cards count only agents working now. **Changes** compares a branch with the default branch on `origin`, then `origin/main` if needed, and uses local `main` last.

### Upgrade

- **From 0.0.6 and older:** Run `vibest upgrade` in your own terminal. When asked, restart agents to pick up the new integrations. On first start Vibest adds two tables to the database for workflow runs and their steps. You cannot go back: 0.0.6 and older cannot open the updated database. If you have a version older than 0.0.2-beta.17, first install and start 0.0.2-beta.17 once, then run `vibest upgrade --stable`.
- **Coding agents:** The minimum versions are unchanged from 0.0.6: Claude Code 2.1.333, Pi 0.84.3, Antigravity 1.5.20 and OpenCode 2.4.5. Vibest sets no minimum for Grok Build.
- **Connected environments:** 0.0.6 and 0.0.7 connect to each other. Upgrade them one at a time with `vibest environment upgrade <name>`.
- **Herdr app layout:** After upgrading Vibest, click **Update layout** at the bottom of the sidebar. If your layout has no update button, run:

  ```sh
  curl -fsSL https://github.com/vibest-dev/vibest/releases/download/v0.0.7/vibest-herdr-app-layout-0.0.7.tar.gz | tar -xz -C ~/.config/herdr-app layouts mods themes
  ```

- **Scripts and HTTP clients:** The new workflow operations are `experimental.workflow.run`, `experimental.workflow.get`, `experimental.workflow.stop` and `experimental.workflow.submit`. Only users can list and answer Claude Code’s requests with `experimental.session.requestList` and `experimental.session.requestReply`.

### Breaking changes

- To answer an Attention item from a script, use `vibest attention resolve <id> -- '<answer>'` instead of `vibest send`. Leave out the answer to close the item without replying.
- In a plain folder registered as a project, `vibest ls` lists that project’s sessions. Use `vibest ls --all` for every project. Allow `repositories: []` on a project and `git: null` in `session.status`.
- `vibest doctor` no longer exits 1 for an outdated coding agent if another is ready and the old one is not your default. To find every old version, check `harnesses[].state` for `outdated` in `vibest doctor --json`.
- `experimental.session.transcript` can repeat the last turn, not just the last message, when you pass `after`. Replace messages with matching IDs instead of appending them again.
- CodeMode ignores `bindings` that use built-in names such as `Number`. Rename those inputs in the request and the script.

## 0.0.6

The web UI and the herdr-app layout now show which agents need you, which finished while you were away, and why one stopped. A new worktree can start at any branch and run a setup command before its agent starts. If you use Pi, check its version before you upgrade.

### New

- **Finished or already seen:** The web UI and the herdr-app layout mark an agent **Needs you** when it waits for your answer, **Done** when it finished and you have not looked yet, and **Error** when it failed. Opening a finished or failed agent, or writing to it, clears the mark in both places. The result of an agent that another agent started normally goes to that agent, so it is not marked for you.
- **Why an agent stopped:** Until you look at the agent, the project's Overview says that it stopped with an error and why, such as `usage limit reached`. In the web UI, the agent's own page keeps showing the reason until the agent starts on something new.
- **Used quota:** The sidebar of the web UI (`vibest web`) shows how much of your Claude plan is used, such as `5h 42%` and `7d 13%`, and when a used-up window resets. Claude Code gives these numbers each time an agent finishes a turn. The other coding agents give none.
- **Start from another branch:** Tell your agent which branch the next agent should start from. It runs `vibest run --worktree-base origin/main -- "<task>"`, which fetches that branch and starts the new worktree there. A local branch, a tag or a commit works too. Without the option, a new worktree starts at the commit your checkout is on, as before. It does not work together with `--worktree`, or in a project of several repositories.
- **Setup command:** Name a command that runs in each new worktree before its agent starts, for example to install dependencies:

  ```json
  { "worktree": { "setup": "pnpm install" } }
  ```

  Put it in `.vibest/vibest.json` in a repository, or in `~/.vibest/vibest.json` for every repository that names none. Only one of them runs, and Vibest does not ask before it runs a repository's command. If the command fails, the agent does not start, and the agent that started it gets the exit code and the last lines of the output.

### Fixed

- On a machine without a coding agent, `vibest` says so first and names the ones it can use. Before, it first offered to install herdr-core. It also finds a coding agent that you installed while Vibest was running.
- `vibest doctor` no longer reports a coding agent you have not installed as an issue when another one is ready, unless it is your default.
- When `vibest` is not on your `PATH` after the install, the script prints the line to paste for zsh, bash or fish.
- Starting an agent in a repository without a commit now says that it has no commit yet.
- When Claude reaches its usage limit, the agent that gave it the task is told so, with the time the limit resets. Before, it only heard of an API error.

### Upgrade

- **From 0.0.5 or 0.0.4:** Run `vibest upgrade` in your own terminal. Vibest updates its database on the first start; you do nothing. After that, 0.0.5 and older cannot open the database, so you cannot go back. Agents that finished before the upgrade count as seen.
- **Pi:** Vibest now needs Pi 0.84.3 or newer. Check yours with `pi --version`. If it is older, run `vibest harness upgrade pi` before you upgrade Vibest, and update Node.js before that if it is older than 22.19. With an older Pi no Pi agent starts, and `vibest` and `vibest doctor` tell you what to run. Your sessions are kept.
- **Other coding agents:** The smallest versions are the same as in 0.0.5: Claude Code 2.1.333, Antigravity 1.5.20 and OpenCode 2.4.5. Vibest now also checks them when you open an earlier session again.
- **Connected environments:** 0.0.4, 0.0.5 and 0.0.6 connect to each other, so you can upgrade them one at a time: `vibest environment upgrade <name>`. Agents on an environment that is not upgraded yet are shown as before.
- **herdr-app layout:** With the 0.0.5 layout, click **Update layout** at the bottom of the sidebar after the upgrade. The 0.0.4 layout keeps working but does not offer the update. To get the new one, run:

  ```sh
  curl -fsSL https://github.com/vibest-dev/vibest/releases/download/v0.0.6/vibest-herdr-app-layout-0.0.6.tar.gz | tar -xz -C ~/.config/herdr-app layouts mods themes
  ```

- **Scripts and HTTP clients:** `vibest ls` and the HTTP API give each session a new optional field `needs`: `answer`, `look` or `null`. `session.run` takes an optional `worktreeBase`, and `session.markSeen` is new. No default changed.

### Breaking changes

- Pi older than 0.84.3 no longer starts, also for sessions you already have. See Upgrade.
- In `vibest ls`, the HTTP API and the plugin API, `execution.summary` of a failed agent is now the first line of its error, not of its reply. Read the reply with `vibest result <id>`.

## 0.0.5

You can now name an environment instead of typing its UUID, and three more providers can run decision models. Two command-line flags changed: read the breaking changes before you upgrade scripts.

### New

- **Environment names:** Wherever a command takes an environment, use its name: `vibest environment upgrade mini`, `vibest run --environment mini -- "<task>"`. If several environments have that name, vibest asks which one in a terminal and otherwise lists them and changes nothing. UUIDs still work.
- **Decision models:** Vibest can call the decision models of OpenAI, Google Vertex and Azure OpenAI, besides the ten providers it already knew.
- **Messages between agents:** A message names the environment of its sender only when it came from another one.
- **herdr-app layout:** The Automation page lists what runs next first and folds what is finished. The Upgrade button of a machine is one small icon.
- **Several installs:** When a machine has more than one vibest, `vibest environment upgrade` shows the version of each and a removal command that works there, also for installs that belong to root.
- **README in Chinese:** See [README.zh-CN.md](https://github.com/vibest-dev/vibest/blob/main/README.zh-CN.md).

### Fixed

- Vibest could send a provider's account ID or resource name as its API key, for example `CLOUDFLARE_ACCOUNT_ID` for Cloudflare Workers AI. It now sends only variables that hold a key.
- The command that `vibest upgrade` prints when it has no permission to write now works with `sudo`.
- In the herdr-app layout, **Update layout** works when vibest was installed with bun, or with npm under mise, nvm or fnm.

### Upgrade

- **From 0.0.4:** Run `vibest upgrade` in your own terminal. The database does not change.
- **Connected environments:** 0.0.4 and 0.0.5 connect to each other, so you can upgrade them one at a time: `vibest environment upgrade <name>`.
- **herdr-app layout:** The 0.0.4 layout keeps working but does not offer this update. From 0.0.5 on, **Update layout** appears whenever a newer layout is available. To get the new layout this time, run:

  ```sh
  curl -fsSL https://github.com/vibest-dev/vibest/releases/download/v0.0.5/vibest-herdr-app-layout-0.0.5.tar.gz | tar -xz -C ~/.config/herdr-app layouts mods themes
  ```

### Breaking changes

- Replace `--environment-id` with `--environment` on every command except `vibest api`.
- `vibest api` passes values on exactly as you give them. Give absolute paths (`--directory "$PWD/repo"`), and pass `callerEnv` to `vibest api session.run` yourself: `--data '{"callerEnv":{}}'`.
- `vibest project clone` with `--environment` needs an absolute `--directory`.
- HTTP clients: a path that is relative or starts with `~` is refused with `InvalidRequest`, and a `vibest-directory` header that is not an absolute path with `InvalidCaller`.
- Messages from the same environment no longer carry `<environment-id>`. Scripts that read these messages must not expect it.
- Some key variables that the provider catalog does not list, such as `CLOUDFLARE_API_TOKEN` or `VERCEL_OIDC_TOKEN`, are used only when the provider's `env` in `vibest.json` names them.

## 0.0.4

Machines are now called environments, and you can connect two of them without SSH. The first `vibest` guides you through setup, `vibest web` opens a web UI, and a message sent with `--steer` reaches a working Claude, Pi or OpenCode agent without stopping it (agy and Grok are still interrupted). Several defaults, commands and JSON fields changed: read the breaking changes before you upgrade scripts or plugins.

### New

- **First run:** `vibest` finds your terminal runtime (or offers to install herdr-core), asks which agent to start, and finds your harness (the coding CLI the agent runs in). It asks about the runtime and harness when there is a choice, and saves both. `vibest config` shows the defaults and `vibest config set <key> <value>` changes them.
- **Starting a session:** In a terminal, `vibest` asks which agent to start; press Enter for `coordinator`, the first in the list. The choice is not saved: run `vibest config set defaultVibestAgent <agent>` to start that agent without being asked. `vibest -- "fix the login page"` starts a session with its first prompt.
- **Environments without SSH:** Run `vibest environment invite` on one machine and the command it prints on the other. The code works once, within 10 minutes, and gives control of the machine that made it.
- **Web UI:** `vibest web` opens your projects, issues, agents, attention items and automations in the browser. It shows the conversations of Claude and agy sessions; other harnesses are not supported yet.
- **Agents:** Your agent can hand work to three new agents: `explorer` finds code, `planner` writes a plan and `reviewer` reviews a change (`vibest run --agent explorer -- "<task>"`). All three are told to change no code. The new skills `brainstorm`, `bug-hunt`, `deep-research` and `swarm` describe ways for several agents to work together.
- **Upgrades:** `vibest harness upgrade` upgrades your harnesses with the tool that installed each one. `--agents` on `vibest upgrade` and `vibest server restart` answers yes to restarting the running agents.
- **Settings:** `worktree.directory` in `vibest.json` chooses where new worktrees go. `relays` names the only iroh relay servers that invite-code connections may use.
- **Attention:** An answer to an attention item closes only that item.

### Upgrade

- **From 0.0.3:** In your own terminal, run `vibest upgrade` and accept the agent restart prompt to keep working in the same conversations. Working agents are interrupted and told to continue; idle ones resume on their next message. agy and Grok sessions cannot be restarted this way: quit and reopen them yourself. The database is migrated when the new version starts, and 0.0.3 cannot open it afterwards.
- **Connected machines:** 0.0.3 and 0.0.4 do not connect to each other, so every connected machine has to be upgraded once. After upgrading this one, find each UUID with `vibest environment ls` and run `vibest environment upgrade <uuid>`; your saved machines are kept. In a terminal it also asks whether to restart the agents there; if you answer no or have no terminal, run `vibest server restart --agents` on that machine later. If a machine has several vibest installs, remove all but one first. If vibest runs through a wrapper script there, run `vibest upgrade` on that machine instead.
- **Before 0.0.2-beta.17:** Run `npm i -g @vibest/cli@0.0.2-beta.17`, then `"$(npm prefix -g)/bin/vibest" server restart` (`server start` if no server is running), then `"$(npm prefix -g)/bin/vibest" upgrade --stable`. The full path makes sure you run that version.
- **Claude Code:** 2.1.333 or newer is required (0.0.3 accepted 2.1.316). Run `vibest harness upgrade claude`.

For a new installation, run `npm i -g @vibest/cli`. Vibest is still in public beta.

### Breaking changes

**Users and administrators**

- Replace `vibest machine` with `vibest environment` and `--machine <name>` with `--environment-id <uuid>`. `login`, `upgrade` and `remove` take the UUID from `vibest environment ls`, not the name.
- In `vibest.json`, rename `defaultHarness` to `defaultVibestHarness` and `defaultRuntime` to `defaultVibestRuntime`; the old keys are ignored. They now apply only to sessions you open with `vibest`. Replace `vibest onboard` with `vibest config set <key> <value>`.
- In a terminal, `vibest` asks which agent to start instead of always starting `coordinator`. To start `coordinator` without being asked, run `vibest config set defaultVibestAgent coordinator`. Without a terminal and with no default set, `vibest` starts `general`.
- Claude is no longer started when no harness was chosen. Without a terminal, pass `--detach`, `--harness` and `--runtime`, or set the last two as defaults first.
- `vibest server restart` now offers to restart running agents even when they are up to date, and `--yes` restarts them without asking. Answer no to leave them running. When an agent runs it or `vibest upgrade`, only the agents of its project restart.
- `vibest environment add --install` over SSH now also copies this machine's herdr-core to the other one, without asking, when no terminal runtime is running there. Leave out `--install` to be asked first.
- `vibest --resume` and `vibest --continue` keep the session's provider and model. A new `--provider`, here or on `vibest run`, drops the old model: add `--model` to choose one.

**Scripts and agent instructions**

- Address a session elsewhere by its ID and `--environment-id <uuid>` instead of `<machine>/<id>`. Messages from other environments carry `<environment-id>` instead of `<machine>`.
- Pass `{"environmentId":"<uuid>","sessionId":"ses_…"}` instead of a session ID to `run --from/--to/--with`, `session link`, `session unlink`, `issue create --session` and `issue update --add-session/--remove-session`.
- `send --steer` no longer stops a Claude, Pi or OpenCode agent: it reads the message between tool calls and keeps working. To stop it, run `vibest interrupt <id>` first. agy and Grok are still interrupted.
- `archive` refuses a session with queued messages; add `--yes` to drop them. Replace `ls --issue <n>` with `issue get <n>`.
- `doctor` exits 1 when it finds an issue and prints a new report. Parse `doctor --json` instead of the text. Arguments that `mcp` and `automation` commands reject themselves exit 2 instead of 1; errors returned by vibestd still exit 1.
- Update parsers: `ls` returns `environments` and `environmentId` instead of `machines` and `machine`. State `waiting` is now `queued` and `idle` is `open`; outcome `succeeded` is `completed`. `status` has `server.kind` instead of `server.machineKind`, and `server status` has `kind`. An issue's `sessions` holds `{environmentId, sessionId}` objects instead of IDs. `keptWorktrees` from `project archive` holds objects: read `path`. `environment add` and `environment upgrade` print JSON.
- Agents no longer get lists of agents, MCP servers, active issues and open attention items in their system prompt. Tell them to run `vibest agent ls`, `mcp ls`, `issue ls` or `attention ls`.

**Plugin authors**

- Events: read `eventId` and `createdAt` instead of `id` and `created`. Subscribe to `session.execution.completed` instead of `session.execution.succeeded`, and to `environment.added` and `environment.removed` instead of `machine.*`. Match those two by `environmentId`: `environment.added` has no `target` and `environment.removed` has no `name`. `session.linked` and `session.unlinked` carry `from` and `to` references; `routing` is gone from session events.
- Import `Session` from `@vibest/plugin` and use `Session.Info` and `Session.SendInput` instead of `SessionInfo` and `SessionSend`. Session states and outcomes changed as above. Define exactly one of `effect` and `setup`.
- `session.hook("start.before")` runs only for new sessions, not on a reopen or handoff. It cannot override `--harness`, `--provider` or `--model`, and changing the harness clears provider and model unless you set them too.
- `agent.hook("experimental.choose.before")` starts with `defaultVibestAgent` for a session opened with `vibest`, and does not run when the agent was picked or passed with `--agent`. `experimental.session.status` no longer returns `unseen_turn` or `finishedTurns`, and adds the statuses `done` and `error`. See the [plugin reference](https://github.com/vibest-dev/vibest/blob/3bad739962ae62548ef665cfbd3f73adcde3ebd8/packages/plugin/README.md).

**HTTP and CodeMode clients**

- Regenerate clients from the [OpenAPI document](https://github.com/vibest-dev/vibest/blob/3bad739962ae62548ef665cfbd3f73adcde3ebd8/packages/protocol/openapi.json) (protocol 75, generation 44). `/api/machine` routes and `machine.*` operations are now `/api/environment` and `environment.*`, also in `codemode.vibest` allowlists; errors named `Machine…` are `Environment…`. `experimental.machine.load` is `experimental.environment.load`: name the environment in the header below, not in the `machine` query parameter.
- Send the header `vibest-environment-id: <uuid>` instead of `vibest-machine: <name>`, and `environmentId` instead of `machine` in the body of `session.run`, which refuses that header. Send `vibest-directory` as plain UTF-8, not percent-encoded.
- `session.seen` is gone: keep read state in your client. Replace `session.list` with `issueId` by `issue.get`. `experimental.codemode.execute`, `experimental.agent.restart` and `debug.heapDump` run only on the environment you call. `vibest api` no longer offers `hook.*`, `inbox.*`, `session.attach` and `session.claim`: call their HTTP routes instead.
- Each event has an `environmentId`, and `machine.updated` is now `environment.updated`. Skip event types you do not know: the stream adds attention, automation, runtime and transcript events.
- New: `experimental.session.transcript` reads a Claude or agy conversation, and `fs.*` and `vcs.*` read files and changes.

## 0.0.3 and earlier

### Breaking changes

- **Harness definitions declare `delivery`** (plugin authors): the optional `inbox?: "subscribe" | "poll"` is replaced
  by a required `delivery: "typed" | "pull"`. `pull`: the harness's own integration fetches its inbox (how is its own
  business); `typed`: vibestd types each message into its terminal through the runtime. A definition without it no
  longer type-checks, and nothing is inferred from a missing field. Migrate `inbox: "poll"` or `inbox: "subscribe"` to
  `delivery: "pull"`, and add `delivery: "typed"` to a definition that had no `inbox`. Behaviour does not change.

- **Moving a project is only an explicit command** (users; RPC clients of `Project.Open`): `vibest` in a checkout with
  no project is always a new project; it no longer looks for a project of the same git remote whose directory is gone,
  and no longer asks `The project moved from X to here, move it? [Y/n]`. `Project.Open` has no `move` payload and no
  `moved` or `candidates` result, `ProjectMoved` is no longer an RPC error and `moveCandidates` is gone. To move a
  project run `vibest project move <old-directory>` inside the repository at its new place (new RPC `Project.Move`,
  user only): the project keeps its id, memories and sessions; it is refused when no project is recorded at the old
  directory, a project is already recorded here, or the old directory still exists. `PROTOCOL` is now 11: a vibest
  and a vibestd of different protocols refuse each other, so run `vibest update` after upgrading.
- **Agent hooks change the event instead of returning a decision** (plugin authors): `agent.hook("start.before" | "fail", callback)`
  callbacks return nothing (`Effect<void, …>`, Promise `void`) and assign to the event (their own deep copy of it): `start.before` events have
  mutable `prompt`, `harness`, `provider`, `model`, `machine` and `runtime`; `fail` events have a mutable `move`.
  `AgentRoute` and `AgentResults` are gone. Each callback works on its own deep copy and the host copies the changed fields
  back (deep-copied again) only when it succeeded within its 5 s deadline, so a timeout or failure changes nothing. Migrate
  `Effect.succeed({ harness: "pi" })` to `Effect.sync(() => { event.harness = "pi" })` and a returned move to
  `event.move = { harness, … }`. Machine hooks still return notes.
- **A start while plugins are still loading is refused** (users; RPC clients of `Spawn`, `Launch`,
  `Project.StartEntry` and `Peer.Spawn`): `agent.start.before` and `agent.fail` wait up to 10 s for plugin
  activation and then fail with `PluginsNotActive`, naming the plugins still loading, instead of running with only
  the plugins already active. Retry once `vibest plugins` shows them active. `vibest plugins` no longer waits
  for activation; it lists the plugins that are active when it is called.
- **Plugin API members without a caller removed** (plugin authors): `context.runtime.reload` and `context.harness.reload` (`Definitions.reload` of the Promise entry) are gone; the editors of `agent.transform`, `runtime.transform` and `harness.transform` no longer have `list`, `get` and `remove`, the agent and runtime editors no longer have `update` (the editors are `add`, plus `update` on the harness editor; a registration's `dispose` removes what a transform added); `Fact`, `FactOf` and `FactType` are no longer re-exported from either entry (import them from `@vibest/schema/event`); `Harness.LaunchInput` is no longer exported (use `Parameters<HarnessDefinition["launchArgs"]>[0]`). `@vibest/plugin/testing` no longer re-exports `RuntimeDefinition` (import it from `@vibest/plugin/effect` as `Runtime.RuntimeDefinition`) and no longer exports `ContractError`, `ContractFailure` and `ContractOptions`. No longer exported from the entries: `AgentContext`, `MachineRuntime`, `MachineRuntimeThere`, `StartupPane`, `HarnessEvent`, `CallerValues`, `CaptureOptions`, `SubscriptionDomain` (Effect) and `Cleanup`, `Definitions` (Promise). They return when a caller needs them.
- **Plugin entry points split into Promise and Effect** (plugin authors): `@vibest/plugin` is now the Promise API only
  (`Plugin.define({ id, setup })`, a Promise `Context`) and `@vibest/plugin/effect` is the Effect API
  (`Plugin.define({ id, effect })`, `Context`, `Hooks`, `Registration`, `Transform`, `Runtime`, `Harness`, `capture`,
  `reconnectSchedule`). `Plugin.define` takes one shape per entry; `Plugin.Plugin` is no longer a union and
  `Plugin.effectOf` is gone (the host picks the form itself; `@vibest/plugin/promise/adapter` exports the Promise adapter `fromPromise`). `PromiseContext`, `PromiseRegistration` and `PromiseDefinitions`
  are now `Plugin.Context`, `Registration` and `Definitions` of the Promise entry. `Subscription`, `SubscriptionAccount` and `SubscriptionLimit` are no longer exported from either entry: import them from `@vibest/schema/subscription`. `@vibest/plugin/testing` `machineHooks` accepts only Effect plugins (a Promise plugin throws `TypeError: plugin.effect is not a function`); migrate `machineHooks(plugin)` to `machineHooks({ id: plugin.id, effect: fromPromise(plugin) })` with `fromPromise` from `@vibest/plugin/promise/adapter`. Migrate: an Effect plugin changes
  `from "@vibest/plugin"` to `from "@vibest/plugin/effect"`; a Promise plugin keeps its import.
- **`Send` takes a UUID `request`** (RPC clients): the optional `request` field of `Send` must be a v4 UUID and any
  other value is refused when the request is decoded. A retried `Send` with the same `request` reaches another
  machine once. Send a fresh `crypto.randomUUID()` per message and reuse it only when retrying that message.
- **`vibest ls` git when a worktree is missing** (scripts reading session JSON): a missing worktree used to give
  `git: null`, and the list did not fail. That row now has a `git` object with `unknown` set (`git cannot read it`
  when the folder is gone; the error text when inspection throws). Check `unknown` before reading `saved`: `saved` is
  false, which is not unsaved work. A readable session's `git` has no `unknown`. A thrown inspection no longer fails
  the whole list; the other rows stay as they were.
- **`SubscriptionSnapshot` is `Subscription`** (plugin authors): `@vibest/plugin` no longer declares its own subscription types; `SubscriptionAccount` and `SubscriptionLimit` keep their names and `SubscriptionSnapshot` (the `subscriptions` of the agent hook context) is now `Subscription`, all re-exported from `@vibest/schema/subscription`.
- **Starting and stopping the entry session is user-only** (RPC clients, agents): `Launch`, `Project.StartEntry`,
  `Project.EntrySession` and `Project.StopEntry` refuse a session calling them, including the entry session itself.
  Ask the user to run these operations from a terminal that carries no agent session.
- **The read model is projection version 8** (anyone upgrading or reading `vibest.db`): `outbox` gains `recipient` so a
  message whose creator has ended reaches the nearest living creator, including on another machine. vibestd rebuilds
  the projection from a compatible event log on first start after upgrading; no manual step is needed for that rebuild.
  Databases with an older event-log shape are refused as described below.
- **`vibest run --peer` is `--share`** (agents and scripts that start a session in another session's worktree): the flag,
  the `Spawn` field `peer` and its refusal text are renamed; `peer` now names only another machine's vibestd.
- **Cursor is a plugin, claude is the default harness** (users of Cursor, and anyone relying on "no harness to
  inherit"): vibest comes with the Claude and Pi integrations only. To use Cursor add the
  folder `harnesses/cursor` of the install directory to `plugins` in `~/.vibest/vibest.json`; until then `--harness
  cursor` fails saying no plugin provides it, and a Cursor session cannot resume or restart. The first bare `vibest` in a project with no `--harness` and no plugin choosing now starts Claude when
  Claude is available. To choose differently write `"-vibest.harness-default"` in
  `plugins` and pick the harness in a plugin of your own.
- **`-<id>` removes builtin plugins** (plugin authors): an entry such as `"-vibest.runtime-choice"` now removes the builtin with
  that exact id; `"-*"` and `"-prefix.*"` still match only user plugins. Builtins are kept or removed from the config
  text at every activation, so un-removing one takes effect on the next reload without restarting vibestd.
- **Sessions run as agent definitions; no session is "main"** (users, plugin authors, anyone reading `vibest.db` or
  `vibest ls`): a definition (`{ id, description, system, guard? }`, registered by a plugin with `agent.transform`)
  decides a session's system prompt and its extra guard rules; the built-in ones are `coordinator` (what bare `vibest`
  opens as the entry session; it has no tool allowlist or MCP restriction any more, and file edits outside the project
  folder are refused by its guard) and `general` (what `vibest run` starts; `vibest run --agent <id>` picks another, and an
  unknown id is refused before any worktree or pane is made). `main` is gone as an agent value; the `start.before` field
  `agentType` is renamed `agent`; `VIBEST_AGENT` and the `vibest-agent` header are removed (the session id is the
  identity); `GuardCall.session` loses `workingDirectory` and `vibest`. Every session can run `vibest run`, `ls`,
  `project info` and the other agent commands; sends and management follow the creator rules below. Sessions started
  by a session record it as their parent. `vibest update` is for the user only. The Pi entry session appends the system
  prompt, every Claude session starts with all of Bash pre-approved (the coordinator had this before; subagents had
  only `vibest send`; permission rules the user sets to ask still apply), Cursor can run `coordinator` (its definition
  and session facts arrive in its first input), and the Pi extension serves every vibest session.
- **Messages carry who they are from; notices, ownership and sends fall back to the nearest living creator, not
  automatically to the entry session** (agents, users reading `vibest.db`, plugin authors): a message from a session
  reaches its reader wrapped in `<vibest-agent-message>` with the sender's id and title (this includes the task the session that started it gave it, and
  `vibest send` from a session); a notice from vibestd, and the instruction to continue after a restart, are wrapped in
  `<vibest-message>`; text with no wrapper is the user's. The system prompt holds the definition's text, then the session
  facts (who started it, which working directory it has, what the wrappers mean), then a snapshot of `preferences.md`
  and the memory index. A session may interrupt, peek at or remove only sessions for which it is the nearest living
  creator. When a session's direct creator has ended, its notices, its sends to that creator and the right to manage it
  pass to the nearest creator above that is still running; with none, the user reads it with `vibest ls` and
  `vibest result` and nothing is delivered. A session may address sends only to its direct creator and direct children;
  sending to the entry session is no longer allowed to every session. A session started by another machine uses
  that machine's own harness choice (explicit flags, its plugins, its default), not the entry session's, and a harness
  that cannot run is refused with the list of harnesses the machine can run. A new session opens its pane beside its
  creator's. A session is not archived by `--archive-on-idle` while a session it started is running, and a session that
  has ended cannot start another. After `vibest update` each restarted session gets its own continue notice (the entry
  session no longer gets a project summary) and restarts are no longer ordered subagents first.
- **Pull or type depends only on the harness; the entry session is an ordinary session** (anyone reading
  `vibest.db` or `vibest ls`, harness integration and plugin authors): a harness that declares `inbox` (Claude, Pi)
  takes its next batch with `Inbox.Take` / `/inbox/take` when it is idle, for the entry session and spawned sessions
  alike; any other harness (Cursor) is typed into. vibestd does not hand out the next batch while an execution is open.
  A pulled batch is `delivered` and attached to its execution when it is taken, and the integration reports the
  execution accepted when the batch reaches the model; `/inbox/ack`, `Inbox.Ack`, the poll leases and the away timer
  are gone, `Inbox.Subscribe` only wakes the session, and its access level is `session`. Entry executions are recorded
  like any other (an entry execution can be judged `lost`), and `vibest ls` shows the entry as an ordinary row. A
  session with no creator (the entry session) does not switch harness on a usage limit. When Claude refuses the
  plugin's submit of a taken batch (it does after an Esc until someone types), the plugin reports the refusal for that
  execution and vibestd types the same batch into the pane, so the execution stays one and the batch is delivered once.
  A pulled batch is accepted only when the harness reports it (never from the runtime's working or blocked state), so a
  batch the harness never accepts ends `not_started` after the confirmation timeout whatever state the runtime
  reports. The fallback types only a batch this vibestd process itself handed over, once; a batch taken by an earlier
  vibestd is never typed, and ends `not_started` and fails its message with a notice after the confirmation timeout.
- **`vibest run` runs only inside a session** (users, scripts): a `vibest run` in a plain terminal is refused with a
  pointer to bare `vibest`, which opens a session. Every session `vibest run` starts, here or on another machine, records
  the session that ran it as its creator; `NoCallingSession` is the new error. Any session, not only the entry
  session, can now run `vibest run`.
- **An execution opens when its input is sent and is accepted once the harness takes it up** (anyone reading
  `vibest.db`, harness and runtime plugin authors): a send that never sees the harness ready leaves no execution (no
  `not_started` row); the catalog adds `execution.accepted` and an optional `failure.kind` (`limit`) on
  `execution.ended`, and the read model adds `execution.accepted_at` and `execution.failure_kind`.
  An execution end reported before its execution was accepted is ignored. vibestd starts each harness with
  `VIBEST_PROCESS` (its process id), integrations send it as the `vibest-process` header, and `Session.Ready` answers
  `{ process }`; an execution start or end from an earlier process of the session is dropped. A usage-limit move
  vibestd stopped part way through is finished by the next check, and sessions ended at a limit are checked at start.
  An older vibest cannot read a log that holds `execution.accepted`.
- **The coordinator and main-agent names become entry** (RPC clients, `vibest` JSON readers, harness integration
  authors): the project's entry session is what `vibest` opens in a terminal. RPCs `Project.CoordinatorSession`,
  `Project.StartMain`, `Project.MainPlace`, `Project.FocusCoordinator`, `Project.RunningCoordinator` and
  `Project.StopCoordinator` are `Project.EntrySession`, `Project.StartEntry`, `Project.EntryPlace`,
  `Project.FocusEntry`, `Project.RunningEntry` and `Project.StopEntry`; `CoordinatorSessionReady` is gone, the
  integration reports the conversation with `Session.Ready` and a new optional `conversation` `{ harness, id }`
  (ignored when `harness` is not the session's). The `Coordinator` caller shape is `Session`, like every other session.
  `Project.StartEntry` takes an optional `harness` and includes `LaunchFailed` in its error union. The entry session's
  `name` in `vibest ls` JSON is `entry` (was `main`), and errors that named the coordinator for the project's entry session
  say "entry session". The herdr action
  `open-main` is `open-entry` (rebind a key set to `vibest.open-main`), the runtime `present` info key `mainSession`
  is `entrySession`, and CLI help and errors say "entry session" where they said "main agent". A session whose agent
  is named `entry` is an ordinary session: the entry session is the one the project records.
- **Another machine's vibestd is told who made a call** (anyone running vibest on two machines, and RPC clients): a
  call forwarded as `<machine>/<id>` carries the header `vibest-peer-by` (`user` or the calling session's id), and the
  other vibestd refuses a forwarded call without it. Creator-based send and management permissions also apply on the
  other machine, and what a session sends is signed with its id. `Peer.Spawn` is run only by a session (`parent` and
  `reportTo` are no longer fields; the session in `vibest-peer-by` is the creator), so `vibest run --machine` outside a
  session is refused. What a session
  on the other machine sends to its creator arrives as a message (`<vibest-agent-message>` naming `<machine>/<id>`), not as a
  notice; `Peer.Outbox` items and the read model's `outbox.kind` distinguish `send` from `notice` (instead of `result`
  or `notice`).
- **Handoff database copies** (users): a handing-over vibestd no longer writes `vibest.db.before-<version>` (a copy of
  `vibest.db` and its `-wal`). Copies already in the home are left where they are. Copy the database yourself before
  `vibest update` if you want one.
- **The event log is per aggregate** (everyone upgrading, and anyone reading `vibest.db`): every fact belongs to one
  aggregate (a session, a project, or the file's ledger in `meta.ledger`) and is numbered within it; `event` has
  `position`, `aggregate`, `seq`, `at`, `type`, `data` and no `project_id` or `session_id`. The catalog is version 2:
  `turn.started`/`turn.ended` are `execution.started`/`execution.ended` (`turn` → `execution`, `status` → `outcome`),
  `turn.reported` is gone, `session.created` has `project` and `agent` (was `role`) and no `archiveOnCompletion` or
  `reportTo`, `origin.reportTo` is `origin.session`, `inbox.queued` has no `turn`, `inbox.moved` has `execution`,
  inbox kinds are `task`, `send` and `notice` only, `outbox.queued` names its `session` and has an optional `kind`
  (`send` or `notice`, `notice` when absent) and optional `recipient`, and `peer.seen` has no `callsMe`. The read model
  has table `execution` (`outcome`, `reply`) instead of `turn` (`status`, `answer`), `session.agent` instead of `role`,
  `session.origin_session` instead of `origin_report_to`, and no `session.turn_id` (a session's latest execution is its
  highest `execution.id`). `session.report_to_session_id`, `session.origin_parent`, `session.seq`, `project.seq`,
  `session.archive_on_completion` / `archive_on_idle`, `process.resume`, `process.ready_seq`, `inbox.queued_at`,
  `inbox.seq`, `inbox.result_turn_id`, `turn.report_seq` and `peer.calls_me` are gone. `process.conversation` starts as
  the conversation the process resumes. `process`, `execution` and `inbox` are keyed by `(session_id, id)`, with
  `inbox.session_id` (the recipient, never null) instead of `recipient_session_id` and `inbox.execution_id` instead of
  `turn_id` (a task with no `execution_id` was never handed over). `session.created` has no `origin.parent`.
  vibestd and `vibest daemon import-check` refuse a database in the old shape as one from an older vibest and change
  nothing in it; there is no automatic conversion. Migrate: with vibestd stopped, move `vibest.db` aside with its
  `-wal` and `-shm` files to start empty (the message gives the command).
- **turn is execution, and an execution's answer or result is its reply** (protocol 10: scripts reading CLI JSON,
  RPC clients, harness and runtime plugin authors): session rows in `vibest ls`, `vibest result` and Watch have
  `executionState` instead of `turnState`; `vibest result` (RPC `Get`) has `reply` instead of `result` / `answer`, and its
  `turn` is `execution`; a Watch session's `turn` is `finished`, and `Session.Seen` takes `{ id, finished }`. The
  RPC `TurnEnd` is `ExecutionEnd`, the hook route `/hooks/<harness>/turn-end` is `/hooks/<harness>/execution-end`,
  and the Claude plugin's end event is `ExecutionComplete`. A `HarnessDefinition` has `executionEnd` (returning
  `{ end }`, was `turnEnd` returning `{ result }`) and `replyField` (was `resultField`); a runtime's `Seen` has
  `finished` (was `turn`) and `see(terminal, finished)`; `agent.fail` gets the limited execution's `input` (was
  `turn`). Migrate: rename the fields; a vibest of another protocol is refused, so update every vibest together
  (`vibest update`, or `vibest daemon restart` after installing). The contract snapshot is regenerated.
- **`vibest run --archive-on-idle`** (users): the flag is no longer stored. A session started with it is still
  archived when it is idle after a completed execution, but only by the vibestd that started it: after a vibestd restart
  or `vibest update` it stays until archived by hand.
- **Execution ends** (anyone reading `vibest.db`, and anyone counting executions): an accepted execution's end is
  written at once as `execution.ended`, carrying its `reply` and any changed `conversation`, with no separate report
  fact. A usage limit ends its execution `failed` and the next harness gets the input in a new execution, so a limit
  move is two executions instead of one. A reply that arrives after vibestd gave an execution up as `lost` is an
  execution of its own. An execution stopped in its terminal (Esc) is `interrupted`, with no failure and no notice,
  like `vibest interrupt`.
- **Machine hooks return their notes** (plugin authors): `machine.connect`/`machine.remove` callbacks return their
  notes instead of pushing to `event.notes`; `MachineEvent` has no `notes`, and `@vibest/plugin/testing`
  `machineHooks().fire` takes an event without `notes`. Migrate `e.notes.push(n)` to `return [n]`.
- **Promise plugins** (plugin authors): a plugin may be `Plugin.define({ id, setup })` from `@vibest/plugin` instead of `{ id, effect }` from `@vibest/plugin/effect`:
  `setup` gets a context of Promises (hook callbacks return a value or a Promise and refuse by throwing
  `AgentRefused`, `event.subscribe` is an `AsyncIterable`) and may return a cleanup that runs when the plugin unloads.
- **Agent messaging** (users, plugin authors, anyone calling the RPC): an execution that ends normally or is
  interrupted sends nothing. Agents send what they decide to with `vibest send <id> -- '<message>'`, subject to the
  creator-routing rules above; `vibest ls` shows state and `vibest result <id>` reads the last reply. vibest sends
  notices only for what an agent cannot say: its harness exited, its execution ended in an error, it never started,
  it waits on a permission, or a message to it was not delivered. `vibest report`, the RPC `Report`,
  `SessionStatusInfo.result` and the `<agent-result>` message are removed. Migrate: replace `vibest report` with
  `vibest send` and use the renamed reply fields above.
- **The database** (users, and anyone reading `vibest.db`): vibestd stores an append-only log of facts and a read model
  projected from it, and applies schema migrations recorded in a `migration` table when it opens the file. It refuses
  a database in the pre-ledger shape (`SchemaMismatch`, the file unchanged): there is no automatic conversion; move it
  aside with its `-wal` and `-shm` files while vibestd is stopped to start empty. An older vibest cannot open the new
  file. Tools that read the tables directly must read the new ones (`docs/design/schema.md`): `process`, `execution` and the
  `event` log with the new fact types replace the old `event` rows (`process.start`, `turn.end`, `inbox.status`, …),
  and sessions have no `machine` column. `vibest daemon
  import-check` now replays the log and fails when the read model differs from the replay.
- **Runtime plugins** (plugin authors): plugins use `{ id, effect }` or `{ id, setup }`. `caller` moves from the plugin
  into the runtime definition, the runtime's `kind` is renamed `id`, and `context.runtime.register(runtime)` is replaced by
  `context.runtime.transform((editor) => editor.add(definition))`. The `Runtime` type is now `RuntimeDefinition`, and
  `RuntimeCaller` has no `kind` (the definition's `id` names it). An unchanged runtime plugin fails its setup and shows
  `failed` in `vibest plugins`. Migrate:

  ```ts
  export default Plugin.define({
    id: "my-runtime",
    effect: (ctx) =>
      ctx.runtime
        .transform((editor) =>
          editor.add({
            ...runtime,
            id: "mine",
            caller: { env: ["MINE_TERM"], terminal: (env) => Effect.succeed(env.MINE_TERM) },
          }),
        )
        .pipe(Effect.asVoid),
  })
  ```

- **Hook plugins** (plugin authors): `context.agent.hook` returns a `Registration` (`{ dispose }`) instead of `void`. A
  plugin that ignores the return value keeps working unchanged. `context.machine.hook` does the same and takes
  `{ runtime }`: a hook scoped to a runtime runs only when that runtime is the one being connected or repaired (an
  unscoped hook runs every time), replacing the old "only the plugin that registered the runtime" rule; `link` and
  `locate` are members of the runtime definition. A harness name in a plugin's own code is a plain
  `string` now, not a union of `pi`, `claude` and `cursor`.
- **`vibest run --machine` with herdr** (users): the agent opens in herdr's default session `default` on that machine
  (where its user's herdr TUI usually is), no longer in the session `vibest` or the one vibestd there was started in;
  vibestd starts that session when it is not running. A runtime's `open` gets `remote: true` for such an agent.
- **Runtime `locate`** (plugin authors): its second argument is a `ReadonlyMap` from session id to the terminal id the
  other machine reported for it, instead of an array of session ids, so a runtime can build its local id without
  asking the other machine. Migrate: read the session ids with `sessions.keys()` and the size with `sessions.size`.
- **`vibest run auto` is removed** (users, scripts, skills): for a local session, leave the harness out to inherit the
  calling session's harness, provider and model (`vibest run -- <prompt>`); name one to switch. Later bare `vibest`
  starts reuse the entry session's last harness. First starts and remote starts use the harness-choice rules above.
- **No quota-based harness choice** (users): the builtin `harness-choice` plugin and `@vibest/plugin-harness-choice`
  are removed. A named harness whose subscription is limited now starts and fails its execution when the limit hits; it is
  no longer refused or rerouted. A plugin on `agent.start.before` may still route by the subscriptions in the event.
- **`Harnesses.List`** (RPC clients, scripts reading it): takes an optional `{ provider }` and each row gains `binary`.
  The Ping capability `harnesses` is removed; the method is part of the protocol. New RPC `Integration.Guard`. Harness
  ids in every RPC are plain strings.

### Added

- Harness definitions take `readyOnStart: "integration"` (plugin authors): a process that starts a new conversation
  waits for the integration's ready report even when its `ready` is `runtime`. Cursor uses it, so on herdr its first
  task is no longer typed before cursor-agent has drawn its input box.
- A Cursor entry session takes queued messages: an entry session is skipped by typed delivery only when its harness
  pulls its own inbox (Pi, Claude), not when its harness reports its execution ends.
- Harness definitions take `clearKeys` (plugin authors): vibestd sends them right before each message it types, so the
  input box is empty first, whatever it held. Cursor's are `ctrl+u`: a draft left in a Cursor session's box, or a
  prompt Cursor drew back after an interrupt, is cleared when the next message is typed.
- A harness report of activity with no prompt text (Cursor's thought and tool reports) opens an execution with no input
  when none is open, on herdr-core too, so a message sent while a prompt the user typed in a Cursor pane is at work
  waits for its response instead of being typed in.
- `vibest harness ls --machine <name>` lists the harnesses of another machine, asked of that machine each time.
- **Antigravity (`agy`) is a harness plugin**: add the folder `harnesses/agy` of the install directory to `plugins` in
  `~/.vibest/vibest.json`. vibest adds that folder with `agy --add-dir`, and agy loads its workspace plugin: hooks report
  the conversation, the execution start and its end (no reply text: agy's `Stop` carries none), and vibest's guard checks
  agy's tool calls. vibest writes nothing to the terminal for agy. For plugin authors,
  `HarnessDefinition.subscription` is now called with the definition's `binary` as its second argument.
- Harness definitions take `guardCall(event)` (plugin authors): it turns a harness's own pre-tool event into the shape
  vibest's guard reads (`tool_name`, `tool_input`, `cwd`); `undefined` lets a tool the guard has no rule for through.
  agy uses it.
- Harness definitions take `firstInput(text)` (plugin authors): a starting process (a new session, or a resume of an
  exited one with queued messages, or a usage-limit move) gets its first message as these launch arguments instead of typed text, and the
  harness's report of it accepts the execution. agy uses `--prompt-interactive`, so agy runs on herdr-core, which has
  no state for it.

### Changed

- Entry sessions get `VIBEST_PROCESS` like every session vibestd opens a terminal for, and an entry session restarted
  in place gets the new process's. Before, an entry session had none, so agy's reports after a new conversation in
  the same entry session (the harness switched away and back, or a conversation that cannot be resumed) were dropped.
- Cursor sessions start with `--force`: Cursor no longer asks "Run this command?" before a shell call in a session
  vibest started, whatever approval mode the user set for Cursor; vibest's guard still refuses what vibest forbids
  (herdr, another project's folder).
- vibestd writes `vibestd.log` itself. A foreground vibestd prints that path, then its standard output and error are the file. When the file is over 10 MiB, the process that takes the start lock keeps the last 5 MiB, from the next line, and does not trim again until the next start. A start that finds vibestd already running does not trim.
- The entry session's row in `vibest ls` (and `--json`) now shows the git state of its directory and the repository
  root git reports for it, like any session working in that directory; it used to show no git state and its directory
  as the repository root.
- vibestd stops within 10 seconds (plus a 1.5 s log flush) when asked to stop by SIGTERM, SIGINT, a terminal hangup or
  `vibest daemon restart`, even if a layer such as a plugin teardown never finishes: it logs and prints the layers
  still releasing, with how long each has been, and exits; a second signal exits at once. The start and readiness waits
  of `vibest daemon` and `vibest daemon restart` grew from 10 s to 21.5 s so a replacement outlasts that deadline.
