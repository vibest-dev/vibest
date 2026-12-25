---
name: operate-desktop
description: Do a task in the running Vibest desktop client (packages/desktop) as a person would, from the command line and without a screen, and report what was wrong. Use when asked to try, operate or check the desktop client, or a change to it, by hand.
---

# Operate the desktop client

You get a task in plain words, such as "start an agent on the second issue and answer it". You look at the window, decide,
click or type, and look again. Nothing is written beforehand: a script in `packages/desktop/*/*/scripts` proves that a step
still works, you find out whether a person gets there. Do not read the client's code before the report is written.

## 1. Bring it up

From the checkout to be tried, uncommitted changes included (the machine is Linux, 4 processors; about a minute):

```sh
bash packages/desktop/scripts/operate.sh up
```

The client runs there against a vibestd and a herdr-core of its own, with the projects `shop` and `docs`, issues in every
status, and a Pi whose model is made up. No sign-in, key or file of a person goes there. One machine at a time, a new one for
every check. The last line it prints has the machine's id; define these two here:

```sh
on() { daytona-v0 exec <id> -- ". ~/op; $1"; }
pic() { on "rune inspect snap --socket \$S $1.png > /dev/null && optipng -quiet -o1 $1.png && base64 -w0 $1.png" | base64 -d > "$1.png"; }
```

`~/op` sets `S`, the socket, and has `client`, which opens the window (again, after a quit; `client --theme light`), and
`slot <folder> <command>`, which runs `vibest`, `hc` or `git` where the client's own servers are.

A call of `on` takes one to two seconds, whatever it does: put the click, the wait and the next look into one.

The machine comes from the Daytona snapshot `vibest-desktop`, in which everything is compiled; `up` compiles only what this
checkout has changed. Build the snapshot again when `up` needs more than three minutes, or when one of these changes: Rust,
Zig, the revision of Rune or of `vendor/ghostty`, herdr-core, Pi, `mise.toml`. Delete the old one with
`daytona-v0 snapshot delete vibest-desktop`; `packages/desktop/scripts/Dockerfile.desktop` begins with the commands that build
the new one, a quarter of an hour.

On a Mac the same commands work on the real window: start the client with `--inspect-socket <path>`, without
`--realtime`, and leave out `on`.

## 2. Look, act, look again

Look at the page as text first; it has the keys, names, values, states and places of all that a person can use:

```sh
on 'rune inspect tree --socket $S --compact' | jq -r '.tree.accessibility | recurse(.children[]?)
  | [.role, .key, .name, .value, (.states // [] | join(" ")), (.bounds | map(round) | join(","))] | map(. // "") | @tsv'
```

Then act, and take a picture of every step you report. Open the picture and look at it: the text does not say that
something is cut off, covered, too pale or in the wrong place.

```sh
on 'rune inspect input --socket $S --compact '"'"'[{"type":"tap","key":"toggle-sidebar"}]'"'"'; rune inspect wait --socket $S --idle'
pic 01-sidebar-hidden
```

- Events: `tap`, `double-click`, `secondary-click`, `move` and `drag` at a `key` or at `x`, `y` (points of the window,
  half the pixels of the picture); `drag` with `dx`, `dy`; `wheel` with `x`, `y`, `dy` or `dx`, where a positive
  number goes back up or to the left; `type` with `text`; `key` with `name` (`Enter`, `Escape`, `Tab`, `Left`, `b`). `t` is
  the second at which an event comes, but nothing really waits: for a wait send a second `input` after a `sleep`.
- Send a text and the Enter after it as two inputs.
- The client has no shortcuts of its own. The menu bar is not to be seen here; click an item by the name of its command:
  `{"menu":"panel.toggle"}`. `MENUS` in `packages/desktop/apps/desktop/src/menu_bar.rs` lists them, and an item that is grey
  is refused.
- ⌘ is `"logo": true` in terminals. `"cmd": true` is Ctrl on Linux: ⌃D in a terminal, and selecting all in a text field. A
  click with ⌘, on a link in a terminal for one, needs the key held: `{"hold":"logo"}`, `move`, `tap`, `{"hold":""}`.
- `drag` at a `key` begins in its middle. Where two edges cross, say `x` and `y`.
- The system's question for a folder or a file is not to be seen; answer it with `{"type":"file-dialog","path":"…"}` or
  `{"type":"file-dialog-cancel"}`.
- A list with a wrong event still does the events before it. Look before you send it again.
- To paste, put text on the clipboard and press ⌘V: `{"type":"clipboard","text":"…"}`, `{"type":"key","name":"v","logo":true}`.
- `snap` writes only below `/tmp/dg/op/work` and never over a picture that is there.
- What a terminal shows is in the picture only.
- `rune inspect` has more: `rune inspect --help`.

An agent does what the message says when the message is made with this, and answers anything else with "ok":

```sh
echo "vbe-entry-run:$(uuidgen | tr A-Z a-z):$(printf %s "vibest attention open 'Corner or Market?'" | base64)"
```

## 3. Judge

Before each step write down what a person would expect. After it, compare. It is a fault when

- nothing happened, something else happened, or it took so long that a person would click again;
- you had to guess what a control does, or could not find the way without the tree;
- the page and the truth differ: ask `slot repos/shop vibest ls`, `vibest issue ls`, `hc ls` or `git status`;
- text is cut off, covered or unreadable;
- the keyboard is not where a person would go on typing. After every step look which one is `focused`: a click on a button, a
  pane that closes and an agent that starts or ends are where it gets lost.

Do what people do every day. Do not hunt for rare cases. When a step surprises you, do it once more from the start; what
happens only once is told as that.

## 4. Only a Mac shows this

Input methods, Option as a letter or as Alt, glass and what is behind the window, the menu bar, notifications, sound,
dragging files in from another program, the real clipboard, a link that opens the browser, signs that only the system's
fonts have, and how smooth it is: here the processor draws. List what the task needed of these as not checked.

## 5. Report

- The task in one sentence, whether a person can do it, the commit, and how long it took.
- Each step: what you did, what you expected, what you saw, and its picture.
- Each fault: the steps from an open window to it, expected and seen, and the picture. Send it to whoever wrote that part.
- What was not checked, and why.

## 6. Take it down

```sh
bash packages/desktop/scripts/operate.sh down
```

It ends with the list of machines, which has to be without this one. Do this also when `up` failed.
