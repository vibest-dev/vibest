# vibest phone app

Expo app for iOS and Android, built with expo-router. Connection, live state, queries and the API client come from `@vibest/app-api`, the same package the web app uses. The screens are React Native and do not use `@vibest/ui`.

It talks to the existing vibest HTTP API with a server URL and bearer token. The token is stored with expo-secure-store. Pairing by QR is a later seam (`credentialsFromPairing`).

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

## Connect to a real vibestd

Remote access is not in this change: vibestd still listens on `127.0.0.1` only, so a real phone cannot reach it yet. Once a reachable URL exists, enter it on Connect with the token from that host's `~/.vibest/vibestd.json` (`http.token`). `http://127.0.0.1` on a phone is the phone itself, not the computer.

## Tests

`pnpm --filter @vibest/mobile test` renders the screens with react-native-web against the demo API.
