# vibest-herdr-app

Vibest's own interface for [herdr-app](https://herdr.dev) 0.1.18. Private: not published, not part of a release.

## What it shows

- **Projects** on the left: vibest projects from every connected machine. The same repository on several machines
  shows as one project.
- **Spaces** under them: plain herdr spaces for quick terminals.
- **Tabs** at the top: the project's conversations. A conversation keeps its tab after its agent stops; selecting it
  shows the agent's replies with a note that it stopped. Closing the last tab opens the project's start page.
- **The middle**: the conversation's terminal, its replies, or the start page where you pick a harness.
- **The right panel**: Overview, Agents, Issues, Notes, Changes and Files.

A machine that is not connected yet shows under the project list with a Connect action.

All data comes from vibest. The interface never shows vibest's raw error text.

## Look

Fonts, sizes and colours follow your herdr-app settings. Two optional themes come with it, `vibest-light` and
`vibest-dark`; pick them in Settings.

## Build, test, install

```sh
pnpm --filter vibest-herdr-app build
pnpm --filter vibest-herdr-app test
pnpm --filter vibest-herdr-app check
pnpm --filter vibest-herdr-app setup     # build and install into herdr-app
herdr-app do layout.switch --name vibest
```

Install keeps any key you already bound. `ctrl-tab` switches between the two most recent projects; `ctrl-shift-l`
switches to another layout.
