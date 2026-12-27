# A walk through the desktop client in a real window on a hosted Mac

Only for the branches `walk/desktop-sidebar` and `walk/desktop-package` (the app of main); they are never merged. A push runs it:

1. `ref` names the branch or commit whose client is walked. When a Vibest.app of it was built before, that one is taken, otherwise
   it is built.
2. The client starts on a display of 1440 x 900 points at 2x, with a home of its own and the made-up projects of `data.py`.
3. `steps.json` is walked in the light theme and then in the dark one, with the mouse and the keyboard of the system.
4. On a second Mac `steps-restart.json` is walked with the vibest of the release that `vibest` names, a herdr-core and
   sessions of Pi, whose model is made up (`real.ts`): there the client keeps what it saves. `state.json`, when there is one, is
   what an earlier client saved.

The artifacts `walk` and `restart` have a video of the window, a picture and the tree after each step, and `results.txt`.

A step:

- `name`: also the name of its picture.
- `events`: as in a played script of `packages/desktop`: `tap`, `double-click`, `secondary-click`, `drag` (`dx`, `dy`, or
  `to`: a key), `down`, `move`, `up`, `wheel` (`dy`), `type` (`text`), `key` (`name`, with `cmd`, `shift`, `alt`, `ctrl`),
  `wait` (`s`). A place is a `key`, with `at`: [part of its width, of its height] when it is not the middle, or `x` and `y` in
  points of the window. With `*` at its end a key is the beginning of one, and the first such element is taken.
  `{ "type": "reopen" }` quits the client with ⌘Q and opens it again; only with the real vibestd is anything kept.
- Names in keys and in `expect`: `{Fix the retry test}` stands for the agent with this title, `{dev server}` and `{shell}` for the
  two terminals (`python3 data.py names` prints all). In `steps-restart.json`: `{shop 1}` to `{shop 3}`, `{docs 1}`, `{docs 2}` and
  `{notes 1}`; `{shop 1}` has a conversation, and `{docs 2}` asked `{question}` and was stopped. A project is `github.com/me/shop` in both.
- `expect`: what has to be true of the tree afterwards, for `jq`.
- `lights`: keys of elements whose middle has to be at the height of the three window buttons, within half a point.
- `answers`, `after`: what vibestd answers to a click and what then changes, as in a played script.
