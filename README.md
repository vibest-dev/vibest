# vibest

A CLI agent orchestrator: a coordinator directing Pi, Claude Code, agy and Grok Build sessions in herdr panes.

## Install

```sh
curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh
```

This installs the newest stable release into `~/.local/share/vibest` and links `~/.local/bin/vibest`; no Node needed.
On a musl system, vibestd needs the C++ runtime (libstdc++ and libgcc; on Alpine: `apk add libstdc++ libgcc`). install.sh
and `vibest upgrade` start the new vibestd once before installing it, and install nothing when it cannot start.
`sh -s -- --beta` instead of `sh` installs the newest beta (or the stable, when it is newer). Or with npm:

```sh
npm i -g @vibest/cli        # stable
npm i -g @vibest/cli@beta   # beta
```

`vibest upgrade` updates it the same way it was installed, on the channel of the installed version (`--stable` or
`--beta` to switch) and, after a yes, replaces the running vibestd while your agents keep running (queued messages wait for the new one; `vibest server restart` does the same on its own). `vibest`, `vibest status` and `vibest doctor` say once a day when a newer vibest is out (`"updateCheck": false` in `vibest.json` turns that off). `vibest doctor` checks each harness.

Developing vibest: see [AGENTS.md](AGENTS.md).
