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

`vibest auth list [--format json]`, `login [target] [--method] [--answer]`, `logout [target] [credential]` and
`switch [target] [credential]` take OpenCode's names, arguments and messages (`vibest login` is a hidden alias of
`auth login`). Keys are saved in the `credentials` section of `~/.vibest/secrets.enc` (AES-256-GCM, mode 0600, key in
`~/.vibest/secrets.key` or `VIBEST_SECRETS_KEY`), never in the database or ledger. No command or endpoint shows a saved
key: `auth list` and `GET /api/credential` give labels only, and there is no export. These endpoints answer the user
only, and `auth login` run from an agent's shell is refused with the command the user should run. Working means a key
typed into `auth login` is not echoed, is absent from `secrets.enc` as plain text, reaches the provider, no listing
carries it, an agent's `auth login` is refused, and `switch` and `logout` report as OpenCode does.

## PRV3. `generate.decisions`

`POST /api/experimental/generate/decisions` takes OpenCode's `DecisionRequest` (a model ref, text, JSON or file input,
and predicate, choice or score questions) and returns `{ data: DecisionResult }`: one answer per question, in order, with
tokens, cost and provider metadata when the provider reports them. Nothing is stored. The saved key of the provider, or
its environment variable, authenticates the call; failures carry OpenCode's errors (`ModelNotFoundError` 404,
`UnsupportedModelError` 422, `InvalidRequestError` 400, `ProviderRequestError` 502). Working means a decision model
answers through a saved key, a chat model is refused as not a decision model, an unknown model is not found, and
repeated question names are refused.

## PRV4. Working without models.dev

A provider defined fully in `vibest.json` (its `package` and a model with `type: "decision"`) needs no catalog, and a
catalog that cannot be downloaded falls back to the cached copy. Working means, with models.dev unreachable, a
configured provider lists its saved key and answers `generate.decisions`.
