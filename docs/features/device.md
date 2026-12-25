# Devices

A phone or a browser signed in to vibestd on this computer. Another device reaches it through Tailscale only: vibestd
listens on `127.0.0.1`, and `tailscale serve` passes on what comes from the user's own Tailscale network. Nothing is
open to the internet (`tailscale funnel` is refused).

## DEV1. Signing a device in

`vibest device add [--https-port <port>]` has Tailscale serve vibestd at `https://<this computer>.<tailnet>.ts.net` and
prints a QR code (when stdout is a terminal) and its link, `https://…/auth/enter?code=…`, good for one sign-in within 5
minutes. The phone's camera opens the link in the browser, which gets the web UI signed in as the person. The Vibest app
takes the same code: it sends it to `experimental.device.signIn` with the phone's name and gets a token of its own, which
it keeps in the phone's key store and sends as a bearer. `vibest://connect?link=<link>` opens the app with a link; it
asks before it uses it.

When something is missing, nothing is changed and the command says what: Tailscale is not installed, not signed in,
its HTTPS certificates are off, this user may not change what it serves (Linux: `tailscale set --operator`), or the
port already serves something else.

The device counts as signed in when the page opens or the app shows the computer's projects, and when the same link is
refused the second time.

## DEV2. Staying signed in

A device stays signed in over restarts of vibestd. 30 days without use end it. vibestd keeps its port; when another
program holds it at the start, vibestd takes a free one and points the Tailscale address to it, so phones notice
nothing. Browsers signed in with `vibest web` ([D18](server.md#d18-web-ui-sign-in)) are devices too, but their address
holds the port, so a new port signs them out. An address the person switched off with `tailscale serve` is not made again
until the next `vibest device add`.

## DEV3. Listing and removing

`vibest device ls` lists the devices, the last used first: id, name, `via` (`local` or `tailscale`), when it signed in
and the day it was last used. `vibest device remove <id>` signs one out: its token is refused from then on and its open
streams end at once. `tailscale serve` stays on; `tailscale serve --https=443 off` ends it.

The phone app signs itself out this way when the person removes the computer on the phone or scans a new code of it.

Only the person may add, list or remove devices: an agent's session gets `Forbidden`.

## DEV4. What gets in

| Comes in through                      | Address (`Host`)                     | Gets in with                       |
| ------------------------------------- | ------------------------------------ | ---------------------------------- |
| the Unix socket                       | any                                  | the file's mode                    |
| `127.0.0.1`, no proxy                 | `127.0.0.1` or `localhost`, any port | the bearer token of `vibestd.json` |
| `127.0.0.1`, no proxy                 | `127.0.0.1:<port>`                   | the token of a `local` device      |
| Tailscale (`X-Forwarded-Host` is set) | the served address                   | the token of a `tailscale` device  |

Everything else is 401 or 403, with a foreign `Origin` always 403. A device's token comes as a bearer (the app) or as the
web UI's cookie, and is good at the address it was made for only. So is a code. The database holds the SHA-256 of a
token, never the token; codes are in memory only. No log line and no error holds a code or a token.

## DEV5. The phone app's connection

The app holds one event stream per computer. It closes it when the app goes to the background and opens a new one as soon
as it is back; a stream without a sign of life for 40 seconds is replaced. After each new stream it reads the lists again
and the conversations from where they stopped. While it cannot connect it tries again every 3 seconds and says why in one
sentence: the computer is asleep or off, the phone is not in Tailscale or has no internet, Vibest is not running there,
the versions differ, or the phone was signed out.
