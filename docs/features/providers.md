# Model providers

vibestd knows model providers the way OpenCode does: the models.dev catalog, overlaid by the `providers` block of
`~/.vibest/vibest.json` (OpenCode's provider config shape). Every provider is an integration that `vibest auth` signs in to
([auth.md](auth.md)), and vibestd answers stateless decision questions through `experimental.generate.decisions`. Each capability below says
what it is and when it counts as working. The integration test `packages/cli/test/integration/server/providers.test.ts` proves
them against a stand-in catalog; E2E proves the CLI with providers from `vibest.json` only ([auth.md](auth.md)).

## PRV1. Integrations from models.dev on demand and from vibest.json

`vibest auth ls` and `GET /api/integration` list every provider: the models.dev
catalog (`https://models.opencode.ai`, with no setting to change it) overlaid by `providers` in `vibest.json` (JSON
with comments and trailing commas, the same file as every other key). Vibest applies `name`, `env`, `canonical`,
`package`, `headers`, `body`, model `modelID`, `type`, `package`, `disabled` and `compatibility.mediaInput`, and any
other `settings` key (such as `baseURL`). OpenCode fields it does not read are named and ignored, and the value is not
shown: provider `compatibility`, `identity` and `discovery`; model `family`, `name`, `releaseDate`, `capabilities`,
`variants`, `cost`, `limit` and `realtime`; compatibility other than `mediaInput`; and settings `timeout`,
`headerTimeout`, `chunkTimeout`, `compaction`, `cache`, `transport`, `encoding` and `tls`. A `providers` value that does not
decode is a problem in `vibest doctor` and an error from `experimental.generate.decisions`; `vibest auth` goes on with the last valid
value, so signing in to an MCP server or another provider works. It does not discard the file's other keys or rewrite
`vibest.json`. vibestd downloads the catalog only when a call needs it, keeps it in `~/.vibest/cache/models-dev.json` for five minutes
(revalidating with its ETag after that), and runs no refresh loop. Working means two lists within five minutes fetch the
catalog once, and a catalog provider shows a key method and the environment variables that can hold its key. A variable
that the catalog puts in a provider's address, such as `CLOUDFLARE_ACCOUNT_ID`, is not a key and is not listed. For Google
Vertex the list is `GOOGLE_VERTEX_API_KEY`; `GOOGLE_APPLICATION_CREDENTIALS` names a file and is never taken as a key. A
computer that only has Google's own credentials shows Vertex as not connected, and its calls work once a project is set.

## PRV3. `experimental.generate.decisions`

`POST /api/experimental/generate/decisions` takes OpenCode's `DecisionRequest` (a model ref, text, JSON or file input,
and predicate, choice or score questions) and returns the `DecisionResult` bare: one answer per question, in order, with
tokens, cost and provider metadata when the provider reports them. Nothing is stored. The saved key of the provider, or
its environment variable, authenticates the call; a variable of the provider's address fills the address and is never sent
as the key (Cloudflare: `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_GATEWAY_ID`, unless `vibest.json` sets `accountId` or
`gatewayId`). Only vibest chooses the key: a saved key, else the first of the provider's variables that is set, else the
`apiKey` in its settings. The variables are the ones `vibest auth ls` shows: the provider's `env` in `vibest.json`, else those
of the catalog's provider with its `canonical` or its own id. Without one, the call carries only the configured
`headers`, and the provider's package does not look for a key in the environment.

Vibest calls every `providers/<name>/decisions` entry point of the installed `@opencode/ai`; the unit test
`packages/core/test/decision-packages.test.ts` fails when an upgrade brings one that vibest does not load. Two providers need
more than a key:

- **Google Vertex** without a key signs with the computer's Google credentials (`gcloud auth application-default login` or
  `GOOGLE_APPLICATION_CREDENTIALS`) or `settings.accessToken`. It then needs a project, from `settings.project` or
  `GOOGLE_VERTEX_PROJECT`. With a key, which is an Express Mode key, it needs no project. The location is `settings.location`,
  `GOOGLE_VERTEX_LOCATION` or `global`. Vibest always passes one, because without a location or a project the package would
  take `GOOGLE_VERTEX_API_KEY` on its own, and `apiKey: false`, which every other package gets, would turn the computer's
  credentials off too.
- **Azure OpenAI** (`@opencode/ai/providers/azure/decisions`) is in no catalog model, so `vibest.json` names the package and
  the model. It needs `settings.resourceName`, `AZURE_RESOURCE_NAME` or `settings.baseURL`.

Without a project or resource, the call fails with an `InvalidRequest` that says what the provider requires. Failures carry
OpenCode's errors (`ModelNotFound` 404, `ModelUnsupported` 422, `InvalidRequest` 400, `ProviderRequestFailed` 502).

A plugin asks the same question through its context ([G24](plugins.md#g24-a-plugin-asks-a-decision-model)).

Working means a decision model answers through a saved key, a chat model is refused as not a decision model, an unknown
model is not found, and repeated question names are refused.

## PRV4. Working without models.dev

A provider defined fully in `vibest.json` (its `package` and a model with `type: "decision"`) needs no catalog, and a
catalog that cannot be downloaded falls back to the cached copy. When such a provider has no saved key, no `env` and no
credential in its settings, vibest asks the catalog only which variables hold its key; without a catalog the call goes out
without one. Working means, with models.dev unreachable, a
configured provider lists its saved key and answers `experimental.generate.decisions`.
