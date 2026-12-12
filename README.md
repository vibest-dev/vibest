# vibest

A CLI agent orchestrator: a coordinator directing Pi, Claude Code, agy and Grok Build sessions in herdr panes.

vibest is a public beta: anyone can install it. Until 1.0, the HTTP API, the CLI and the plugin API may still change
incompatibly, and the release notes list every breaking change. Operations under `/api/experimental` change most.

## Install

The command below is pinned to v0.0.2-beta.17. It is the one place to change when the permanent install URL is chosen.

```sh
curl -fsSL https://github.com/vibest-dev/vibest/releases/download/v0.0.2-beta.17/install.sh | sh -s -- --beta
```

This installs the newest release, beta or stable, into `~/.local/share/vibest` and links `~/.local/bin/vibest`; no Node
needed.
On a musl system, vibestd needs the C++ runtime (libstdc++ and libgcc; on Alpine: `apk add libstdc++ libgcc`). `vibest
upgrade` and install.sh start the new vibestd once before installing it, and install nothing
when it cannot start.
`sh` instead of `sh -s -- --beta` installs the newest stable release only, and nothing while there is none. The same
channel with npm, until a stable release is published:

```sh
npm i -g @vibest/cli@beta
```

`npm i -g @vibest/cli` with no tag is not this release. `vibest upgrade` updates an install the same way it was
installed, on the channel of the installed version (`--stable` or `--beta` to switch). It replaces the running vibestd
without asking, then asks once whether to restart agents still on the old version; their conversations are kept.
`vibest server restart` asks before it replaces vibestd and restarts those agents the same way. `vibest`, `vibest
status` and `vibest doctor` say when a newer vibest is out, each time they run, except inside an agent session. `vibest
doctor` checks each harness.

## Uninstall

Stop vibestd, then remove the program. Sessions and other data stay in `~/.vibest`.

```sh
vibest server stop &&
rm -rf ~/.local/share/vibest ~/.local/bin/vibest
```

An npm install is removed with `npm rm -g @vibest/cli` instead of those two directories (pnpm: `pnpm remove -g
@vibest/cli`, bun: `bun remove -g @vibest/cli @vibest/cli-<target>`). If agy was registered (`vibest harness setup agy` or `vibest onboard`),
remove the `~/.vibest/harnesses/agy` entry from `~/.gemini/config/plugins.json`.

Deleting `~/.vibest` is separate and optional. It removes sessions, projects and the rest of the data, including the
`~/.vibest/harnesses` link.

Developing vibest: see [AGENTS.md](AGENTS.md).
