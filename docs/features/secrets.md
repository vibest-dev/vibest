# Secrets

The secret vault keeps stored values out of what agents read: agents use secrets by name, the user types values and
may look at any of them. User secrets and every integration credential ([auth.md](auth.md)) live in one encrypted file,
`~/.vibest/secrets.enc` (`0600`, AES-256-GCM, key in `~/.vibest/secrets.key` or `VIBEST_SECRETS_KEY`). A command is
safe when nothing it prints or asks can carry a value (`vibest secret list`, `has`, `get` without `--reveal`,
`vibest auth list`); anything that takes a value in, signs in, shows a value or removes one is sensitive and refused in
an agent session. Each capability below says what it is and when it counts as working.

## SEC1. One encrypted store

Key logins, OAuth logins and `vibest secret set` all land in `secrets.enc`; no other credential file is created.
Working means the file is `0600`, holds no value in plain text, and is the only credential file in the vibest home.

## SEC2. The user stores and may look, the agent asks

`vibest secret set <name> [--description <text>]` reads the value with echo off in a terminal, or from stdin
(`pbpaste | vibest secret set <name>`); `vibest secret get <name> --reveal` prints it, also when piped, and
`auth/<integration>` names an integration's active key. `vibest secret list` and `vibest secret has <name>…` show
names and descriptions only (`has` exits 0 only when all exist). `vibest secret rm` and `vibest secret import <.env>`
(values under 8 characters skipped) confirm in a terminal. In an agent session (`VIBEST_SESSION_ID` set) every sensitive
`secret` and `auth` command is refused with the command for the user to run, and vibestd refuses the matching
endpoints to session callers. Working means the user's reveal prints the values, the agent's sensitive commands are
refused with that text, and its list, has, get and auth list work and show no value.
