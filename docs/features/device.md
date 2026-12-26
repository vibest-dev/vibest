# Devices

A phone signed in to vibestd on this computer. It reaches vibestd from anywhere through
[iroh](https://docs.iroh.computer), the way two environments reach each other
([environment.md](environment.md)): an encrypted connection between two keys, directly where the networks allow it,
through a relay server where they do not. Neither side needs an account or another program, no port is open on either,
and a relay sees only who talks to whom, never what.

## DEV1. Signing a phone in

`vibest device add` prints a QR code (when stdout is a terminal) and its link, `vibest://connect?link=…`, good for one
sign-in within 5 minutes. The link holds the computer's public key, a code and the relay server the computer is at. The
Vibest app scans it or takes the pasted link, connects to that key, and sends the code with the phone's name. The
computer writes the phone's public key down, and from then on the key is the sign-in: there is no token.

The phone makes its key pair once, for all its computers, and keeps the secret half in its key store.

The phone's own camera opens the link in the app, which asks before it uses it. When no relay server answers within 20
seconds, the command says so and no code is made.

The phone counts as signed in when the app shows the computer's projects, and when the same link is refused the second
time.

## DEV2. Staying signed in

A phone stays signed in over restarts of vibestd. 30 days without use end it. A phone that signs in again takes its own
place on the list.

vibestd loads iroh only while a phone is signed in, a code is open, or another environment needs it.

## DEV3. Listing and removing

`vibest device ls` lists the phones, the last used first: id, name, when it signed in and the day it was last used.
`vibest device remove <id>` signs one out: its open connection ends at once and every later one is refused.

The phone app signs itself out this way when the person removes the computer on the phone. When the computer does not
answer while it is removed, the app says that it still lists the phone and how to remove it there.

Only the person may add, list or remove phones: an agent's session gets `Forbidden`.

## DEV4. What gets in

| Comes in through | Address (`Host`)          | Gets in with                                              |
| ---------------- | ------------------------- | --------------------------------------------------------- |
| the Unix socket  | any                       | the file's mode                                           |
| `127.0.0.1`      | any                       | the bearer token of `vibestd.json`                        |
| `127.0.0.1`      | `127.0.0.1:<port>`        | the web UI's cookie ([D18](server.md#d18-web-ui-sign-in)) |
| iroh             | the public key of vibestd | the public key of a phone                                 |

A connection of a key that is not on the list is closed before any request is read. What a phone asks goes on to
vibestd's own listener on `127.0.0.1`, so it may do what the web UI may do. A phone's `authorization`, `cookie` and
`origin` headers are dropped. The database holds public keys only; codes are in memory only. No log line and no error
holds a code.

## DEV5. The phone app's connection

The app holds one connection per computer and one event stream in it. It ends the stream when the app goes to the
background. Back after more than 5 seconds it connects anew, because the system may have taken its sockets away. A
connection without a sign of life for 45 seconds is replaced. After each new stream it reads the lists again and the
conversations from where they stopped. While it cannot connect it tries again every 3 seconds, later every 30, and says
why in one sentence: the computer is asleep or off, the phone has no internet, the versions differ, or the phone was
signed out.
