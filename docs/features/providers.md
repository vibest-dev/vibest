# Model providers

vibestd knows model providers the way OpenCode does: the models.dev catalog, overlaid by the `providers` block of
`~/.vibest/vibest.json` (OpenCode's provider config shape). Every provider is an integration that `vibest auth` signs in to
([auth.md](auth.md)), and vibestd answers stateless decision questions through `experimental.generate.decisions`. Each capability below says
what it is and when it counts as working. The integration test `packages/server-test/test/providers.test.ts` proves
them against a stand-in catalog; E2E proves the CLI with providers from `vibest.json` only ([auth.md](auth.md)).

## PRV1. Integrations from models.dev on demand and from vibest.json

`vibest auth ls` and `GET /api/integration` list every provider: the models.dev
catalog (`https://models.opencode.ai`, with no setting to change it) overlaid by `providers` in `vibest.json` (JSON
with comments and trailing commas, the same file as every other key). A `providers` value that does not decode is an
error from `vibest auth ls` and does not discard the file's other keys. vibestd
downloads the catalog only when a call needs it, keeps it in `~/.vibest/cache/models-dev.json` for five minutes
(revalidating with its ETag after that), and runs no refresh loop. Working means two lists within five minutes fetch the
catalog once, and a catalog provider shows a key method and its environment variables.

## PRV3. `experimental.generate.decisions`

`POST /api/experimental/generate/decisions` takes OpenCode's `DecisionRequest` (a model ref, text, JSON or file input,
and predicate, choice or score questions) and returns the `DecisionResult` bare: one answer per question, in order, with
tokens, cost and provider metadata when the provider reports them. Nothing is stored. The saved key of the provider, or
its environment variable, authenticates the call; failures carry OpenCode's errors (`ModelNotFound` 404,
`ModelUnsupported` 422, `InvalidRequest` 400, `ProviderRequestFailed` 502). Working means a decision model
answers through a saved key, a chat model is refused as not a decision model, an unknown model is not found, and
repeated question names are refused.

## PRV4. Working without models.dev

A provider defined fully in `vibest.json` (its `package` and a model with `type: "decision"`) needs no catalog, and a
catalog that cannot be downloaded falls back to the cached copy. Working means, with models.dev unreachable, a
configured provider lists its saved key and answers `experimental.generate.decisions`.
