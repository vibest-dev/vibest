# vibest phone app

Expo app for iOS and Android, built with expo-router. Connection, live state, queries and the API client come from `@vibest/app-api`, the same package the web app uses. The screens are React Native and do not use `@vibest/ui`.

It talks to the vibest HTTP API of one or several computers, each with a token of its own that expo-secure-store keeps on this phone only.

## Demo mode

Tap **Try the demo** on the Connect screen. The app then runs against an in-memory vibest (`@vibest/app-api/demo`) with two projects, agents in every inbox state, an open attention request, issues, a paged transcript and two automations. Disconnect returns to Connect.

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

For a trial in a simulator no Tailscale is needed: the app also takes the bearer of a vibestd on `127.0.0.1`, which ends when that vibestd restarts. With a vibestd of your own for the trial, make the link of its `vibestd.json` and the id of its environment (`environmentId` of any row of `vibest session ls`):

```bash
link=$(jq -r --arg id "$ENVIRONMENT_ID" '.http | "\(.url)/auth/enter?token=\(.token)&id=\($id)"' "$VIBEST_HOME/vibestd.json")
```

- iPhone simulator, which shares the Mac's `127.0.0.1`: `xcrun simctl openurl booted "vibest://connect?link=$(jq -rn --arg link "$link" '$link | @uri')"`, or paste the link.
- Android emulator: `adb reverse tcp:<port> tcp:<port>` with the port of the link first, then the link as it is. Use a debug build: a release build refuses plain HTTP.

The app takes such a link for `127.0.0.1` only, which on a real phone is the phone itself.

## Tests

`pnpm --filter @vibest/mobile test` renders the screens with react-native-web against the demo API.
