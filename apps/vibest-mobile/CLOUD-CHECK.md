# Cloud check: build, run and record the phone app in the iOS Simulator

Steps for an agent on a fresh Mac. No Apple, Expo or Google account, no signing, no EAS. Everything runs in the iOS Simulator against the built-in demo mode, so no vibestd is needed.

## 1. Tools

- Xcode 26 or newer, opened once (`sudo xcodebuild -runFirstLaunch` if needed), with an iOS Simulator runtime: `xcodebuild -downloadPlatform iOS`. Check with `xcrun simctl list runtimes`.
- Node 24+ and pnpm (the repo pins pnpm in `packageManager`; `corepack enable` provides it).
- CocoaPods: `brew install cocoapods` (or `gem install cocoapods`). Check with `pod --version`.
- Bun (the repo's test runner): `curl -fsSL https://bun.sh/install | bash`.

## 2. Get the branch and install

```bash
git clone https://github.com/vibest-dev/vibest.git && cd vibest
git switch feat/mobile-app
pnpm install
```

## 3. Unit tests (optional, fast)

```bash
pnpm --filter @vibest/mobile test        # 8 screen tests with react-native-web
pnpm --filter @vibest/mobile typecheck
```

## 4. Boot a simulator

```bash
xcrun simctl create vibest-demo "iPhone 17" "$(xcrun simctl list runtimes | awk '/iOS/ {id=$NF} END {print id}')"
xcrun simctl boot vibest-demo
open -a Simulator
```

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
  -derivedDataPath build CODE_SIGNING_ALLOWED=NO
xcrun simctl install vibest-demo build/Build/Products/Release-iphonesimulator/vibest.app
xcrun simctl launch vibest-demo dev.vibest.mobile
```

## 6. Record

Start before the walkthrough, stop with SIGINT (Ctrl-C) so the file is finalized:

```bash
xcrun simctl io vibest-demo recordVideo --codec h264 -f mobile-expo-demo.mp4
```

Screenshots: `xcrun simctl io vibest-demo screenshot 01-projects.png`.

## 7. Walk through the screens

Labels below are the accessibility labels, so they also work for UI automation.

1. **Connect**: fields _Server URL_ and _Token_, buttons _Connect_ and _Try the demo_. Tap **Try the demo**.
2. **Projects tab**: section _This computer_ with _vibest_ (_Needs you_, orange) above _website_ (_Idle_). The tab bar shows a badge _1_ on _Attention_.
3. Tap **vibest**: tabs _Overview / Agents / Issues_. Overview shows _1 waiting for you_, the request _Approve the web UI spec?_ and issue _I-2 Web UI spec_.
4. Tap **I-2 Web UI spec**: issue detail with status buttons (_In review_, _Blocked_, _In progress_, _Todo_, _Backlog_, _Done_, _Canceled_), agent _Spec writer_, artifact _artifacts/web-ui.md_. Go **Back**.
5. Tap **Agents**: _Spec writer_ (Needs you), _Reviewer_ (Done, "Approved with two nits"), _Live state_ (Working), in that order.
6. Tap **Live state**: the transcript, scrolled to the end, with the composer (_Queue_ / _Steer_, field _Message Live state_, _Send_). Tap a **Reasoning** row to expand it.
7. Type a message and tap **Send**. The message appears at once; about 1.5 s later a live reply _Done: <your text>_ arrives.
   Typing note: synthetic key events into the simulator can come out as repeated "a". Put the text on the simulator pasteboard with `printf %s 'Also run the Android build' | xcrun simctl pbcopy vibest-demo`, tap the field, then press Cmd+V.
8. **Back**, **Back**, then the **Attention** tab: the request _Approve the web UI spec?_ with _Approve_, _Ask for changes_ and _Delete the draft_. Every choice needs a hold: a tap on **Approve** only shows _Hold to send_. Press and hold **Approve** for about a second: the request disappears and the badge clears.
9. **Automation** tab: _PR gate_ (active) and _Morning digest_ (paused). Tap **PR gate**, then **Pause** (status becomes _paused_, button _Resume_) and **Run now** (_Runs_ goes from 12 to 13, _Last run_ "just now, fired").
10. **Back**. Disconnect is at the bottom of the Projects tab and returns to Connect.

The demo data is in memory and resets when the app restarts.

## 8. Clean up

Stop Metro, then `xcrun simctl shutdown vibest-demo && xcrun simctl delete vibest-demo`.
