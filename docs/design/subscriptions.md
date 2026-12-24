# Subscriptions: where login and usage come from

How the harness adapters fill a Subscription (architecture [D10](architecture.md#0-fixed-decisions)). Claude Code and Pi are read, by the parsers in
[`packages/plugin-harnesses/src/subscriptions/`](../../packages/plugin-harnesses/src/subscriptions/); the other harnesses
have no Subscription. The source is **an adapter capability per harness**, because no shared source exists.

## Adapter contract

The shape is [`Subscription`](../../packages/schema/src/subscription.ts); an adapter's `subscription` in
[`HarnessDefinition`](../../packages/plugin/src/builtin/harness.ts) reads it.

- A Subscription is per `(harness, provider)` in one environment. `provider` is empty for a single-login harness (Claude
  Code) and set for Pi (one login per provider).
- A failed read keeps the last Subscription, whose `updatedAt` shows its age, and records the `error`. Plugins decide
  what a stale reading is worth.
- Usage limits come only from official or CLI-provided sources. `limits: []` means unknown, not unlimited, and
  that is fine when a harness offers none. An API-key login has none; such an Agent only learns of a limit when
  its execution fails (failure kind `limit`, no reset time).
- vibestd **polls** the adapters, which needs no running agent. A builtin plugin may also **report** a row's limits
  (`subscription.report`), and the limits an `executionEnd` returns are reported the same way (Claude Code). A user plugin cannot.
- vibestd keeps the rows in memory, one per `(harness, provider)`, and leaves out a window whose reset has passed. It polls as it starts, or at the
  first read once a harness is registered. A read a minute or more after the last poll began starts the next one in the
  background, one at a time. Routing takes the stored rows at once; `experimental.usage.list` waits up to 10 s, for the
  first poll only. Nothing polls while nobody reads. A CLI
  read runs with stdin closed and stderr discarded, for at most 10 s. A defect in a poll is not a failed read either:
  the row stays, and its message carries no token.
- vibest does not read a harness credential file or keychain item, and it does not call a usage API.

## Claude Code

|       | Source                                                                                                                                                                                                                                                                                                                               | Fields                                                                                                                                        | Freshness                             |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Login | `claude auth status --json` (`--json` is the default)                                                                                                                                                                                                                                                                                | `loggedIn`, `authMethod` (`claude.ai`), `apiProvider` (`firstParty`), `subscriptionType` (`max`); also `email`, `orgId`, `orgName` (not kept) | live, local, no network, ~0.5 s       |
| Usage | Claude Code's mod API: `$.session.usage()`, which vibest's Claude integration reads at the end of each main turn and sends with the execution end. A poll of the login keeps these limits while the account is a subscription. vibest does not read Claude's OAuth token, `~/.claude/.credentials.json`, or the Anthropic usage API. | `rateLimits`: `kind` (`five_hour`, `seven_day`), `percentUsed`, `resetsAt`                                                                    | the last API response of that session |

Failure modes: not signed in (`loggedIn: false`); API key, `apiKeyHelper`, Bedrock or Vertex (`authMethod` other
than `claude.ai` is an API-key login, with no windows). A failed `claude auth status` keeps the last row.

## Pi

vibest's Pi adapter asks `pi --list-models` for providers (the first column; `No models available` is an empty
list), then login readiness with `pi auth check --provider <p> --json --no-refresh` for each. It does not read Pi's
files. If the list command does not answer, the read is an error. Pi has no usage command. vibest does not parse Pi provider response
headers, so limits stay unknown (`[]`). Login is per provider, so `provider` is set.

|       | Source                                             | Fields                                                                                                                                                          | Freshness         |
| ----- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| Login | `pi auth check --provider <p> --json --no-refresh` | `status` (`ready`, `not_ready`), `provider`, `authType` (`api_key`; OAuth value assumed `oauth`), `reason` (`credentials_not_configured`, `provider_not_found`) | live, local, ~1 s |
| Usage | none from the adapter                              | —                                                                                                                                                               | —                 |

`--no-refresh` keeps `pi auth check` from refreshing OAuth tokens (it refreshes and writes `auth.json` by
default). Exit status is 0 for `not_ready` too: read the JSON.

Failure modes: `pi --list-models` not answering; `provider_not_found` when the list names a provider `pi auth check`
does not load (an extension's provider).
