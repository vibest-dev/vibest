# Model providers

vibestd knows model providers the way OpenCode does: the models.dev catalog, overlaid by the `providers` block of
`~/.vibest/vibest.json` (OpenCode's provider config shape). It keeps saved keys in an encrypted file, offers OpenCode's
`auth` commands, and answers stateless decision questions through `generate.decisions`. Each capability below says
what it is and when it counts as working.

## PRV1. Integrations from models.dev on demand and from vibest.json

`vibest auth list` and `GET /api/integration` list the providers with a decision model vibest can call: the models.dev
catalog (`VIBEST_MODELS_URL`, default `https://models.opencode.ai`) overlaid by `providers` in `vibest.json`. vibestd
downloads the catalog only when a call needs it, keeps it in `~/.vibest/cache/models-dev.json` for five minutes
(revalidating with its ETag after that), and runs no refresh loop. Working means two lists within five minutes fetch the
catalog once, and a catalog provider shows a key method and its environment variables.

## PRV2. Saved keys and the `vibest auth` commands

`vibest auth list [--format json]`, `login [target] [--method] [--answer]`, `logout [target] [credential]`,
`switch [target] [credential]`, `export [target]` and `import [file]` take OpenCode's names, arguments and messages
(`vibest login` is a hidden alias of `auth login`). Keys are saved in `~/.vibest/credentials.enc` (AES-256-GCM, mode
0600, key in `~/.vibest/credentials.key` or `VIBEST_CREDENTIALS_KEY`), never in the database or ledger. Only `auth
export` prints a key. These endpoints answer the user only, not an agent session. Working means a key typed into `auth
login` is not echoed, is absent from `credentials.enc` as plain text, reaches the provider, and `import`, `switch` and
`logout` report as OpenCode does.
