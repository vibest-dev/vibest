# See it: your Android phone and the M1, without Tailscale

Everything is in the folder **Vibest-phone** in your home folder on the M1. It runs beside your own Vibest and beside
Vibest-trial and touches neither: its own data, its own terminals, its own small project "shop". It uses your sign-ins, so
the agents are real and use your real accounts.

## 1. Put the app on the phone

Is a Vibest from an earlier trial on the phone? Remove it first. Then bring `Android/vibest.apk` to the phone (by cable, or
send it to yourself), tap it there and allow the installation from this source.

## 2. Connect my phone.command: let the phone in

Double-click it. A window shows a QR code. On the phone: open Vibest, tap **Scan the code**, allow the camera, hold it before
the window. It connects by itself, and "shop" stands under **Projects**. The code works once and for ten minutes. A new
double-click makes a new one.

The phone needs the internet, but not the same network and no account. If the Mac asks whether an app may find devices on
local networks or take connections, allow it; without that it works too, only through a relay and a little slower.

## 3. Try

1. Tap **New agent**, choose Claude Code, write "What does this project do?". The first time Claude Code asks for trust in its
   terminal: on the Mac open **Start.command**, choose that agent there, arrow down, Enter.
2. Write: "Ask me which of two colours the shop should have." The question comes as a card; answer it on the phone.
3. **+** beside the field: send a photo and ask what it shows.
4. Turn the phone's Wi-Fi off, so that it goes on over the mobile network. Then flight mode on and off: the app says that
   there is no internet connection, and comes back by itself.
5. The wheel, **Add an environment**, and scan the same code once more: it was used, and the app says so.

## 4. Who is let in

Double-click **Commands.command**: a terminal in which `vibest` is the one of this folder.

    vibest environment ls                 the phones stand under "phones", with their name
    vibest environment revoke <name>      signs the phone out at once
    vibest environment invite             a new code, as in step 2

On the phone: the wheel, then the Mac's name, then **Remove from this phone**.

## 5. Stop.command: end it all

It says what it ended. At the next double-click "shop" is there and the phone comes back by itself. The agents end with it:
start new ones. To be rid of it for good, put the folder Vibest-phone into the Bin.
