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
pnpm --filter @vibest/mobile test        # 8 screen tests with react-native-web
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

Screenshots: `xcrun simctl io vibest-demo screenshot 01-projects.png`.

## 7. Walk through the screens

Labels below are the accessibility labels, so they also work for UI automation.

1. **Connect**: large title _Connect_, a filled button _Scan the code_, a section _Or paste the link_ with the field _Link_, and a plain _Try the demo_ button. With text in the field a _Connect_ button appears. Tap **Try the demo**. To connect to a vibestd on the same Mac instead, see _Connect to a computer_ in [README.md](README.md).
2. **Projects tab**: large title _Projects_. Pull down to show the search field. The section _THIS COMPUTER_ lists _vibest_ (orange dot, _Needs you_) above _website_ (_Idle_), as inset grouped rows with chevrons. The native tab bar (liquid glass on iOS 26) has _Projects_, _Attention_ with badge _1_, and _Automation_. Type "web" in search: only _website_ stays. Cancel the search.
3. Tap **vibest**: a native segmented control _Overview / Agents / Issues_. Overview shows the section _1 WAITING FOR YOU_ with the row _Approve the web UI spec?_ and _TO REVIEW_ with _I-2 Web UI spec_.
4. Tap **I-2 Web UI spec**: title _Web UI spec_, a _STATUS_ checklist (checkmark on _In review_), agent _Spec writer_, artifact _artifacts/web-ui.md_. Go **Back**.
5. Select **Agents** in the segmented control: _Spec writer_ (Needs you), _Reviewer_ (Done, "Approved with two nits"), _Live state_ (Working), in that order.
6. Tap **Live state**: the transcript, scrolled to the end, with the user prompt as a blue bubble. The bottom composer has a _Queue / Steer_ segmented control, a rounded field _Message Live state_ and a round arrow button _Send_. Tap a **Reasoning** row to expand it.
7. Type a message and tap **Send**. The message appears at once as a bubble; about 1.5 s later the live reply _Done: <your text>_ arrives.
   Typing note: synthetic key events into the simulator can come out as repeated "a". Put the text on the simulator pasteboard with `printf %s 'Also run the Android build' | xcrun simctl pbcopy vibest-demo`, tap the field, then press Cmd+V.
8. **Back**, **Back**, then the **Attention** tab: a section _VIBEST · SPEC WRITER_ with the request _Approve the web UI spec?_ and the choices _Approve_, _Ask for changes_ and _Delete the draft_. Every choice needs a hold: a tap on **Approve** only shows _Hold to send_. Press and hold **Approve** for about a second: the request disappears and the tab badge clears.
9. **Automation** tab: _PR gate_ (active) and _Morning digest_ (paused) in one grouped list. Tap **PR gate**: a grouped list of _Status_, _Trigger_, _Target_, _Runs_, _Last run_, _Next run_, then the action rows _Run now_ and _Pause_. Tap **Pause** (_Status_ becomes _paused_, the row reads _Resume_) and **Run now** (_Runs_ goes from 12 to 13, _Last run_ "just now, fired").
10. **Back**. _Disconnect_ (red row) at the bottom of the Projects tab returns to Connect.
11. Optional: switch the simulator to dark mode (`xcrun simctl ui vibest-demo appearance dark`) and check Projects and the Agent screen again; colours follow the system.

The demo data is in memory and resets when the app restarts.

## 8. Clean up

Stop Metro, then `xcrun simctl shutdown vibest-demo && xcrun simctl delete vibest-demo`.
