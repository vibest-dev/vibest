# A walk through the desktop client in a real window on a hosted Mac

Only for the branches `walk/desktop-sidebar` and `walk/desktop-package` (the app of main); they are never merged. A push runs it:

1. `ref` names the commit whose client is walked, and `run` the run of Desktop app that packages it.
2. The client starts on a display of 1440 x 900 points at 2x, with a home of its own and the made-up projects of `data.py`.
3. `steps.json` is walked in the light theme and then in the dark one, with the mouse and the keyboard of the system.
4. On a second Mac, for the sidebar only, `steps-restart.json` is walked with the vibest of the release that `vibest` names, a herdr-core and
   sessions of Pi, whose model is made up (`real.ts`): there the client keeps what it saves. `state.json` is
   what an earlier client saved. It is first opened by the client of the commit in `earlier`; the first `reopen` opens that of `ref`.

The artifacts `walk` and `restart` have a video of the window, a picture and the tree after each step, and `results.txt`.

A step:

- `name`: also the name of its picture.
- `events`: as in a played script of `packages/desktop`: `tap`, `double-click`, `secondary-click`, `drag` (`dx`, `dy`, or
  `to`: a key), `down`, `move`, `up`, `wheel` (`dy`), `type` (`text`), `key` (`name`, with `cmd`, `shift`, `alt`, `ctrl`),
  `wait` (`s`). A place is a `key`, with `at`: [part of its width, of its height] when it is not the middle, or `x` and `y` in
  points of the window. `*` in a key stands for anything, and the first such element is taken.
  `{ "type": "reopen" }` quits the client with ⌘Q and opens it again; only with the real vibestd is anything kept.
  With `theme` it is opened in that one.
  An event with `unless` is left out when that key is there, such as a tap that opens a folded project.
  In place of `key` and `to`, `words` and `to_words` name an element by its text; `to_at` is `at` for the end of a drag. With
  `last` the last such element is taken, as what lies over the page comes last. `{ "type": "copied", "text": … }` compares the
  lines of the clipboard, but for empty ones, and empties it.
- Names in keys and in `expect`: `{Fix the retry test}` stands for the agent with this title, `{dev server}` and `{shell}` for the
  two terminals (`python3 data.py names` prints all). In `steps-restart.json`: `{shop 1}` to `{shop 3}`, `{docs 1}`, `{docs 2}` and
  `{notes 1}`; `{shop 1}` has a conversation, and `{docs 2}` asked `{question}` and was stopped, so the new sidebar has it put away and `{docs 1}` as the row of its project. `{notes 1}` started
  `agent-{helper}`, the session `session:{helper}`. The model answers "How do I publish the shop?" with a block of code. A project is `github.com/me/shop` in both.
- `expect`: what has to be true of the tree afterwards, for `jq`.
- `lights`: keys of elements whose middle has to be at the height of the three window buttons, within half a point.
- `leave`, an event: rests on `row` until its card stands, then goes in one quick move `to` a key, or `out` of the window at the `left` or
  the `right`. Half a second later the card and the light of the row must be gone in the picture and in the tree.
- `rows`, an event: the rows of the sidebar, in their order, are those that `vibest ls` gives (`rows` in `world.json`); with `may_differ` they are only counted.
- `kept-rows`, an event: the rows after the start with the state of an earlier client (`walk.py` says which kinds); `kept-copy`: whether `state.before-sidebar.json` is there. `show` scrolls
  the sidebar to a key, `unfold` unfolds projects. An event with `if` is left out when that key is not there. `reopen` with `away` cuts the second computer off first.
- `walks.sh` is what is walked in the account of `owner.ts`: the clients 19507fed5 and cae2ac41f and then this one with their state, and this one alone. `check.py` checks these parts.
- `connects`, an event: the second computer, which `walk.py` cuts off before each first start, answers again.
- `moves`, an event: in three pictures of a row something small differs, as the mark of an agent at work does.
- `owner.ts` makes an account as a person has it after some weeks: 60 conversations of Pi with a made-up model in three projects on two
  computers, most of them ended. `steps-owner.json` walks it from a first start, light and dark.
- `menu`, an event: the command of that name, pressed in the menu bar.
- `steps-author.json` with `fixture-author.json`, and `steps-restart-author.json`, come from the author of the sidebar. `STEPS`, `FIXTURE`
  and `OUT` name the files of a walk; with `FRESH` there is no earlier client.
- `answers`, `after`: what vibestd answers to a click and what then changes, as in a played script.
