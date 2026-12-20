# vibest

vibest is one coding agent working with many. You type `vibest`. That agent hands work to other agents on different harnesses, and they work side by side.

It runs inside herdr or Rex, the terminal you already use. You see that program's own window and panes. The sessions are a graph, with the entry session at the top, not a tree.

## Install

```sh
curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh
```

vibest needs a supported harness (for example Claude Code or Pi) already installed and signed in. In your Git repository, type `vibest`.

vibest is a public beta: anyone can install it. Until 1.0, the HTTP API, the CLI and the plugin API may still change incompatibly, and the release notes list every breaking change. Endpoints under `/api/experimental` change most.

[Opening a session](docs/features/entry.md) explains how to get started. Updates, other ways to install, and removing vibest are in [Distribution](docs/design/distribution.md).

Developing vibest: [AGENTS.md](AGENTS.md).
