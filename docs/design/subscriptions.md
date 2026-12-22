# Subscriptions: where login and usage come from

How the harness adapters fill a Subscription (architecture [D10](architecture.md#0-fixed-decisions)), checked on
one machine on 2026-10-31 against Claude Code 2.1.316 and Pi 1.4.0. Claude Code and Pi are read, by the parsers in
[`packages/plugin-harnesses/src/subscriptions/`](../../packages/plugin-harnesses/src/subscriptions/); the other harnesses
have no Subscription. The source is **an adapter capability per harness**, because no shared source exists.

**Verified** means seen on this machine in a real response. **Assumed** means read from code, docs or field names
and not seen.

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
  (`subscription.report`); none does today. A user plugin cannot.
- vibestd keeps the rows in memory, one per `(harness, provider)`. It polls once as it starts; after
  that a `list` whose rows are a minute old or more polls first: one poll at a time, shared by every reader, and a
  reader waits at most the CLI timeout for it before it gets the stored rows. Nothing polls while nobody reads. A CLI
  read runs with stdin closed and stderr discarded, for at most 10 s. A defect in a poll is not a failed read either:
  the row stays, and its message carries no token.
- vibest does not read a harness credential file or keychain item, and it does not call a usage API. Claude reports a login and no usage
  limits.

## Claude Code

|       | Source                                                                                                                                              | Fields                                                                                                                                        | Freshness                       | Status   |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | -------- |
| Login | `claude auth status --json` (`--json` is the default)                                                                                               | `loggedIn`, `authMethod` (`claude.ai`), `apiProvider` (`firstParty`), `subscriptionType` (`max`); also `email`, `orgId`, `orgName` (not kept) | live, local, no network, ~0.5 s | verified |
| Usage | none. vibest does not read Claude's OAuth token, `~/.claude/.credentials.json`, or the Anthropic usage API. `limits` stays `[]` (unknown, not full) | —                                                                                                                                             | —                               | —        |

Failure modes: not signed in (`loggedIn: false`); API key, `apiKeyHelper`, Bedrock or Vertex (`authMethod` other
than `claude.ai` is an API-key login, with no windows). A failed `claude auth status` keeps the last row.

## Pi

vibest's Pi adapter asks `pi --list-models` for providers (the first column; `No models available` is an empty
list), then login readiness with `pi auth check --provider <p> --json --no-refresh` for each. It does not read Pi's
files. If the list command does not answer, the read is an error. Pi has no usage command. vibest does not parse Pi provider response
headers, so limits stay unknown (`[]`). Login is per provider, so `provider` is set. Pi refuses `--provider` without
`--model`: a move to a Pi login with no model records the login on the session and starts Pi on its default.

|       | Source                                             | Fields                                                                                                                                                          | Freshness         | Status                                                                                                                                                            |
| ----- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Login | `pi auth check --provider <p> --json --no-refresh` | `status` (`ready`, `not_ready`), `provider`, `authType` (`api_key`; OAuth value assumed `oauth`), `reason` (`credentials_not_configured`, `provider_not_found`) | live, local, ~1 s | verified for a custom `api_key` provider and `cpamp` (ready, `api_key`), `anthropic`, `openai-codex` (`credentials_not_configured`), `cpa` (`provider_not_found`) |
| Usage | none from the adapter                              | —                                                                                                                                                               | —                 | unknown (`[]`)                                                                                                                                                    |

`--no-refresh` keeps `pi auth check` from refreshing OAuth tokens (it refreshes and writes `auth.json` by
default). Exit status is 0 for `not_ready` too: read the JSON.

Failure modes: `pi --list-models` not answering; `provider_not_found` when the list names a provider `pi auth check`
does not load (an extension's provider).

## Summary

| Harness     | Login                                                                                                                                   | Usage               |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| Claude Code | `claude auth status --json`: verified                                                                                                   | none (`[]` unknown) |
| Pi          | `pi --list-models`, then `pi auth check --json --no-refresh` per provider: verified (API-key providers), OAuth `authType` value assumed | none (`[]` unknown) |

Not verified: Pi OAuth `authType` and Claude `authMethod` values other than `claude.ai`. Each needs one signed-in
account to confirm.
