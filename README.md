# vibest

A CLI agent orchestrator: a coordinator directing Pi, Claude Code, agy and Grok Build sessions in herdr panes.

## Install

```sh
curl -fsSL https://github.com/vibest-dev/vibest/releases/download/v0.0.2-beta.15/install.sh | sh -s -- --beta
```

This installs the newest release, beta or stable, into `~/.local/share/vibest` and links `~/.local/bin/vibest`; no Node
needed.
On a musl system, vibestd needs the C++ runtime (libstdc++ and libgcc; on Alpine: `apk add libstdc++ libgcc`). `vibest
upgrade`, and install.sh from 0.0.2-beta.16 on, start the new vibestd once before installing it, and install nothing
when it cannot start.
`sh` instead of `sh -s -- --beta` installs the newest stable release only, and nothing while there is none. Or with npm:

```sh
npm i -g @vibest/cli        # stable
npm i -g @vibest/cli@beta   # beta
```

`vibest upgrade` updates it the same way it was installed, on the channel of the installed version (`--stable` or
`--beta` to switch) and, after a yes, replaces the running vibestd while your agents keep running (queued messages wait for the new one; `vibest server restart` does the same on its own). `vibest`, `vibest status` and `vibest doctor` say once a day when a newer vibest is out. `vibest doctor` checks each harness.

Developing vibest: see [AGENTS.md](AGENTS.md).
