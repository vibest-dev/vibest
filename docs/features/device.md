# Devices

A phone signed in to vibestd on this computer. It reaches vibestd through Tailscale only: vibestd listens on `127.0.0.1`, and
`tailscale serve` passes on what comes from the user's own Tailscale network. Nothing is open to the internet
(`tailscale funnel` is refused), and no browser gets in this way: the web UI is for this computer
([D18](server.md#d18-web-ui-sign-in)).

## DEV1. Signing a phone in

`vibest device add [--https-port <port>]` has Tailscale serve vibestd at `https://<this computer>.<tailnet>.ts.net` and
prints a QR code (when stdout is a terminal) and its link, `https://…/auth/enter?code=…`, good for one sign-in within 5
minutes. The Vibest app scans it or takes the pasted link, sends the code with the phone's name to
`experimental.device.signIn` and gets a token of its own, which it keeps in the phone's key store and sends as a bearer.

The phone's own camera opens the link in a browser. The page there signs nobody in and leaves the code unused: its one
button opens `vibest://connect?link=<link>`, the app, which asks before it uses the link. So a messenger that previews a
link uses nothing up.

When something is missing, nothing is changed and the command says what: Tailscale is not installed, not signed in,
its HTTPS certificates are off, this user may not change what it serves (Linux: `tailscale set --operator`), or the
port already serves something else.

The phone counts as signed in when the app shows the computer's projects, and when the same link is refused the second
time.

## DEV2. Staying signed in

A phone stays signed in over restarts of vibestd. 30 days without use end it.

The address in Tailscale is there only while it is of use:

- vibestd puts it up at its start while a phone is signed in, and tries again until Tailscale is there.
- It takes it down when it stops, when a code ran out before any phone signed in, and a minute after the last phone was
  removed, so that the phone still hears that it is signed out.
- `--https-port` with another port ends the address before it: the phones signed in there have to sign in again.
- After a crash the address stays, and the next start sets it right.

vibestd remembers what its own address leads to and touches no other one of the computer.

Tailscale gets a public certificate for the address, so the computer's name in the tailnet is listed in the public
certificate logs, as with every `tailscale serve`.

## DEV3. Listing and removing

`vibest device ls` lists the phones, the last used first: id, name, when it signed in and the day it was last used.
`vibest device remove <id>` signs one out: its token is refused from then on and its open streams end at once.

The phone app signs itself out this way when the person removes the computer on the phone or scans a new code of it, at
the address where it signed in and nowhere else. When the computer does not answer while it is removed, the app says that
it still lists the phone and how to remove it there.

Only the person may add, list or remove phones: an agent's session gets `Forbidden`.

## DEV4. What gets in

| Comes in through                                    | Address (`Host`)           | Gets in with                                              |
| --------------------------------------------------- | -------------------------- | --------------------------------------------------------- |
| the Unix socket                                     | any                        | the file's mode                                           |
| `127.0.0.1`, no proxy                               | `127.0.0.1`, `localhost`   | the bearer token of `vibestd.json`                        |
| `127.0.0.1`, no proxy                               | `127.0.0.1:<port>`         | the web UI's cookie ([D18](server.md#d18-web-ui-sign-in)) |
| Tailscale (`X-Forwarded-For` or `-Host` is present) | the address vibestd serves | the token of a phone                                      |

Everything else is 401 or 403. Through Tailscale a request with an `Origin` is always 403, a cookie counts for nothing,
and only two requests need no token: `POST` of `experimental.device.signIn` with a code, and the page of DEV1. A phone's
token is good through Tailscale, not on `127.0.0.1`; it stays good when the address moves to another port of the same
computer. The database holds the SHA-256 of a token, never the token; codes are in memory only. No log line and no error
holds a code or a token.

A program on this computer that names the served address and pretends to be a proxy is treated as a request from
Tailscale. It gains nothing: it still needs a phone's token, and it runs as the person already.

## DEV5. The phone app's connection

The app holds one event stream per computer. It closes it when the app goes to the background and opens a new one as soon
as it is back; a stream without a sign of life for 40 seconds is replaced. After each new stream it reads the lists again
and the conversations from where they stopped. While it cannot connect it tries again every 3 seconds and says why in one
sentence: the computer is asleep or off, the phone is not in Tailscale or has no internet, Vibest is not running there,
the versions differ, or the phone was signed out.
