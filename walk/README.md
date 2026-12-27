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
- `menu`, an event: the command of that name, pressed in the menu bar.
- `steps-author.json` with `fixture-author.json`, and `steps-restart-author.json`, come from the author of the sidebar. `STEPS`, `FIXTURE`
  and `OUT` name the files of a walk; with `FRESH` there is no earlier client.
- `answers`, `after`: what vibestd answers to a click and what then changes, as in a played script.
