# Vibest desktop on Rune (`packages/desktop`)

The native client drawn with [Rune](https://github.com/anomalyco/rune). Paths below are relative to this folder, and
cargo runs here. The rules of the repository (`/.agents/rules/`) hold too.

## Layers

| Folder            | What is in it                                                                            | May use                                                                                      |
| ----------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `apps/desktop`    | the window, the command line, fonts, menus, and what puts the features together          | everything below                                                                             |
| `features/*`      | one part of the window each: its state, its view, its commands                           | `crates/*`, never another feature                                                            |
| `crates/ui`       | colours, text styles, motion, and the parts features draw with                           | `crates/kernel`, `vibest-state`, `vibest-api`                                                |
| `crates/kernel`   | what a feature registers with: slots, commands with their keys, layers over the page     | Rune                                                                                         |
| `crates/client`   | vibestd, herdr-core, git, the person's files, programs: every socket, process and thread | `crates/terminal`, `crates/kernel`, the palette of `crates/ui`, `vibest-state`, `vibest-api` |
| `crates/terminal` | a terminal without its drawing: connection, emulator, frames                             | the Ghostty bindings                                                                         |
| `vibest-state`    | what the client decides, without drawing or files, with its tests                        | `vibest-api`                                                                                 |

- What the client decides goes into `vibest-state` with a test. `vibest-api` is generated from the API document.
- Features and `crates/ui` touch no files, programs, sockets, threads or environment: a feature asks `crates/client` or
  `crates/terminal`. `clippy.toml` refuses the calls, and `deny.toml` refuses a feature that uses another one.
- What two features share goes into a crate below them. What one tells another goes through the kernel.
- Rune has one revision, in `Cargo.toml`. A member writes `rune.workspace = true`.

## A feature

A feature is a function that adds what it brings to the `Builder`; `apps/desktop` hands them all to `App::new`.

```rust
pub static TABS: Slot<Tabs> = Slot::new();

pub fn register(app: &mut Builder) {
    app.slot(&TABS)
        .command(Command::new("tab.rename", "Rename tab", rename).when(|app| app[&TABS].is_any()))
        .layer(Layer::Dialog, rename_dialog);
}
```

- Every view is `fn(&App, &mut Cx<App>) -> El` and every handler gets `&mut App`. Both reach state by its slot, as
  `app[&TABS]`. Changing a slot draws again what was drawn from it.
- What a person can have done is a command, once: the palette, the menu bar and the keys all read that table. One without
  a button is an item of the menu bar.
- The only app shortcuts are Cmd+B for the sidebar and Cmd+Shift+B for the panel. Other fixed keys are for standard
  Mac commands and terminal editing. Unbound keys and keys whose commands cannot run go to the terminal program.
- What is drawn over the page is a layer, which adds to the list that the menus of `rune_kit` also add to. A dialog has
  `El::modal` and a menu `El::on_escape`, so that Rune keeps the keyboard in it, closes it on Escape and gives the
  keyboard back.
- A click gives the keyboard to a field, a terminal or a row of a list that is walked with the arrows, and to nothing
  else. When nothing has it, the pane in front gets it: nobody has to give it back.
- `Builder::on_poll` is for what other threads sent. It answers whether it changed anything.
- What the window shows is `app[&STORE]` of `crates/client`, and the person's settings and themes are `app[&FILES]`.
  `apps/desktop/src/shell` polls both, tells what did not work, and has the look, the menu bar and `state.json`
  follow them. A feature only reads them and calls their methods.
- The first bar of a page (`shell/view.rs`) is made by the shell, which knows about the traffic lights and the hidden
  sidebar. It hands it to the feature that draws the page, which puts its own buttons in it.

## Drawing with `crates/ui`

Controls are those of `rune_kit`. `vibest_ui::look` gives them our colours and sizes, so a view sets neither.

```rust
fn view(app: &App, cx: &mut Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    row()
        .gap(INLINE_GAP)
        .child(icon_button(&icons::PLUS, "New tab", false).on_press(new_tab).build(&k).key("new-tab"))
        .child(text("Tabs").font(TEXT_SM).color(p.muted_foreground))
}
```

- `k` is what the controls of `rune_kit` are built with, and `p` has the colours of the theme by the names of `DESIGN.md`.
  Text styles and sizes are constants in `style`, times and springs in `motion`, icons in `icons`,
  and the cards of harnesses and programs in `apps`.
- Colours, sizes and text styles come from `/DESIGN.md`: change one there and run `pnpm --filter @vibest/ui design`.
- `parts` has what the kit has not: a pane, a card, the marks of agents, issues, machines and files. A `pill`, `solid` or
  `danger` is a `Button` with our look.
- A button with an icon alone has its words as a tooltip through `icon_button` or `.help(..)`.
- Something was done, or did not work: `messages::done(app, "Branch copied", tx)`, `messages::failed(app, title, why,
  tx)`. One that stays, does something when it is pressed or has buttons is a `Message` for `messages::show`.
- Before what cannot be undone: `dialog::confirm`. For a name: `dialog::rename`. To choose
  from a list by typing: `choose::choose`. A page of its own over the page is a `Layer::Sheet`.
- A menu's button is drawn in the page with `Menu::build_trigger`, and the menu itself in `Layer::Menu` with
  `Menu::build_overlay`. What scrolls goes through `k.scroll_bar(..)`.
- What floats is opaque and has one shadow, from `rune_kit::popover::raised` and the menus.

## Copied code

Most of this package is copied from OpenCode's desktop app, herdr-app and the present client.

- Copy a file when the first feature uses it, and only if `rune_kit` has nothing that does the same.
- Copy it whole in a commit of its own that names the source and its commit, and change it in the next.
- Its first lines say where it is from: `//! From OpenCode, packages/desktop/crates/opencode-ui/src/toast.rs at
  43d7c61db (MIT); changed: ...`.
- What the client does not have goes out of a copied file, with everything that served only that.
- Code of our own needs its reason in the pull request. `THIRD-PARTY-NOTICES` holds the licences.

## State

- A view is a function of the state. Handlers change the state; other threads send what they found and wake the window.
- What has phases (a drag, a menu, a connection, a request) is one enum whose variants hold what that phase needs, and
  one function `step(&mut State, Event) -> Effects`. No sets of flags that can contradict each other.
- Nothing polls. Every cache has a limit.

## Text

- The words are the present client's, letter for letter, and stand in the feature that shows them. There are no
  translations.
- Text styles and colours come from `crates/ui`. A view has no size, weight or colour of its own.
- Give letters below the line their room: a line of code is at least 1.28 times its size high, a one-line field at least
  20 points. Clip and fade long text sideways only (`clip_x`, `clip_fade_x`), not on all four sides.

## Motion

- What folds is a `col()` that goes to `.h(0.0)`, never an `el()`, inside a row that clips it (`.clip_soft(0.0)`). It has no
  `.gap()`, and the space around it is the same open, closing and closed.
- A growing list drawn in part (`.growth(..).virtual_rows(..)`) also has `.whole_rows()`.
- A header that sticks (`.sticky_top(..)`) is filled with an opaque colour.
- Switching a tab, page or project is at once: no fade and no delay.
- Another file turns like a page: the one on screen stays until all of the next can be drawn, which then stands there in
  one step (`client::preview`, `ui::motion::until_turned`). What is around it stays where it is (`client::panel_pages`).
- What moves all the time, such as a working mark, draws at most 30 times a second. So no `.dot_cycle(..)` and no
  `Spinner` of the kit: macOS moves these with every picture of the display, whatever their `fps` says.

## Drawing

- `.backdrop_blur()` only on what floats for a moment, such as a menu: a lasting one costs the window's memory and power.
- The one blur over the whole window is the veil behind an opened picture (`crates/ui/src/picture.rs`), gone with it.
- A `RetainedRegion` goes around a small part that changes often, never around something that scrolls, sticks or takes
  text.
- A view that is new or changed has a story, which shows it with made-up state. There are no tests of drawing.

A story is a name and a function that puts the `App` in the state to look at. Each crate has a list `STORIES` of them,
which `apps/desktop` gives to Rune. `cargo run -- --scene buttons --theme dark` opens one, `--list-scenes` names all, and
`bash scripts/play.sh` draws every one light and dark into `captures/`.

## Tests

Test new behaviour in `cargo test` through `vibest_kernel::testing::Window` and `apps/desktop/src/testing.rs` (`Client`).
Keep played checks (`scripts/play.sh`) for what only a picture or the real program can show, and do not rewrite existing scripts.

## Scripts

What a person can do on a page has a script beside the feature, `features/<name>/scripts/<what>.json`, which plays without a
window, on Linux too. `bash scripts/play.sh <file>` plays one; [`apps/desktop/scripts/panel.json`](apps/desktop/scripts/panel.json) is the
shortest.

```json
{
  "fixture": "../state/fixtures/focus.json",
  "events": [
    { "t": 0.1, "type": "tap", "key": "issues-search" },
    { "t": 0.3, "type": "type", "text": "tabs" },
    { "t": 0.6, "type": "key", "name": "Enter" }
  ],
  "expect": ["any(.elements[]; .key == \"issue-I-7\" and .focused)"]
}
```

- `events` are the steps of Rune's `--script`: `tap`, `drag`, `wheel`, `type`, `key`, `paste`, `ime`. `t` is in seconds. Our
  ⌘ keys are `"logo": true` on Linux, beside `ctrl`, `alt` and `shift`; `"cmd": true` is Ctrl there, as in copying
  from a field. `{ "t": 0.1, "menu": "panel.toggle" }` clicks the item of the menu bar with that command, and fails when it
  is grey. A step finds its element by its `.key(..)`, so what is clicked has a key that stays. When more than one
  has it, such as the `plus` on each line of a diff, the first is taken; `df0.n2/gutter/plus` names the line too. A key
  with a name is written `Enter`, `Escape`, `Tab`, `Left`; Rune does not know `enter`.
- `expect` are jq filters over the tree of the page one second after the last step; each has to be true. An element has
  `key`, `role`, `text`, `label`, `focused`, `itemSelected`, `expanded`, `disabled` and `rect`. `"at": 2.7` takes the tree and
  the picture at that time instead, such as 0.1 s after a tap that has to show something at once.
- `"frames": { "2.8": ["…"] }` has filters for other times of the same script, such as while a slow program (`afterMs`)
  has not answered; a tap is let go 0.08 s after its time. Each frame is drawn light and dark.
- `"stay": { "keys": ["…"], "pairs": [{ "from": 0.8, "to": 1.6, "keys": ["…"] }] }` checks that each named element
  (top-level `keys` plus the pair's `keys`) exists at `from` and keeps the same `rect` at `to` (or at the end when `to`
  is omitted).
- On every script, the runner also checks that the number of panes (`terminal-panel-*` and `panel-place-*`) never grows
  above its start (or 1). A script whose person intentionally splits panes says `"splits": "terminal"`, `"panel"`, or
  `"both"`, allowing growth on that side alone while still checking the other.
- On every script and story, Rune may have no `warnings`, such as text that runs past its box, and what a person can click
  or type into has a `.key(..)`, a role and a name: its own text, or `.label(..)` where it shows none, such as an icon
  button or a field. Tab reaches every button (`.focusable(true)` on what is not one of the kit's), where Enter and Space
  press it, and beside a terminal somebody always has the keyboard. The rows of an open menu have the same room at both ends,
  and their words begin on one line.
- `"scene": "question"` starts a script on a story instead of the window's own page. This is how a control is tried before
  a feature uses it.
- A script may have `programs`, `answers`, `after`, `core` and `terminals` of its own, which stand on top of those of
  its fixture: what git, gh and other programs write, what vibestd answers to a call, the events that a call brings, the
  terminals that herdr-core lists, and what the program in the terminal of an address wrote. An answer of herdr-core stands
  in `answers` too: `"terminal.run": { "afterMs": 500, "result": {} }`. `{ "answers": {} }` in place of an event has the
  call change what is answered from then on. What comes `after` `vibest upgrade` is what the updated vibestd answers.
- The picture and the tree are in `captures/`, and on GitHub under the run's `pictures`. A person looks at them; no
  script compares pictures.
- `restart` in a script holds the `events` after the client was quit and opened again with what it kept. `expect` is asked
  after them.
- `"settings": { "zoom": 1.5 }` in a script or its fixture stands for the person's `settings.json`, and `"state"` for the
  `state.json` that the window left before a restart.
- The package compiles on Linux for this alone. What only a Mac has is behind `cfg(target_os = "macos")` with a plain
  substitute, and is tried on a Mac: input methods, Option, glass, the menu bar, notifications, sound, the bundle.

## An agent that operates it

A script shows that something still works. That it works for a person is shown by an agent that operates the client beside
a real vibestd and herdr-core, on Linux without a screen:

```sh
VIBEST_HOME=… HC_SOCKET=… vibest-desktop --realtime --inspect-socket /tmp/desktop.sock --size 1280x800 &
rune inspect --socket /tmp/desktop.sock tree                                                    # what is on the page
rune inspect --socket /tmp/desktop.sock input '{"type":"tap","key":"issues-search"}'            # the steps of a script
rune inspect --socket /tmp/desktop.sock wait --text "No issues"
rune inspect --socket /tmp/desktop.sock snap window.png
```

- It only has the tree and the picture to go by, which is why everything has a name. A terminal's text is in the picture
  alone.
- `rune` is the tool that makes the bundle, see [README.md](README.md).
- `bash scripts/operate.sh up` brings up a machine for it, with projects, issues and a Pi in it, and `down` takes it away. The
  skill [operate-desktop](../../.agents/skills/operate-desktop/SKILL.md) says how to work there, what to judge and what to report.

## Before a pull request

- `cargo fmt` here, and `pnpm exec oxfmt` for the other files. A file of Rust has at most 800 lines.
- The job `desktop` of `.github/workflows/ci.yml` checks the rest on Linux: clippy without warnings, tests, licences and the
  scripts. A file outside this folder that the code starts to read goes on its list of paths, in the job `changes`.
- A new dependency is a line in the root `Cargo.toml` and `cargo metadata` for the lock file. After a merge conflict in
  `Cargo.lock`, take the base's and run `cargo metadata` again.
