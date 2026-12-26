# vibest phone app

Expo app for iOS and Android, built with expo-router. Connection, live state, queries and the API client come from `@vibest/app-api`, the same package the web app uses. The screens are React Native and do not use `@vibest/ui`.

It talks to the vibest HTTP API of one or several computers, each with a token of its own that expo-secure-store keeps on this phone only.

## Demo mode

Tap **Try the demo** on the Connect page, or **Show the demo** in the settings. The app then runs against an in-memory vibest (`@vibest/app-api/demo`) with three computers, one of them asleep, and agents, requests, issues and automations in every state. **Leave the demo** in the settings brings your own computers back.

`vibest://demo?to=<path>` opens a page of the demo, for example `vibest://demo?to=/settings`.

## Several computers

`Fleet` (`@vibest/app-api/fleet`) keeps one connection per computer and shows them as one state. A call goes to the computer it names; one that another computer already reaches is reached through that one while its own connection is down. What was last seen is written to the phone when the app goes to the background and shown, marked as old, until the computer answers.

## Pages

| Page                             | File                                                                                     |
| -------------------------------- | ---------------------------------------------------------------------------------------- |
| Agents (first page)              | `src/screens/home.tsx`, what goes where in `src/home.ts`                                 |
| Attention, one request           | `src/screens/attention.tsx`, `src/screens/ask.tsx`, the form in `src/attention-form.tsx` |
| Projects, one project, one issue | `src/screens/projects.tsx`, `project.tsx`, `issue.tsx`                                   |
| Automation                       | `src/screens/automation.tsx`                                                             |
| New agent                        | `src/screens/new-agent.tsx`                                                              |
| Conversation                     | `src/screens/agent.tsx`, `src/chat/`                                                     |
| Settings, one computer, Connect  | `src/screens/settings.tsx`, `computer.tsx`, `src/connect.tsx`                            |

Colours, type, spacing and motion are in `src/theme.ts` and the palettes next to it, the parts pages are made of in `src/ui.tsx`. A page takes both from there.

## Tablets

`src/layout.ts` says from which size on the list stands beside the page: 640 points must be left for the page. `app/_layout.tsx` keeps one stack in both forms, so the open page survives the change: the wide form only adds `src/list-pane.tsx` at the left of it, and `app/(tabs)/_layout.tsx` then shows `src/screens/start.tsx` in place of the tabs. A plain `Navigator` around it holds the state of the tabs, so the pane and the tabs have the same list open (`src/list-tab.ts`). A row learns from `src/list-place.ts` whether it stands in the pane.

React Native on Android leaves a plain `View` without a background out of the native tree; one that gets its background later loses its round corners. `collapsable: false` keeps it there, as for the mark of the chosen list in `src/list-pane.tsx`.

`app.json` keeps the app upright. iPads turn all the same, because Expo writes all four directions for them; on Android `plugins/tablet-orientation.js` lets screens from 600 dp on turn.

## Run in a simulator or on a phone

```bash
pnpm --filter @vibest/mobile dev
```

- **Expo Go** (no build): install Expo Go on the phone or simulator and scan the QR that `dev` prints, or press `i` / `a` for a simulator. v1 has no custom native module, so Expo Go runs the whole app.
- **Simulator build without Expo Go**: see [CLOUD-CHECK.md](CLOUD-CHECK.md).
- **Development build**: `pnpm --filter @vibest/mobile exec expo run:ios` (Xcode) or `expo run:android` (Android Studio) builds and installs it locally. No Expo, Apple or Google account and no EAS build is needed for a simulator.

The phone and the computer must be on the same network for Metro.

## Connect to a computer

Run `vibest device add` on the computer and scan the code on the Connect screen, or paste its link. Computer and phone must both be in the same Tailscale network ([docs/features/device.md](../../docs/features/device.md)). `vibest://connect?link=<link, percent-encoded>` opens the app with a link.

For a trial in a simulator no Tailscale is needed: the app also takes the bearer of a vibestd on `127.0.0.1`, which ends when that vibestd restarts. With a vibestd of your own for the trial, make the link of its `vibestd.json` and the id of its environment (`environmentId` of any row of `vibest ls`):

```bash
link=$(jq -r --arg id "$ENVIRONMENT_ID" '.http | "\(.url)/auth/enter?token=\($id).\(.token)"' "$VIBEST_HOME/vibestd.json")
```

- iPhone simulator, which shares the Mac's `127.0.0.1`: `xcrun simctl openurl booted "vibest://connect?link=$(jq -rn --arg link "$link" '$link | @uri')"`, or paste the link.
- Android emulator: `adb reverse tcp:<port> tcp:<port>` with the port of the link first, then the link as it is. Use a debug build: a release build refuses plain HTTP.

The app takes such a link for `127.0.0.1` only, which on a real phone is the phone itself.

## Tests

`pnpm --filter @vibest/mobile test` renders the screens with react-native-web against the demo API.
