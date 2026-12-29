# Cloud check: build, run and record the phone app in the iOS Simulator

Steps for an agent on a fresh Mac. No Apple, Expo or Google account, no signing, no EAS. Everything runs in the iOS Simulator against the built-in demo mode, so no vibestd is needed.

## 1. Tools

- Xcode 26 or newer, opened once (`sudo xcodebuild -runFirstLaunch` if needed), with an iOS Simulator runtime: `xcodebuild -downloadPlatform iOS`. Check with `xcrun simctl list runtimes`.
- Node 24+ and pnpm (the repo pins pnpm in `packageManager`; `corepack enable` provides it).
- CocoaPods: `brew install cocoapods` (or `gem install cocoapods`). Check with `pod --version`.
- Bun (the repo's test runner): `curl -fsSL https://bun.sh/install | bash`.

## 2. Get the repository and install

Use the requested commit, or stay on main if none was specified.

```bash
git clone https://github.com/vibest-dev/vibest.git && cd vibest
pnpm install
```

## 3. Unit tests (optional, fast)

```bash
pnpm --filter @vibest/mobile test        # the pages with react-native-web
pnpm --filter @vibest/mobile typecheck
```

## 4. Boot a simulator

```bash
xcrun simctl create vibest-demo "iPhone 17" "$(xcrun simctl list runtimes | awk '/iOS/ {id=$NF} END {print id}')"
xcrun simctl boot vibest-demo
open -a Simulator
```

Xcode 27 replaced Simulator.app with Device Hub, so `open -a Simulator` fails there; run `open -a "Device Hub"` or skip it, because `simctl` drives a booted device without a window.

## 5. Build and launch

Option A, one command (Debug build, JavaScript served by Metro):

```bash
cd apps/vibest-mobile
CI=1 npx expo run:ios --device vibest-demo
```

This runs `expo prebuild` (writes `ios/`, ignored by git), `pod install`, builds for the simulator without signing, installs `dev.vibest.mobile`, starts Metro on port 8081 and opens the app. Keep that process running while you test.

Option B, a self-contained Release build (no Metro at run time; better for recording):

```bash
cd apps/vibest-mobile
CI=1 npx expo prebuild --platform ios
xcodebuild -workspace ios/vibest.xcworkspace -scheme vibest -configuration Release \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath build CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO
xcrun simctl install vibest-demo build/Build/Products/Release-iphonesimulator/vibest.app
xcrun simctl launch vibest-demo dev.vibest.mobile
```

The ad-hoc identity `-` needs no Apple account. Do not build with `CODE_SIGNING_ALLOWED=NO`: the unsigned app has no keychain access (error -34018), so reading the saved server hangs and the app stays on _Loading_.

## 6. Record

Start before the walkthrough, stop with SIGINT (Ctrl-C) so the file is finalized:

```bash
xcrun simctl io vibest-demo recordVideo --codec h264 -f mobile-expo-demo.mp4
```

Screenshots: `xcrun simctl io vibest-demo screenshot 01-agents.png`.

## 7. Walk through the screens

Labels below are the accessibility labels, so they also work for UI automation. The same way through is written as Maestro flows in `shots/`.

1. **Connect**: the title _Connect_, a filled button _Scan the code_, a section _Or paste the link_ with the field _Link_, and a plain _Try the demo_ button. With text in the field a _Connect_ button appears. Tap **Try the demo**. To connect to a vibestd on the same Mac instead, see _Connect to a computer_ in [README.md](README.md).
2. **Agents**: a row of three computers, _MacBook Pro_ offline. The sections _Needs you_ (_Spec writer_, _Nightly backups_ and the agents of _shop_ that ask something), _Working_, _Finished_, _Earlier_, and _MacBook Pro_ with what was last seen there.
3. Tap **Spec writer**: its conversation. Above the message field stands _Answer: Approve the web UI spec?_; tap it.
4. **The request**: a text, a field, two buttons. Tap **Ask for changes**: _Write what should change_. Type something and tap it again: the page closes and the conversation goes on with your words.
5. **Attention** tab: _Where should the nightly backups go?_ is left. It has choices, chips, a switch and a field. **Set it up** answers it and the badge clears.
6. **Projects** tab: pull down for the search. _vibest_ stands on two computers. Tap it: _Agents_ shows helpers under the agent that started them, _Issues_ the issues by state. Open _I-2_, tap **Status**, choose another one.
7. **Automation** tab: open _PR gate_, tap **Pause**, then **Run now**.
8. **New agent** (_+_, on Android the button at the bottom right): write a task, choose the agent, the role and the project, tap **Start agent**: its conversation opens.
9. **Settings** (the gear): each computer with its state, _Appearance_, the demo, the version. Set _Dark_ and look at the pages again.

Typing note: synthetic key events into the simulator can come out as repeated "a". Put the text on the simulator pasteboard with `printf %s 'Also run the Android build' | xcrun simctl pbcopy vibest-demo`, tap the field, then press Cmd+V.

The demo data is in memory and resets when the app restarts.

## 8. Clean up

Stop Metro, then `xcrun simctl shutdown vibest-demo && xcrun simctl delete vibest-demo`.
