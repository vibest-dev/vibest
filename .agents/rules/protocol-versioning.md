# Protocol Versioning

1. `PROTOCOL` (`packages/schema/src/version.ts`) is one integer, sent in the `vibest-protocol` header for every request. HTTP paths carry no version (`/api/...`, never `/v1/...`).
2. An additive feature is a boolean flag in `daemon.ping` capabilities and does not bump `PROTOCOL`.
3. No compatibility with old versions. A mismatch is refused with a structured answer `{ protocol, version, message, action }`: the message tells the user what happened, and the action is the command to run (`vibest update`).
4. `daemon.ping` and `daemon.stop` keep these names, paths and payloads, and so do the error tags `daemon.stop` answers with (`DaemonBusy`, `DaemonStopping`), although everything else that said daemon now says server: an older `vibest update` (0.0.2-beta.13 and before) calls them on a vibestd of this version, and `vibest server restart`, `vibest server stop` and `vibest update` call them on an older one. Both are exempt from the `vibest-protocol` match check, so these commands inspect or stop a running vibestd of another protocol without spoofing headers. A newer vibestd keeps both payloads compatible with older callers. `daemon.ping` answers without headers, and every field it adds is optional. For the same reason `bin/vibest daemon --foreground` stays a hidden entry that runs that install's vibestd in the foreground: an older `vibest update` starts the new version that way, and a newer one starts an older version that way (a rollback, or an update to it).
5. All local CLI, client, harness integration, and SSH tunnel traffic shares `${VIBEST_HOME}/vibest.sock` (`HttpApi`, see [http-api-and-naming.md](http-api-and-naming.md)).

Status: in force on `main` (PR #658 unified all traffic onto `HttpApi` over `vibest.sock`).
