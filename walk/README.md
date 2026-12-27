# A walk through the desktop client in a real window on a hosted Mac

Only for the branch `walk/desktop-sidebar`; it is never merged. A push runs it:

1. `ref` names the branch or commit whose client is walked. When a Vibest.app of it was built before, that one is taken, otherwise
   it is built.
2. The client starts on a display of 1440 x 900 points at 2x, with a home of its own and the made-up projects of `data.py`.
3. `steps.json` is walked in the light theme and then in the dark one, with the mouse and the keyboard of the system.

The artifact `walk` has a video of the window for each theme, a picture and the tree after each step, and `results.txt`.

A step:

- `name`: also the name of its picture.
- `events`: as in a played script of `packages/desktop`: `tap`, `double-click`, `secondary-click`, `drag` (`dx`, `dy`, or
  `to`: a key), `down`, `move`, `up`, `wheel` (`dy`), `type` (`text`), `key` (`name`, with `cmd`, `shift`, `alt`, `ctrl`),
  `wait` (`s`). A place is a `key`, with `at`: [part of its width, of its height] when it is not the middle, or `x` and `y` in
  points of the window. `{Fix the retry test}` in a key stands for the agent with this title.
- `expect`: what has to be true of the tree afterwards, for `jq`.
- `lights`: keys of elements whose middle has to be at the height of the three window buttons, within half a point.
- `answers`, `after`: what vibestd answers to a click and what then changes, as in a played script.
